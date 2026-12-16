//! Annonce privée de la session au relais Linux. Aucun jeton navigateur dans la route.
use rustix::fs::{Mode, OFlags, mkdirat, openat};
use std::{
    fs::{self, File, Metadata, Permissions},
    io::{self, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, PermissionsExt},
    },
    path::{Component, Path, PathBuf},
};
use tempfile::NamedTempFile;
use zeroize::Zeroizing;

const DIRECTORY: &str = "guuu-gateway";

fn check(valid: bool) -> io::Result<()> {
    if valid {
        Ok(())
    } else {
        Err(io::ErrorKind::PermissionDenied.into())
    }
}

fn private(meta: &Metadata, uid: u32, mode: u32) -> io::Result<()> {
    check(meta.uid() == uid && meta.mode() & 0o7777 == mode)
}

fn directory(path: &Path) -> io::Result<File> {
    check(path.is_absolute())?;
    let mut dir = File::open("/")?;
    for component in path.components() {
        match component {
            Component::RootDir => continue,
            Component::Normal(name) => {
                dir = File::from(openat(
                    &dir,
                    name,
                    OFlags::RDONLY | OFlags::CLOEXEC | OFlags::DIRECTORY | OFlags::NOFOLLOW,
                    Mode::empty(),
                )?);
            }
            _ => return Err(io::ErrorKind::InvalidInput.into()),
        }
    }
    Ok(dir)
}

fn effective_uid() -> io::Result<u32> {
    fs::read_to_string("/proc/self/status")?
        .lines()
        .find_map(|line| line.strip_prefix("Uid:"))
        .and_then(|v| v.split_whitespace().nth(1)?.parse().ok())
        .ok_or_else(|| io::ErrorKind::PermissionDenied.into())
}

pub struct Relay {
    pub secret: Zeroizing<String>,
    directory: File,
    published: File,
}

impl Relay {
    pub fn publish(port: u16) -> io::Result<Self> {
        let root = std::env::var_os("XDG_RUNTIME_DIR").ok_or(io::ErrorKind::NotFound)?;
        Self::at(Path::new(&root), port)
    }

    fn at(root: &Path, port: u16) -> io::Result<Self> {
        let uid = effective_uid()?;
        let runtime = directory(root)?;
        private(&runtime.metadata()?, uid, 0o700)?;
        match mkdirat(&runtime, DIRECTORY, Mode::from_raw_mode(0o700)) {
            Ok(()) | Err(rustix::io::Errno::EXIST) => {}
            Err(e) => return Err(e.into()),
        }
        let dir = File::from(openat(
            &runtime,
            DIRECTORY,
            OFlags::RDONLY | OFlags::CLOEXEC | OFlags::DIRECTORY | OFlags::NOFOLLOW,
            Mode::empty(),
        )?);
        private(&dir.metadata()?, uid, 0o700)?;
        // Utiliser le répertoire épinglé, y compris si un parent est renommé.
        let pinned = PathBuf::from(format!("/proc/self/fd/{}", dir.as_raw_fd()));
        dir.try_lock()?;
        let path = pinned.join("route");
        match fs::symlink_metadata(&path) {
            Ok(m) => {
                check(m.is_file() && m.nlink() == 1)?;
                private(&m, uid, 0o600)?;
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let mut bytes = Zeroizing::new([0u8; 32]);
        getrandom::fill(&mut *bytes).map_err(|_| io::ErrorKind::Other)?;
        let secret = Zeroizing::new(hex::encode(*bytes));
        let mut temp = NamedTempFile::new_in(&pinned)?;
        temp.as_file()
            .set_permissions(Permissions::from_mode(0o600))?;
        writeln!(temp, "{port} {}", secret.as_str())?;
        temp.as_file().sync_all()?;
        temp.as_file().try_lock()?;
        let published = temp.persist(path).map_err(|e| e.error)?;
        let relay = Self {
            secret,
            directory: dir,
            published,
        };
        relay.directory.unlock()?;
        Ok(relay)
    }

    pub fn remove(&self) {
        let _ = self.remove_owned();
        let _ = self.published.unlock();
    }

    fn remove_owned(&self) -> io::Result<()> {
        let pinned = PathBuf::from(format!("/proc/self/fd/{}", self.directory.as_raw_fd()));
        let guard = File::open(&pinned)?;
        guard.try_lock()?;
        let target = pinned.join("route");
        let current = fs::symlink_metadata(&target)?;
        let own = self.published.metadata()?;
        check(
            current.is_file()
                && current.nlink() == 1
                && current.dev() == own.dev()
                && current.ino() == own.ino(),
        )?;
        fs::remove_file(target)
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.remove();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    #[test]
    fn replacement_and_revocation() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        fs::set_permissions(root.path(), Permissions::from_mode(0o700))?;
        let path = root.path().join(DIRECTORY).join("route");
        let first = Relay::at(root.path(), 3456)?;
        let second = Relay::at(root.path(), 5678)?;
        drop(first);
        let external = File::open(&path)?;
        assert!(matches!(
            external.try_lock(),
            Err(fs::TryLockError::WouldBlock)
        ));
        let text = fs::read_to_string(&path)?;
        assert!(text == format!("5678 {}\n", second.secret.as_str()));
        assert_eq!(second.secret.len(), 64);
        assert_eq!(fs::metadata(&path)?.mode() & 0o777, 0o600);
        second.remove();
        external.try_lock()?;
        assert!(!path.try_exists()?);
        Ok(())
    }

    #[test]
    fn refuse_links_and_open_permissions() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join(DIRECTORY);
        fs::set_permissions(root.path(), Permissions::from_mode(0o755))?;
        assert!(Relay::at(root.path(), 3456).is_err());
        fs::set_permissions(root.path(), Permissions::from_mode(0o700))?;
        symlink(root.path(), &path)?;
        assert!(Relay::at(root.path(), 3456).is_err());
        fs::remove_file(&path)?;
        fs::create_dir(&path)?;
        fs::set_permissions(&path, Permissions::from_mode(0o700))?;
        symlink(root.path(), path.join("route"))?;
        assert!(Relay::at(root.path(), 3456).is_err());
        Ok(())
    }
}
