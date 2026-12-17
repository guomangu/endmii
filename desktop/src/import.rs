//! Parcours itératif. Chaque entrée est publiée avant de passer à la suivante.
use super::*;
use rustix::fs::{Mode, OFlags, openat};
use std::os::{fd::AsRawFd, unix::fs::MetadataExt};
use std::path::Component;

const MAX_VISITS: usize = 10_000;
const MAX_PENDING: usize = 1_024;
const MAX_DEPTH: usize = 64;
const MAX_PATH: usize = 4_095;

#[derive(Serialize, Default)]
pub struct ImportReport {
    pub entries: Vec<EntryView>,
    pub files: usize,
    pub folders: usize,
    pub renamed: usize,
    pub failed: usize,
    pub pending: usize,
    pub cancelled: bool,
}

// O_PATH évite d'ouvrir périphériques et tubes avant d'avoir vérifié leur type.
fn pin(path: &Path, profile: &fs::Metadata) -> Result<File> {
    ensure!(path.is_absolute(), "Chemin absolu requis");
    let mut node = File::open("/")?;
    for component in path.components() {
        let name = match component {
            Component::RootDir => continue,
            Component::Normal(name) => name,
            _ => anyhow::bail!("Chemin ambigu"),
        };
        node = File::from(openat(
            &node,
            name,
            OFlags::PATH | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )?);
        let meta = node.metadata()?;
        ensure!(meta.is_file() || meta.is_dir(), "Type interdit");
        ensure!(
            (meta.dev(), meta.ino()) != (profile.dev(), profile.ino()),
            "Profil exclu"
        );
    }
    Ok(node)
}

fn available(entries: &[Entry], parent: &str, name: &str, folder: bool) -> Result<String> {
    check(&[], "", name)?;
    let names: std::collections::HashSet<_> = entries
        .iter()
        .filter(|e| e.parent == parent)
        .map(|e| e.name.as_str())
        .collect();
    if !names.contains(name) {
        return Ok(name.to_owned());
    }
    let split = if folder {
        None
    } else {
        name.rfind('.').filter(|&i| i > 0 && name.len() - i <= 128)
    };
    let (stem, ext) = name.split_at(split.unwrap_or(name.len()));
    for n in 2..=names.len() + 2 {
        let suffix = format!(" ({n}){ext}");
        let mut end = stem.len().min(255 - suffix.len());
        while !stem.is_char_boundary(end) {
            end -= 1;
        }
        let candidate = format!("{}{}", &stem[..end], suffix);
        if !names.contains(candidate.as_str()) {
            return Ok(candidate);
        }
    }
    anyhow::bail!("Nom indisponible")
}

impl Drive {
    pub fn retry_import(&mut self, id: &str) -> Result<()> {
        let destination = self
            .entries
            .iter()
            .find(|e| e.id == id)
            .and_then(|e| e.pending.clone())
            .context("Aucune copie en attente")?;
        self.copy_s3(id, &destination)
    }

    pub fn import_batch(
        &mut self,
        parent: &str,
        paths: &[PathBuf],
        destination: Option<&str>,
    ) -> Result<ImportReport> {
        self.import_limited(parent, paths, destination, MAX_VISITS)
    }

