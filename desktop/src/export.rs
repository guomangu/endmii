//! Publication d’un export en clair après authentification du dernier octet.
use anyhow::{Context, Result, ensure};
use rustix::fs::{AtFlags, CWD, Mode, OFlags, linkat, openat};
use std::{
    fs::{File, Permissions},
    io::{self, Read},
    os::{fd::AsRawFd, unix::fs::PermissionsExt},
    path::{Component, Path},
};

fn directory(path: &Path) -> Result<File> {
    ensure!(path.is_absolute(), "Chemin absolu requis");
    let mut current = File::open("/")?;
    for part in path.components() {
        match part {
            Component::RootDir => continue,
            Component::Normal(name) => {
                current = File::from(openat(
                    &current,
                    name,
                    OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::DIRECTORY,
                    Mode::empty(),
                )?);
            }
            _ => anyhow::bail!("Chemin invalide"),
        }
    }
    Ok(current)
}

fn fill(file: &mut File, mut source: impl Read, expected: u64) -> Result<()> {
    file.set_permissions(Permissions::from_mode(0o600))?;
    let copied = io::copy(&mut source.by_ref().take(expected), file)?;
    ensure!(
        copied == expected && source.read(&mut [0])? == 0,
        "Flux incomplet ou trop long"
    );
    file.sync_all()?;
    Ok(())
}

pub fn publish(target: &Path, source: impl Read, expected: u64) -> Result<()> {
    let name = target.file_name().context("Nom absent")?;
    let dir = directory(target.parent().context("Dossier absent")?)?;
    let pinned = Path::new("/proc/self/fd").join(dir.as_raw_fd().to_string());
    let path = pinned.join(name);
    ensure!(
        matches!(path.symlink_metadata(),Err(e) if e.kind()==io::ErrorKind::NotFound),
        "Destination occupée"
    );
    // O_TMPFILE ne laisse aucun clair nommé en cas d’arrêt brutal.
    if let Ok(fd) = openat(
        &dir,
        ".",
        OFlags::WRONLY | OFlags::TMPFILE | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR,
    ) {
        let mut file = File::from(fd);
        fill(&mut file, source, expected)?;
        linkat(
            CWD,
            format!("/proc/self/fd/{}", file.as_raw_fd()),
            &dir,
            name,
            AtFlags::SYMLINK_FOLLOW,
        )?;
    } else {
        let mut temp = tempfile::NamedTempFile::new_in(&pinned)?;
        fill(temp.as_file_mut(), source, expected)?;
        temp.persist_noclobber(path).map_err(|e| e.error)?;
    }
    dir.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn exact_private_export_without_replacement() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let target = dir.path().join("export");
        publish(&target, &b"abc"[..], 3)?;
        assert_eq!(target.metadata()?.permissions().mode() & 0o777, 0o600);
        assert!(publish(&target, io::empty(), 0).is_err());
        assert_eq!(fs::read(&target)?, b"abc");
        let alias = dir.path().join("alias");
        symlink(dir.path(), &alias)?;
        assert!(publish(&alias.join("new"), io::empty(), 0).is_err());
        let dangling = dir.path().join("link");
        symlink(dir.path().join("absent"), &dangling)?;
        assert!(publish(&dangling, io::empty(), 0).is_err());
        Ok(())
    }

    #[test]
    fn failed_final_read_never_publishes() -> Result<()> {
        struct LateError;
        impl Read for LateError {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::other("authentification finale"))
            }
        }
        let dir = tempfile::tempdir()?;
        let target = dir.path().join("output");
        assert!(publish(&target, (&b"abc"[..]).chain(LateError), 3).is_err());
        assert!(publish(&target, &b"abc"[..], 2).is_err());
        assert!(publish(&target, &b"abc"[..], 4).is_err());
        assert_eq!(fs::read_dir(dir.path())?.count(), 0);
        Ok(())
    }
}
