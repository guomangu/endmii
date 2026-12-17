use anyhow::{Context, Result, ensure};
use guuu::exchange::Space;
use guuu::s3::{self, Checkpoint, Receipt};
use guuu::{identity::Device, open_age, vault};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

#[path = "import.rs"]
mod import;
pub use import::ImportReport;
#[path = "share.rs"]
mod share;
pub use share::{ShareReply, ShareRequest};

const INDEX_LIMIT: u64 = 16 * 1024 * 1024;
const ID_LEN: usize = 64;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub id: String,
    pub parent: String,
    pub name: String,
    pub folder: bool,
    pub size: u64,
    pub modified: u64,
    #[serde(default)]
    pub copied: bool,
    #[serde(default)]
    pub metadata: BTreeMap<String, serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folder_cipher: Option<String>,
}

impl Entry {
    fn public_entry(&self) -> Self {
        let mut entry = self.clone();
        entry.folder_cipher = None;
        entry
    }

    fn folder_metadata(&self) -> Result<Vec<u8>> {
        ensure!(self.folder && self.size == 0, "Dossier invalide");
        Ok(serde_json::to_vec(
            &serde_json::json!({"version":1,"id":self.id,"parent":self.parent,"name":self.name}),
        )?)
    }

    fn prepare_folder(&mut self, device: &Device) -> Result<()> {
        let recipient = device.recipient();
        let enc =
            age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))?;
        let mut writer = enc.wrap_output(Vec::new())?;
        writer.write_all(&self.folder_metadata()?)?;
        self.folder_cipher = Some(hex::encode(writer.finish()?));
        Ok(())
    }

    fn checked_folder(&self, device: &Device) -> Result<Vec<u8>> {
        let encoded = self.folder_cipher.as_ref().context("Dossier incomplet")?;
        ensure!(encoded.len() <= 2 << 20, "Enveloppe trop grande");
        let bytes = hex::decode(encoded)?;
        let expected = self.folder_metadata()?;
        let mut actual = Vec::new();
        open_age(io::Cursor::new(&bytes), device.encryption())?
            .take(expected.len() as u64 + 1)
            .read_to_end(&mut actual)?;
        ensure!(actual == expected, "Dossier substitué");
        Ok(bytes)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Index {
    version: u8,
    entries: Vec<Entry>,
    receipts: BTreeMap<String, Receipt>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    checkpoints: BTreeMap<String, Checkpoint>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    spaces: BTreeMap<String, Space>,
}

#[derive(Serialize)]
pub struct EntryView {
    #[serde(flatten)]
    entry: Entry,
    #[serde(skip_serializing_if = "Option::is_none")]
    destination: Option<String>,
}

impl EntryView {
    pub(crate) fn is_remote_file(&self) -> bool {
        !self.entry.folder && self.entry.copied && self.destination.is_some()
    }
}

pub trait ReadSeek: Read + Seek + Send {}
impl<T: Read + Seek + Send> ReadSeek for T {}

// A concurrent fork may keep a duplicate open until exec. Explicitly
// release the flock on the shared open file description, even on early errors.
struct DirectoryLock(File);

impl DirectoryLock {
    fn acquire(root: &Path) -> Result<Self> {
        let file = File::open(root)?;
        file.try_lock().context("Dossier déjà ouvert")?;
        Ok(Self(file))
    }
}

impl std::ops::Deref for DirectoryLock {
    type Target = File;
    fn deref(&self) -> &File {
        &self.0
    }
}

impl Drop for DirectoryLock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

pub struct Drive {
    receipts: BTreeMap<String, Receipt>,
    checkpoints: BTreeMap<String, Checkpoint>,
    spaces: BTreeMap<String, Space>,
    root: PathBuf,
    _lock: DirectoryLock,
    device: Device,
    entries: Vec<Entry>,
}

fn random_id() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("Aléa indisponible"))?;
    Ok(hex::encode(bytes))
}

