use super::{backup, restore};
use crate::drive::Drive;
use anyhow::{Result, ensure};
use guuu::vault;
use std::{env, fs, os::unix::fs::symlink};

fn phrase() -> Result<age::secrecy::SecretString> {
    let mut random = [0; 32];
    getrandom::fill(&mut random).map_err(|_| anyhow::anyhow!("Aléa indisponible"))?;
    Ok(hex::encode(random).into())
}

#[test]
#[ignore = "Réservé au trousseau jetable de tests/recovery.sh"]
fn isolated_recovery() -> Result<()> {
    use age::secrecy::ExposeSecret;
    ensure!(env::var("GUUU_ISOLATED")? == "1");
    ensure!(!env::var("DBUS_SESSION_BUS_ADDRESS")?.is_empty());
    let home = fs::canonicalize(env::var("HOME")?)?;
    ensure!(home.starts_with("/dev/shm") && home == fs::canonicalize(env::temp_dir())?);
    ensure!(env::current_dir()? == home);
    let temp = tempfile::tempdir_in(home)?;
    let dir = temp.path();
    let source = dir.join("original");
    let archive = dir.join("archive");
    let target = dir.join("restored");
    let input = dir.join("synthetic.bin");
    let mut data = vec![0; 131_089];
    guuu::fill_at(42, &mut data)?;
    fs::write(&input, &data)?;
    let mut drive = Drive::unlock(&source)?;
    drive.import("", &input)?;
    let id = drive.list()[0].id.clone();
    let secret = phrase()?;
    let pass = secret.expose_secret();
    assert!(backup(&source, &archive, pass).is_err());
    assert!(!archive.exists());
    drop(drive);
    fs::remove_file(input)?;
    backup(&source, &archive, pass)?;
    assert!(backup(&source, &archive, pass).is_err());
    let marker = fs::read_to_string(source.join("profile"))?;
    vault::clear(&marker)?;
    assert!(Drive::unlock(&source).is_err());
    fs::remove_dir_all(&source)?;

    let object = archive.join(&id);
    let external = dir.join("external");
    fs::rename(&object, &external)?;
    symlink(&external, &object)?;
    assert!(restore(&archive, &target, pass).is_err());
    assert!(!target.exists());
    fs::remove_file(&object)?;
    fs::rename(&external, &object)?;
    let mut bytes = fs::read(&object)?;
    fs::write(&object, &bytes[..bytes.len() - 1])?;
    assert!(restore(&archive, &target, pass).is_err());
    assert!(!target.exists());
    fs::write(&object, &bytes)?;

    bytes[100] ^= 1;
    fs::write(&object, &bytes)?;
    assert!(restore(&archive, &target, pass).is_err());
    assert!(!target.exists());
    bytes[100] ^= 1;
    fs::write(&object, &bytes)?;
    assert!(restore(&archive, &target, phrase()?.expose_secret()).is_err());
    assert!(!target.exists());

    restore(&archive, &target, pass)?;
    assert!(restore(&archive, &target, pass).is_err());
    let restored = Drive::unlock(&target)?;
    let entries = restored.list();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].name, "synthetic.bin");
    assert_eq!(entries[0].id, id);
    assert!(restored.range(&id, 0, data.len())? == data);
    drop(restored);
    vault::clear(&fs::read_to_string(target.join("profile"))?)?;
    Ok(())
}

#[test]
#[ignore = "Réservé au contrôle CLI dans une session D-Bus jetable"]
fn isolated_seed_cli() -> Result<()> {
    ensure!(env::var("GUUU_ISOLATED")? == "1");
    ensure!(!env::var("DBUS_SESSION_BUS_ADDRESS")?.is_empty());
    let data = std::path::PathBuf::from(env::var("XDG_DATA_HOME")?);
    let home = fs::canonicalize(env::var("HOME")?)?;
    ensure!(home.starts_with("/dev/shm") && home != std::path::Path::new("/dev/shm"));
    ensure!(data == home.join("data"));
    let profile = data.join("app.guuu.desktop");
    fs::create_dir_all(&data)?;
    ensure!(fs::canonicalize(&data)? == data);
    fs::create_dir(&profile)?;
    let temp = tempfile::tempdir_in(&data)?;
    let input = temp.path().join("exemple.bin");
    let mut corpus = vec![0; 131_089];
    guuu::fill_at(42, &mut corpus)?;
    fs::write(&input, &corpus)?;
    let mut drive = Drive::unlock(&profile)?;
    drive.import("", &input)?;
    assert_eq!(drive.list().len(), 1);
    Ok(())
}