    fn import_limited(
        &mut self,
        parent: &str,
        paths: &[PathBuf],
        destination: Option<&str>,
        mut remaining: usize,
    ) -> Result<ImportReport> {
        ensure!(
            parent.is_empty() || self.entries.iter().any(|e| e.id == parent && e.folder),
            "Dossier absent"
        );
        ensure!(destination.is_none_or(valid_id), "Destination invalide");
        let mut report = ImportReport {
            cancelled: paths.is_empty(),
            ..Default::default()
        };
        let profile = self._lock.metadata()?;
        ensure!(profile.is_dir(), "Verrou de profil invalide");
        let mut roots = paths.iter();
        let mut stack: Vec<(String, PathBuf, usize)> = Vec::new();
        loop {
            let (parent, path, depth) = if let Some(entry) = stack.pop() {
                entry
            } else {
                if remaining == 0 {
                    report.failed += roots.len();
                    break;
                }
                let Some(path) = roots.next() else { break };
                remaining -= 1;
                if path.as_os_str().len() > MAX_PATH {
                    report.failed += 1;
                    continue;
                }
                (parent.to_owned(), path.clone(), 1)
            };
            let result = (|| -> Result<()> {
                let original = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .context("Nom invalide")?;
                let node = pin(&path, &profile)?;
                let pinned = Path::new("/proc/self/fd").join(node.as_raw_fd().to_string());
                let folder = node.metadata()?.is_dir();
                let name = available(&self.entries, &parent, original, folder)?;
                if folder {
                    // Un dossier non parcouru compte pour un refus, sans estimer
                    // le nombre de descendants. Ne pas sonder au-delà du budget.
                    ensure!(depth < MAX_DEPTH && remaining > 0, "Parcours limité");
                    let mut children = fs::read_dir(pinned)?;
                    self.add(&parent, &name, None, destination)?;
                    report.folders += 1;
                    let id = &self.entries.last().context("Dossier absent")?.id;
                    loop {
                        if remaining == 0 || stack.len() == MAX_PENDING {
                            report.failed += 1;
                            break;
                        }
                        let Some(child) = children.next() else { break };
                        remaining -= 1;
                        match child {
                            // Les entrées cachées nécessitent une sélection explicite.
                            Ok(item) if item.file_name().as_encoded_bytes().starts_with(b".") => {
                                report.failed += 1
                            }
                            Ok(item) => {
                                let child = path.join(item.file_name());
                                if child.as_os_str().len() > MAX_PATH {
                                    report.failed += 1;
                                } else {
                                    stack.push((id.clone(), child, depth + 1));
                                }
                            }
                            Err(_) => report.failed += 1,
                        }
                    }
                } else {
                    self.add(&parent, &name, Some(File::open(pinned)?), destination)?;
                    report.files += 1;
                }
                if destination.is_some() {
                    let id = self.entries.last().context("Fichier absent")?.id.clone();
                    if self.retry_import(&id).is_err() {
                        if self.entries.last().is_some_and(|e| e.pending.is_some()) {
                            report.pending += 1;
                        } else {
                            report.failed += 1;
                        }
                    }
                }
                report.renamed += usize::from(name != original);
                Ok(())
            })();
            if result.is_err() {
                report.failed += 1;
            }
        }
        report.entries = self.views();
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_selection() -> Result<()> {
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
        assert!(drive.import_batch("", &[], None)?.cancelled);
        let tree = dir.path().join("tree");
        fs::create_dir_all(tree.join("empty"))?;
        let path = dir.path().join("a.txt");
        fs::write(&path, b"hello")?;
        fs::write(tree.join("b.txt"), b"nested")?;
        fs::write(tree.join(".private"), b"hidden")?;
        let alias = dir.path().join("link");
        std::os::unix::fs::symlink(&tree, &alias)?;
        std::os::unix::fs::symlink(&path, tree.join("link"))?;
        let socket = dir.path().join("socket");
        let _listener = std::os::unix::net::UnixListener::bind(&socket)?;
        let r = drive.import_batch(
            "",
            &[
                tree,
                path.clone(),
                path.clone(),
                root.clone(),
                alias.join("b.txt"),
                socket,
            ],
            None,
        )?;
        assert_eq!(
            (r.files, r.folders, r.renamed, r.failed, r.pending),
            (3, 2, 1, 5, 0)
        );
        let folder = drive.entries.iter().find(|e| e.name == "tree").unwrap();
        assert_eq!(
            drive
                .entries
                .iter()
                .filter(|e| e.parent == folder.id)
                .count(),
            2
        );
        let second = drive
            .entries
            .iter()
            .find(|e| e.name == "a (2).txt")
            .unwrap();
        assert_eq!(drive.range(&second.id, 0, 5)?, b"hello");
        assert!(drive.import_batch("", &[path], Some("bad")).is_err());
        let target = random_id()?;
        drive.add(
            "",
            "pending",
            Some(File::open(dir.path().join("a.txt"))?),
            Some(&target),
        )?;
        let id = drive.entries.last().unwrap().id.clone();
        assert!(drive.copy_s3(&id, &random_id()?).is_err());
        let key = drive.device.encode();
        drop(drive);
        let loaded =
            Drive::read_index(&root, DirectoryLock::acquire(&root)?, Device::decode(&key)?)?;
        assert_eq!(
            loaded.entries.last().unwrap().pending.as_ref(),
            Some(&target)
        );
        Ok(())
    }

    #[test]
    fn hidden_entries_exhaust_budget_before_descent() -> Result<()> {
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
        let tree = dir.path().join("folder");
        fs::create_dir(&tree)?;
        fs::write(tree.join(".first"), b"1")?;
        fs::write(tree.join(".second"), b"2")?;
        let extra = dir.path().join("extra");
        fs::write(&extra, b"x")?;
        let r = drive.import_limited("", &[tree, extra], None, 2)?;
        // Un caché, le dossier interrompu et la racine non examinée.
        assert_eq!((r.files, r.folders, r.failed), (0, 1, 3));
        let long = PathBuf::from("a".repeat(MAX_PATH + 1));
        assert_eq!(drive.import_batch("", &[long], None)?.failed, 1);
        Ok(())
    }
}
