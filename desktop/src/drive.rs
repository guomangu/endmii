use anyhow::{Context, Result, ensure};
use guuu::{identity::Device, open_age, vault};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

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
}

pub struct Drive {
    root: PathBuf,
    _lock: File,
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
    pub fn unlock(root: &Path) -> Result<Self> {
        Self::unlock_with(root, vault::load, vault::store)
    }

    fn unlock_with(
        root: &Path,
        load: impl FnOnce(&str) -> Result<Device>,
        store: impl FnOnce(&str, &Device) -> Result<()>,
    ) -> Result<Self> {
        fs::create_dir_all(root)?;
        let lock = File::open(root)?;
        lock.try_lock().context("Dossier déjà ouvert")?;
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
            ensure!(existing.entries.is_empty(), "Initialisation incohérente");
            existing
        } else {
            let fresh = Self {
                root: root.to_owned(),
                _lock: lock,
                device,
                entries: vec![],
            };
            fresh.save()?;
            fresh._lock.sync_all()?;
            fresh
        };
        fs::rename(pending, profile)?;
        drive._lock.sync_all()?;
        Ok(drive)
    }

    fn read_index(root: &Path, lock: File, device: Device) -> Result<Self> {
        let file = File::open(root.join("index.age"))?;
        let mut data = Vec::new();
        open_age(file, device.encryption())?
            .take(INDEX_LIMIT + 1)
            .read_to_end(&mut data)?;
        ensure!(data.len() as u64 <= INDEX_LIMIT, "Index trop grand");
        let entries: Vec<Entry> =
            serde_json::from_slice(&data).map_err(|_| anyhow::anyhow!("Index illisible"))?;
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
        }
        Ok(Self {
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
        let data = serde_json::to_vec(&self.entries)?;
        ensure!(data.len() as u64 <= INDEX_LIMIT, "Index trop grand");
        let (temp, _) = self.encrypt(data.as_slice(), &[])?;
        temp.persist(self.root.join("index.age"))
            .map_err(|e| e.error)?;
        Ok(())
    }

    pub fn list(&self) -> Vec<Entry> {
        self.entries.clone()
    }

    pub fn mkdir(&mut self, parent: &str, name: &str) -> Result<()> {
        self.add(parent, name, None)
    }

    pub fn import(&mut self, parent: &str, path: &Path) -> Result<()> {
        ensure!(
            fs::symlink_metadata(path)?.is_file(),
            "Fichier ordinaire requis"
        );
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .context("Nom invalide")?;
        self.add(parent, name, Some(File::open(path)?))
    }

    fn add(&mut self, parent: &str, name: &str, input: Option<File>) -> Result<()> {
        check(&self.entries, parent, name)?;
        let id = random_id()?;
        let modified = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let folder = input.is_none();
        let size = if let Some(file) = input {
            let (temp, size) = self.encrypt(file, id.as_bytes())?;
            temp.persist_noclobber(self.root.join(&id))
                .map_err(|e| e.error)?;
            size
        } else {
            0
        };
        self.entries.push(Entry {
            id,
            parent: parent.into(),
            name: name.into(),
            size,
            folder,
            modified,
        });
        if let Err(e) = self.save() {
            self.entries.pop();
            return Err(e);
        }
        self._lock.sync_all()?;
        Ok(())
    }

    pub fn range(&self, id: &str, start: u64, len: usize) -> Result<Vec<u8>> {
        let entry = self
            .entries
            .iter()
            .find(|e| e.id == id && !e.folder)
            .context("Fichier absent")?;
        ensure!(
            start <= entry.size && len <= 8 * 1024 * 1024,
            "Plage invalide"
        );
        let mut reader = open_age(File::open(self.root.join(id))?, self.device.encryption())?;
        let mut prefix = [0u8; ID_LEN];
        reader.read_exact(&mut prefix)?;
        ensure!(id.as_bytes() == prefix, "Objet inattendu");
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
    fn encrypted_http_stream() -> Result<()> {
        use std::{net::TcpStream, time::Duration};

        let temp = tempfile::tempdir()?;
        let root = temp.path().join("drive");
        fs::create_dir(&root)?;
        let mut drive = Drive {
            _lock: File::open(&root)?,
            root,
            device: Device::generate()?,
            entries: vec![],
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
            _lock: File::open(&root)?,
            device,
            entries: vec![],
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
        let reopened = Drive::read_index(&root, File::open(&root)?, Device::decode(&identity)?)?;
        let id = reopened.list()[1].id.clone();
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
}