fn valid_id(id: &str) -> bool {
    id.len() == ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn check(entries: &[Entry], parent: &str, name: &str) -> Result<()> {
    ensure!(
        parent.is_empty() || entries.iter().any(|e| e.folder && e.id == parent),
        "Dossier absent"
    );
    ensure!(
        (1..=255).contains(&name.len())
            && name.trim() == name
            && !name.ends_with('.')
            && !name.contains(['/', '\\', ':'])
            && !name.chars().any(char::is_control),
        "Nom invalide"
    );
    ensure!(
        !entries.iter().any(|e| e.parent == parent && e.name == name),
        "Nom déjà utilisé"
    );
    Ok(())
}

fn read_marker(path: &Path) -> Result<Option<String>> {
    match fs::symlink_metadata(path) {
        Ok(meta) => ensure!(
            meta.is_file() && meta.len() == ID_LEN as u64,
            "Profil invalide"
        ),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    }
    let id = fs::read_to_string(path)?;
    ensure!(valid_id(&id), "Profil invalide");
    Ok(Some(id))
}

impl Drive {
    fn existing_lock(root: &Path) -> Result<DirectoryLock> {
        ensure!(fs::symlink_metadata(root)?.is_dir(), "Répertoire invalide");
        let lock = DirectoryLock::acquire(root)?;
        ensure!(
            fs::symlink_metadata(root.join("index.age"))?.is_file(),
            "Index invalide"
        );
        Ok(lock)
    }

    pub fn for_backup(root: &Path) -> Result<Self> {
        let lock = Self::existing_lock(root)?;
        let id = read_marker(&root.join("profile"))?.context("Profil absent")?;
        let drive = Self::read_index(root, lock, vault::load(&id)?)?;
        drive.verify_objects()?;
        Ok(drive)
    }

    pub fn backup_device(&self) -> &Device {
        &self.device
    }

    fn verify_objects(&self) -> Result<()> {
        for entry in self.entries.iter().filter(|e| !e.folder) {
            let path = self.root.join(&entry.id);
            ensure!(fs::symlink_metadata(&path)?.is_file(), "Objet invalide");
            let mut reader = self.checked_reader(&entry.id, File::open(path)?)?;
            // Atteindre la fin pour authentifier aussi le dernier bloc age.
            let size = io::copy(&mut reader, &mut io::sink())?;
            ensure!(size == entry.size, "Taille incohérente");
        }
        Ok(())
    }

    fn check_staging(&self) -> Result<()> {
        let mut expected: std::collections::HashSet<_> = self
            .entries
            .iter()
            .filter(|e| !e.folder)
            .map(|e| e.id.as_str())
            .collect();
        expected.insert("index.age");
        for item in fs::read_dir(&self.root)? {
            let item = item?;
            let name = item.file_name();
            ensure!(
                item.file_type()?.is_file()
                    && expected.remove(name.to_str().context("Nom invalide")?),
                "Fichier inattendu"
            );
        }
        ensure!(expected.is_empty(), "Restauration incomplète");
        Ok(())
    }

    pub fn verify_restored(root: &Path, device: Device) -> Result<Self> {
        let lock = Self::existing_lock(root)?;
        let drive = Self::read_index(root, lock, device)?;
        drive.check_staging()?;
        drive.verify_objects()?;
        Ok(drive)
    }

    pub fn register_restored(&self) -> Result<String> {
        self.check_staging()?;
        let id = random_id()?;
        let mut marker = NamedTempFile::new_in(&self.root)?;
        marker.write_all(id.as_bytes())?;
        marker.as_file().sync_all()?;
        vault::store(&id, &self.device)?;
        let path = self.root.join("profile");
        if let Err(e) = marker.persist_noclobber(&path) {
            vault::clear(&id)?;
            return Err(e.error.into());
        }
        if let Err(e) = self._lock.sync_all() {
            let _ = fs::remove_file(path);
            vault::clear(&id)?;
            return Err(e.into());
        }
        Ok(id)
    }

    pub fn unlock(root: &Path) -> Result<Self> {
        Self::unlock_with(root, vault::load, vault::store)
    }

    fn unlock_with(
        root: &Path,
        load: impl FnOnce(&str) -> Result<Device>,
        store: impl FnOnce(&str, &Device) -> Result<()>,
    ) -> Result<Self> {
        fs::create_dir_all(root)?;
        let lock = DirectoryLock::acquire(root)?;
        let profile = root.join("profile");
        let pending = root.join("profile.pending");
        if let Some(id) = read_marker(&profile)? {
            // Un profil finalisé ne peut jamais provoquer une réinitialisation.
            return Self::read_index(root, lock, load(&id)?);
        }
        let has_index = root.join("index.age").try_exists()?;
        let device = if let Some(id) = read_marker(&pending)? {
            load(&id)?
        } else {
            ensure!(!has_index, "Profil manquant");
            let id = random_id()?;
            let device = Device::generate()?;
            let mut marker = NamedTempFile::new_in(root)?;
            marker.write_all(id.as_bytes())?;
            marker.as_file().sync_all()?;
            // Le marqueur ne désigne qu'une clé déjà enregistrée.
            store(&id, &device)?;
            marker.persist_noclobber(&pending).map_err(|e| e.error)?;
            lock.sync_all()?;
            device
        };
        let drive = if has_index {
            let existing = Self::read_index(root, lock, device)?;
            ensure!(
                existing.entries.is_empty() && existing.spaces.is_empty(),
                "Initialisation incohérente"
            );
            existing
        } else {
            let fresh = Self {
                root: root.to_owned(),
                _lock: lock,
                device,
                entries: vec![],
                receipts: BTreeMap::new(),
                checkpoints: BTreeMap::new(),
                spaces: BTreeMap::new(),
            };
            fresh.save()?;
            fresh._lock.sync_all()?;
            fresh
        };
        fs::rename(pending, profile)?;
        drive._lock.sync_all()?;
        Ok(drive)
    }

    fn read_index(root: &Path, lock: DirectoryLock, device: Device) -> Result<Self> {
        let file = File::open(root.join("index.age"))?;
        let mut data = Vec::new();
        open_age(file, device.encryption())?
            .take(INDEX_LIMIT + 1)
            .read_to_end(&mut data)?;
        ensure!(data.len() as u64 <= INDEX_LIMIT, "Index trop grand");
        let (entries, receipts, checkpoints, spaces) =
            if data.iter().find(|c| !c.is_ascii_whitespace()) == Some(&b'[') {
                (
                    serde_json::from_slice::<Vec<Entry>>(&data)
                        .context("Index historique illisible")?,
                    BTreeMap::new(),
                    BTreeMap::new(),
                    BTreeMap::new(),
                )
            } else {
                let index: Index = serde_json::from_slice(&data)
                    .map_err(|_| anyhow::anyhow!("Index illisible"))?;
                ensure!(index.version == 1, "Version inconnue");
                (
                    index.entries,
                    index.receipts,
                    index.checkpoints,
                    index.spaces,
                )
            };
        for (id, space) in &spaces {
            space.validate()?;
            ensure!(
                id == space.id() && valid_id(space.destination()),
                "Espace incohérent"
            );
        }
        let mut ids = std::collections::HashMap::new();
        let mut names = std::collections::HashSet::new();
        for e in &entries {
            ensure!(
                e.parent.is_empty() || ids.get(e.parent.as_str()) == Some(&true),
                "Parent invalide"
            );
            ensure!(names.insert((&e.parent, &e.name)), "Nom déjà utilisé");
            ensure!(
                valid_id(&e.id) && ids.insert(e.id.as_str(), e.folder).is_none(),
                "Identifiant invalide"
            );
            check(&[], "", &e.name)?;
            ensure!(
                e.folder_cipher.is_some() == (e.folder && e.pending.is_some()),
                "Reprise de dossier incohérente"
            );
            if e.folder {
                ensure!(e.size == 0, "Taille de dossier invalide");
                if e.pending.is_some() {
                    e.checked_folder(&device)?;
                }
                if let Some(receipt) = receipts.get(&e.id) {
                    receipt.validate_folder(&e.id)?;
                }
            } else if let Some(receipt) = receipts.get(&e.id) {
                receipt.validate_file()?;
            }
            if let Some(checkpoint) = checkpoints.get(&e.id) {
                checkpoint.validate()?;
                ensure!(
                    e.pending.as_ref() == Some(&hex::encode(checkpoint.destination())),
                    "Reprise hors destination"
                );
            }
            ensure!(
                e.pending
                    .as_deref()
                    .is_none_or(|d| !e.copied && valid_id(d)),
                "Destination en attente invalide"
            );
            ensure!(
                e.copied == receipts.contains_key(&e.id),
                "État de copie incohérent"
            );
        }
        ensure!(
            receipts.keys().all(|id| ids.contains_key(id.as_str()))
                && checkpoints
                    .keys()
                    .all(|id| ids.get(id.as_str()) == Some(&false)),
            "Reçu ou reprise hors contexte"
        );
        Ok(Self {
            receipts,
            checkpoints,
            spaces,
            root: root.to_owned(),
            _lock: lock,
            device,
            entries,
        })
    }

    fn encrypt(&self, mut input: impl Read, prefix: &[u8]) -> Result<(NamedTempFile, u64)> {
        let mut temp = NamedTempFile::new_in(&self.root)?;
        let recipient = self.device.recipient();
        let enc =
            age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))?;
        let mut writer = enc.wrap_output(temp.as_file_mut())?;
        writer.write_all(prefix)?;
        let size = io::copy(&mut input, &mut writer)?;
        writer.finish()?.sync_all()?;
        Ok((temp, size))
    }

    fn save(&self) -> Result<()> {
        let data = serde_json::to_vec(&Index {
            version: 1,
            entries: self.entries.clone(),
            receipts: self.receipts.clone(),
            checkpoints: self.checkpoints.clone(),
            spaces: self.spaces.clone(),
        })?;
        ensure!(data.len() as u64 <= INDEX_LIMIT, "Index trop grand");
        let (temp, _) = self.encrypt(data.as_slice(), &[])?;
        temp.persist(self.root.join("index.age"))
            .map_err(|e| e.error)?;
        Ok(())
    }

    pub fn views(&self) -> Vec<EntryView> {
        self.entries
            .iter()
            .map(|entry| EntryView {
                entry: entry.public_entry(),
                destination: self
                    .receipts
                    .get(&entry.id)
                    .map(|r| hex::encode(r.destination())),
            })
            .collect()
    }

    pub fn list(&self) -> Vec<Entry> {
        self.entries.iter().map(Entry::public_entry).collect()
    }

    pub fn mkdir(&mut self, parent: &str, name: &str) -> Result<()> {
        self.add(parent, name, None, None)
    }

    #[cfg(test)]
    pub fn import(&mut self, parent: &str, path: &Path) -> Result<()> {
        ensure!(
            fs::symlink_metadata(path)?.is_file(),
            "Fichier ordinaire requis"
        );
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .context("Nom invalide")?;
        self.add(parent, name, Some(File::open(path)?), None)
    }

    fn add(
        &mut self,
        parent: &str,
        name: &str,
        input: Option<File>,
        pending: Option<&str>,
    ) -> Result<()> {
        check(&self.entries, parent, name)?;
        let id = random_id()?;
        let modified = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let folder = input.is_none();
        let mut metadata = BTreeMap::new();
        let size = if let Some(mut file) = input {
            let before = file.metadata()?;
            let (temp, size) = self.encrypt(&file, id.as_bytes())?;
            if crate::media_type(name).is_some()
                && file.rewind().is_ok()
                && let Ok(data) = crate::probe::extract(&mut file, size)
            {
                metadata.insert("FFprobe".to_owned(), data);
            }
            let after = file.metadata()?;
            ensure!(
                before.len() == size
                    && after.len() == size
                    && before.modified()? == after.modified()?,
                "Source modifiée"
            );
            temp.persist_noclobber(self.root.join(&id))
                .map_err(|e| e.error)?;
            size
        } else {
            0
        };
        let mut entry = Entry {
            id,
            parent: parent.into(),
            name: name.into(),
            size,
            folder,
            modified,
            copied: false,
            metadata,
            pending: pending.map(str::to_owned),
            folder_cipher: None,
        };
        if folder && pending.is_some() {
            entry.prepare_folder(&self.device)?;
        }
        self.entries.push(entry);
        let mut saved = self.save();
        if saved.is_err() && self.entries.last().is_some_and(|e| !e.metadata.is_empty()) {
            self.entries
                .last_mut()
                .expect("entrée ajoutée")
                .metadata
                .clear();
            saved = self.save();
        }
        if let Err(e) = saved {
            if let Some(entry) = self.entries.pop()
                && !entry.folder
            {
                let _ = fs::remove_file(self.root.join(entry.id));
            }
            return Err(e);
        }
        self._lock.sync_all()?;
        Ok(())
    }

    pub fn probe_metadata(&mut self, id: &str) -> Result<()> {
        let entry = self
            .entries
            .iter()
            .find(|e| e.id == id && !e.folder && crate::media_type(&e.name).is_some())
            .context("Média absent")?;
        let data = if entry.copied {
            crate::probe::extract(self.remote_reader(id)?, entry.size)?
        } else {
            crate::probe::extract(
                self.checked_reader(id, File::open(self.root.join(id))?)?,
                entry.size,
            )?
        };
        self.attach_metadata(id, "FFprobe", data)
    }

    pub fn attach_metadata(
        &mut self,
        id: &str,
        provider: &str,
        data: serde_json::Value,
    ) -> Result<()> {
        ensure!(
            (1..=64).contains(&provider.len())
                && provider.trim() == provider
                && !provider.chars().any(char::is_control),
            "Fournisseur invalide"
        );
        ensure!(
            !data.is_null() && serde_json::to_vec(&data)?.len() <= 512 * 1024,
            "Métadonnées invalides"
        );
        let index = self
            .entries
            .iter()
            .position(|e| e.id == id && !e.folder)
            .context("Fichier absent")?;
        let metadata = &mut self.entries[index].metadata;
        let mut key = provider.to_owned();
        if provider != "FFprobe" {
            let prefix = format!("{provider} · ");
            if metadata.iter().any(|(name, item)| {
                (name == provider
                    || name
                        .strip_prefix(&prefix)
                        .is_some_and(|suffix| suffix.parse::<usize>().is_ok()))
                    && item == &data
            }) {
                return Ok(());
            }
            let mut n = 2;
            while metadata.contains_key(&key) {
                key = format!("{prefix}{n}");
                n += 1;
            }
        }
        let old = metadata.insert(key.clone(), data);
        if let Err(err) = self.save() {
            if let Some(value) = old {
                self.entries[index].metadata.insert(key, value);
            } else {
                self.entries[index].metadata.remove(&key);
            }
            return Err(err);
        }
        self._lock.sync_all()?;
        Ok(())
    }

    pub fn export(&self, id: &str, remote: bool, target: &Path) -> Result<()> {
        let entry = self
            .entries
            .iter()
            .find(|e| e.id == id && !e.folder)
            .context("Fichier absent")?;
        ensure!(
            valid_id(id) && target.is_absolute() && target.file_name().is_some(),
            "Destination invalide"
        );
        let parent = target.parent().context("Dossier absent")?;
        let mut current = PathBuf::new();
        for part in parent.components() {
            ensure!(
                !matches!(part, std::path::Component::ParentDir),
                "Chemin ambigu"
            );
            current.push(part);
            ensure!(fs::symlink_metadata(&current)?.is_dir(), "Dossier invalide");
        }
        ensure!(
            !parent
                .canonicalize()?
                .starts_with(self.root.canonicalize()?),
            "Destination dans le profil"
        );
        ensure!(
            matches!(fs::symlink_metadata(target),Err(e) if e.kind()==io::ErrorKind::NotFound),
            "Destination indisponible"
        );
        if remote {
            crate::export::publish(target, self.remote_reader(id)?, entry.size)
        } else {
            let path = self.root.join(id);
            ensure!(fs::symlink_metadata(&path)?.is_file(), "Objet invalide");
            crate::export::publish(
                target,
                self.checked_reader(id, File::open(path)?)?,
                entry.size,
            )
        }
    }

    pub fn copy_s3(&mut self, id: &str, destination: &str) -> Result<()> {
        let i = self
            .entries
            .iter()
            .position(|e| e.id == id)
            .context("Fichier absent")?;
        ensure!(
            self.entries[i]
                .pending
                .as_deref()
                .is_none_or(|d| d == destination),
            "Destination différente"
        );
        let config = crate::destinations::config(destination)?;
        if let Some(receipt) = self.receipts.get(id) {
            ensure!(
                receipt.destination() == s3::destination(&config),
                "Copie déjà liée à une autre destination"
            );
            return Ok(());
        }
        // L'import automatique a déjà enregistré cette intention avec le fichier.
        if self.entries[i].pending.is_none() {
            if self.entries[i].folder {
                self.entries[i].prepare_folder(&self.device)?;
            }
            self.entries[i].pending = Some(destination.to_owned());
            if let Err(error) = self.save() {
                self.entries[i].pending = None;
                self.entries[i].folder_cipher = None;
                return Err(error);
            }
            self._lock.sync_all()?;
        }
        let receipt = if self.entries[i].folder {
            let bytes = self.entries[i].checked_folder(&self.device)?;
            let receipt = s3::backup_folder(config, id, &bytes)?;
            receipt.validate_folder(id)?;
            receipt
        } else {
            let path = self.root.join(id);
            ensure!(fs::symlink_metadata(&path)?.is_file(), "Objet invalide");
            let mut file = File::open(path)?;
            self.read_range(id, 0, 0, || Ok(&mut file))?;
            file.rewind()?;
            let previous = self.checkpoints.get(id).cloned();
            s3::backup_resumable(config, &mut file, previous, |checkpoint| {
                checkpoint.validate()?;
                ensure!(
                    hex::encode(checkpoint.destination()) == destination,
                    "Reprise hors destination"
                );
                let prior = self.checkpoints.insert(id.to_owned(), checkpoint.clone());
                if let Err(error) = self.save() {
                    self.checkpoints.remove(id);
                    if let Some(old) = prior {
                        self.checkpoints.insert(id.to_owned(), old);
                    }
                    return Err(error);
                }
                self._lock.sync_all()?;
                Ok(())
            })?
        };
        ensure!(
            hex::encode(receipt.destination()) == destination,
            "Reçu hors destination"
        );
        let checkpoint = self.checkpoints.remove(id);
        self.receipts.insert(id.to_owned(), receipt);
        let cipher = self.entries[i].folder_cipher.take();
        let pending = self.entries[i].pending.take();
        self.entries[i].copied = true;
        if let Err(e) = self.save() {
            self.receipts.remove(id);
            if let Some(old) = checkpoint {
                self.checkpoints.insert(id.to_owned(), old);
            }
            self.entries[i].folder_cipher = cipher;
            self.entries[i].pending = pending;
            self.entries[i].copied = false;
            return Err(e);
        }
        self._lock.sync_all()?;
        Ok(())
    }

    fn checked_reader<R: Read + Seek>(
        &self,
        id: &str,
        source: R,
    ) -> Result<impl Read + Seek + use<R>> {
        let mut reader = open_age(source, self.device.encryption())?;
        let mut prefix = [0u8; ID_LEN];
        reader.read_exact(&mut prefix)?;
        ensure!(id.as_bytes() == prefix, "Objet inattendu");
        Ok(reader)
    }

    /// Position initiale 64. Les sauts absolus incluent le préfixe authentifié.
    pub fn remote_reader(&self, id: &str) -> Result<impl Read + Seek + Send + use<>> {
        let receipt = self.receipts.get(id).context("Copie absente")?;
        self.checked_reader(
            id,
            s3::reopen(
                crate::destinations::config(&hex::encode(receipt.destination()))?,
                receipt,
            )?,
        )
    }

    fn attachment_source(&self, id: &str) -> Result<(Entry, Box<dyn Read>)> {
        let entry = self
            .entries
            .iter()
            .find(|e| !e.folder && e.id == id)
            .context("Fichier absent")?;
        ensure!(
            crate::shared_format(&entry.name, entry.size).is_some(),
            "Format de dépôt invalide"
        );
        let (_, reader) = self.track_reader(id, false)?;
        Ok((entry.clone(), reader))
    }

    /// Le lecteur est positionné après le préfixe authentifié de 64 octets.
    pub fn track_reader(&self, id: &str, web: bool) -> Result<(u64, Box<dyn ReadSeek>)> {
        let entry = self
            .entries
            .iter()
            .find(|e| !e.folder && e.id == id)
            .context("Fichier absent")?;
        ensure!(!web || entry.copied, "Copie S3 requise");
        let reader: Box<dyn ReadSeek> = if entry.copied {
            Box::new(self.remote_reader(id)?)
        } else {
            let path = self.root.join(id);
            ensure!(fs::symlink_metadata(&path)?.is_file(), "Objet invalide");
            Box::new(self.checked_reader(id, File::open(path)?)?)
        };
        Ok((entry.size, reader))
    }

    pub fn remote_range(&self, id: &str, start: u64, len: usize) -> Result<Vec<u8>> {
        self.read_range(id, start, len, || {
            let receipt = self.receipts.get(id).context("Copie absente")?;
            s3::reopen(
                crate::destinations::config(&hex::encode(receipt.destination()))?,
                receipt,
            )
        })
    }

    pub fn range(&self, id: &str, start: u64, len: usize) -> Result<Vec<u8>> {
        self.read_range(id, start, len, || Ok(File::open(self.root.join(id))?))
    }

    fn read_range<R: Read + Seek>(
        &self,
        id: &str,
        start: u64,
        len: usize,
        source: impl FnOnce() -> Result<R>,
    ) -> Result<Vec<u8>> {
        let entry = self
            .entries
            .iter()
            .find(|e| e.id == id && !e.folder)
            .context("Fichier absent")?;
        ensure!(
            start <= entry.size && len <= 8 * 1024 * 1024,
            "Plage invalide"
        );
        let mut reader = self.checked_reader(id, source()?)?;
        reader.seek(SeekFrom::Start(
            start
                .checked_add(ID_LEN as u64)
                .context("Position invalide")?,
        ))?;
        let mut out = vec![0; (entry.size - start).min(len as u64) as usize];
        reader.read_exact(&mut out)?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_metadata_reopen() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("vault");
        let mut drive = Drive::unlock_with(&root, |_| anyhow::bail!("profil neuf"), |_, _| Ok(()))?;
        let source = dir.path().join("test.txt");
        fs::write(&source, b"abc")?;
        drive.import("", &source)?;
        let id = drive.entries[0].id.clone();
        let value = serde_json::json!({"artist":"Synthétique"});
        drive.attach_metadata(&id, "Test", value.clone())?;
        let second = serde_json::json!({"artist":"Autre"});
        drive.attach_metadata(&id, "Test", second.clone())?;
        drive.attach_metadata(&id, "Test", second.clone())?;
        drive.attach_metadata(&id, "Test", value.clone())?;
        drive.attach_metadata(&id, "FFprobe", value.clone())?;
        drive.attach_metadata(&id, "FFprobe", second.clone())?;
        let device = Device::decode(&drive.device.encode())?;
        drop(drive);
        let reopened = Drive::read_index(&root, DirectoryLock::acquire(&root)?, device)?;
        assert_eq!(reopened.entries[0].metadata["Test"], value);
        assert_eq!(reopened.entries[0].metadata["Test · 2"], second);
        assert_eq!(reopened.entries[0].metadata["FFprobe"], second);
        assert_eq!(reopened.entries[0].metadata.len(), 3);
        assert_eq!(
            serde_json::to_value(reopened.views())?[0]["metadata"]["Test"],
            value
        );
        Ok(())
    }
    #[test]
    fn encrypted_http_stream() -> Result<()> {
        use std::{net::TcpStream, time::Duration};

        let temp = tempfile::tempdir()?;
        let root = temp.path().join("drive");
        fs::create_dir(&root)?;
        let mut drive = Drive {
            _lock: DirectoryLock::acquire(&root)?,
            root,
            device: Device::generate()?,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        let mut data = vec![0; 1_048_593];
        guuu::fill_at(0, &mut data)?;
        let path = temp.path().join("synthetic.webm");
        fs::write(&path, &data)?;
        drive.import("", &path)?;
        fs::remove_file(path)?;
        let id = drive.list()[0].id.clone();
        let session = crate::Session::new(std::sync::Mutex::new(Some(drive)));
        let (_bridge, url) = crate::bridge::Bridge::open(session, id)
            .map_err(|_| anyhow::anyhow!("Ouverture impossible"))?;
        let (host, token) = url
            .strip_prefix("http://")
            .and_then(|s| s.split_once('/'))
            .context("Adresse invalide")?;
        ensure!(host.starts_with("127.0.0.1:"));
        let check = |key: &str, range: &str, status: u16, expected: &[u8]| -> Result<()> {
            let mut socket = TcpStream::connect(host)?;
            socket.set_read_timeout(Some(Duration::from_secs(10)))?;
            write!(
                socket,
                "GET /{key} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n{range}\r\n"
            )?;
            let mut response = Vec::new();
            socket.read_to_end(&mut response)?;
            let split = response
                .windows(4)
                .position(|w| w == b"\r\n\r\n")
                .context("Réponse incomplète")?;
            let headers = std::str::from_utf8(&response[..split])?.to_ascii_lowercase();
            assert!(headers.starts_with(&format!("http/1.1 {status} ")));
            let length = format!("content-length: {}", expected.len());
            assert!(headers.lines().any(|h| h == length));
            if status == 416 {
                assert!(headers.contains("content-range: bytes */1048593"));
            }
            assert!(response[split + 4..] == *expected);
            Ok(())
        };
        check(token, "", 200, &data)?;
        check(
            token,
            "Range: bytes=524287-524300\r\n",
            206,
            &data[524287..524301],
        )?;
        check(token, "Range: bytes=1048576-\r\n", 206, &data[1048576..])?;
        check(token, "Range: bytes=-8\r\n", 206, &data[data.len() - 8..])?;
        check(token, "Range: bytes=1048593-\r\n", 416, &[])?;
        check("invalid", "", 404, &[])
    }

    #[test]
    fn encrypted_roundtrip() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().join("drive");
        fs::create_dir(&root)?;
        let device = Device::generate()?;
        let identity = device.encode();
        let mut drive = Drive {
            root: root.clone(),
            _lock: DirectoryLock::acquire(&root)?,
            device,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        drive.mkdir("", "Films")?;
        assert!(drive.mkdir("", "Films").is_err());
        assert!(drive.mkdir("", "../x").is_err());
        let parent = drive.list()[0].id.clone();
        let path = temp.path().join("sample.bin");
        let data: Vec<_> = (0..150000).map(|i| i as u8).collect();
        fs::write(&path, &data)?;
        drive.import(&parent, &path)?;
        assert!(drive.import(&parent, &path).is_err());
        let other = temp.path().join("other.bin");
        fs::copy(&path, &other)?;
        drive.import(&parent, &other)?;
        drop(drive);
        let reopened = Drive::read_index(
            &root,
            DirectoryLock::acquire(&root)?,
            Device::decode(&identity)?,
        )?;
        let id = reopened.list()[1].id.clone();
        assert!(reopened.track_reader(&id, true).is_err());
        let (size, mut track) = reopened.track_reader(&id, false)?;
        assert_eq!(size, data.len() as u64);
        assert_eq!(track.stream_position()?, 64);
        let mut first = [0; 8];
        track.read_exact(&mut first)?;
        assert_eq!(first, data[..8]);
        assert_eq!(reopened.range(&id, 65530, 24)?, data[65530..65554]);
        assert_eq!(reopened.range(&id, 149999, 24)?, data[149999..]);
        assert!(reopened.range("../x", 0, 1).is_err());
        assert!(reopened.range(&id, u64::MAX, 1).is_err());
        fs::copy(root.join(&reopened.list()[2].id), root.join(&id))?;
        assert!(reopened.range(&id, 0, 1).is_err());
        assert!(!root.join("sample.bin").exists());
        Ok(())
    }

    #[test]
    fn directory_lock_releases_with_inherited_descriptor() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let held = DirectoryLock::acquire(root)?;
        let inherited = held.try_clone()?;
        assert!(DirectoryLock::acquire(root).is_err());
        assert!(DirectoryLock::acquire(root).is_err());
        drop(held);
        let reopened = DirectoryLock::acquire(root)?;
        drop(inherited);
        assert!(DirectoryLock::acquire(root).is_err());
        drop(reopened);
        assert!(Drive::existing_lock(root).is_err()); // missing index
        let _after_error = DirectoryLock::acquire(root)?;
        Ok(())
    }

    #[test]
    fn pending_recovery_and_lock() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let identity = Device::generate()?.encode();
        let load = |_: &str| Device::decode(&identity);
        let never_store = |_: &str, _: &Device| -> Result<()> { panic!("écriture inattendue") };
        let pending = root.join("profile.pending");
        let profile = root.join("profile");
        fs::write(&pending, random_id()?)?;
        let first = Drive::unlock_with(root, load, never_store)?;
        assert!(Drive::unlock_with(root, load, never_store).is_err());
        drop(first);
        fs::rename(&profile, &pending)?;
        drop(Drive::unlock_with(root, load, never_store)?);
        assert!(profile.exists() && !pending.exists());
        fs::remove_file(root.join("index.age"))?;
        assert!(Drive::unlock_with(root, load, never_store).is_err());
        assert!(!root.join("index.age").exists());
        Ok(())
    }

    #[test]
    fn reject_invalid_marker() -> Result<()> {
        let dir = tempfile::tempdir()?;
        for invalid in ["short".to_string(), "A".repeat(ID_LEN), "/".repeat(ID_LEN)] {
            fs::write(dir.path().join("profile"), invalid)?;
            assert!(
                Drive::unlock_with(
                    dir.path(),
                    |_| panic!("lecture inattendue"),
                    |_, _| panic!("écriture inattendue")
                )
                .is_err()
            );
        }
        Ok(())
    }

    #[test]
    fn migrate_legacy_index() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path();
        let device = Device::generate()?;
        let identity = device.encode();
        let drive = Drive {
            root: root.to_owned(),
            _lock: DirectoryLock::acquire(root)?,
            device,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        let id = random_id()?;
        let data = serde_json::to_vec(
            &serde_json::json!([{"id":id,"name":"old","parent":"","folder":false,"size":12,"modified":1}]),
        )?;
        let (file, _) = drive.encrypt(data.as_slice(), &[])?;
        file.persist(root.join("index.age"))?;
        drop(drive);
        let reopen = || {
            Drive::read_index(
                root,
                DirectoryLock::acquire(root)?,
                Device::decode(&identity)?,
            )
        };
        let drive = reopen()?;
        assert!(!drive.list()[0].copied);
        assert!(drive.remote_range(&id, 0, 1).is_err());
        assert!(!serde_json::to_string(&drive.list())?.contains("receipts"));
        drive.save()?;
        drop(drive);
        let current = reopen()?;
        assert_eq!(current.list()[0].id, id);
        assert!(current.checkpoints.is_empty() && current.spaces.is_empty());
        let view = serde_json::to_string(&current.views())?;
        assert!(!view.contains("checkpoints") && !view.contains("receipts"));
        let invalid = br#"{"version":1,"entries":[],"receipts":{},"checkpoints":{"orphan":null}}"#;
        let (temp, _) = current.encrypt(invalid.as_slice(), &[])?;
        temp.persist(root.join("index.age"))?;
        drop(current);
        assert!(reopen().is_err());
        Ok(())
    }

    #[test]
    fn verify_offline_restore() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("stage");
        fs::create_dir(&root)?;
        let identity = Device::generate()?.encode();
        let device = || Device::decode(&identity);
        let mut drive = Drive {
            root: root.clone(),
            _lock: DirectoryLock::acquire(&root)?,
            device: device()?,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        let input = dir.path().join("sample.bin");
        fs::write(&input, vec![42u8; 150000])?;
        drive.import("", &input)?;
        let path = root.join(&drive.entries[0].id);
        drop(drive);
        let verify = || Drive::verify_restored(&root, device()?);
        let restored = verify()?;
        assert!(verify().is_err());
        assert!(!root.join("profile").try_exists()?);
        drop(restored);
        fs::write(root.join("profile"), random_id()?)?;
        assert!(verify().is_err());
        fs::remove_file(root.join("profile"))?;
        let mut bytes = fs::read(&path)?;
        fs::remove_file(&path)?;
        assert!(verify().is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&input, &path)?;
            assert!(verify().is_err());
            fs::remove_file(&path)?;
        }
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&path, bytes)?;
        assert!(verify().is_err());
        Ok(())
    }

    #[test]
    fn export_complete_or_absent() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("drive");
        fs::create_dir(&root)?;
        let mut drive = Drive {
            root: root.clone(),
            _lock: DirectoryLock::acquire(&root)?,
            device: Device::generate()?,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        drive.mkdir("", "folder")?;
        let input = dir.path().join("sample.bin");
        let data = vec![42u8; 150000];
        fs::write(&input, &data)?;
        drive.import("", &input)?;
        let other = dir.path().join("other.bin");
        fs::copy(&input, &other)?;
        drive.import("", &other)?;
        let id = &drive.entries[1].id;
        let output = dir.path().join("out");
        fs::create_dir(&output)?;
        let target = output.join("clear.bin");
        assert!(drive.export(&drive.entries[0].id, false, &target).is_err());
        assert!(drive.export("../x", false, &target).is_err());
        assert!(drive.export(id, true, &target).is_err());
        assert!(drive.export(id, false, &root.join("clear.bin")).is_err());
        #[cfg(unix)]
        {
            let alias = dir.path().join("alias");
            std::os::unix::fs::symlink(&output, &alias)?;
            assert!(drive.export(id, false, &alias.join("clear.bin")).is_err());
        }
        drive.export(id, false, &target)?;
        assert_eq!(fs::read(&target)?, data);
        fs::write(&target, b"keep")?;
        assert!(drive.export(id, false, &target).is_err());
        assert_eq!(fs::read(&target)?, b"keep");
        fs::remove_file(&target)?;
        let path = root.join(id);
        let mut bytes = fs::read(&path)?;
        *bytes.last_mut().unwrap() ^= 1;
        for invalid in [
            bytes[..bytes.len() - 1].to_vec(),
            bytes,
            fs::read(root.join(&drive.entries[2].id))?,
        ] {
            fs::write(&path, invalid)?;
            assert!(drive.export(id, false, &target).is_err());
            assert!(fs::read_dir(&output)?.next().is_none());
        }
        Ok(())
    }

    #[test]
    fn encrypted_folder_resume() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path();
        let device = Device::generate()?;
        let identity = device.encode();
        let mut drive = Drive {
            root: root.to_owned(),
            _lock: DirectoryLock::acquire(root)?,
            device,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        };
        let destination = random_id()?;
        drive.add("", "Empty", None, Some(&destination))?;
        let first = drive.entries[0].checked_folder(&drive.device)?;
        assert!(!serde_json::to_string(&drive.views())?.contains("folder_cipher"));
        drop(drive);
        let mut reopened = Drive::verify_restored(root, Device::decode(&identity)?)?;
        assert!(first == reopened.entries[0].checked_folder(&reopened.device)?);
        assert!(reopened.range(&reopened.entries[0].id, 0, 1).is_err());
        reopened.entries[0].name = "Other".to_owned();
        reopened.save()?;
        drop(reopened);
        assert!(Drive::verify_restored(root, Device::decode(&identity)?).is_err());
        Ok(())
    }
}
