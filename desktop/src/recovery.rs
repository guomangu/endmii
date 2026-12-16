//! Sauvegarde hors ligne du profil bureau, sans configuration fournisseur.
use crate::drive::Drive;
use anyhow::{Context, Result, anyhow, ensure};
use guuu::identity::Device;
use rustix::fs::{OFlags, RenameFlags, renameat_with};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Component, Path},
};
use tempfile::TempDir;
use zeroize::Zeroizing;

const LIMIT: u64 = 32 << 20;
const COST: u8 = 16;
const MANIFEST: &str = "manifest.age";
const INDEX: &str = "index.age";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proof {
    name: String,
    size: u64,
    hash: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest<'a> {
    version: u8,
    device: &'a str,
    files: Vec<Proof>,
}

fn directory(path: &Path) -> Result<()> {
    ensure!(path.is_absolute(), "Chemin absolu requis");
    for part in path.components() {
        ensure!(
            matches!(part, Component::RootDir | Component::Normal(_)),
            "Chemin invalide"
        );
    }
    for parent in path.ancestors() {
        ensure!(
            fs::symlink_metadata(parent)?.is_dir(),
            "Répertoire direct requis"
        );
    }
    Ok(())
}

fn stage(source: &Path, target: &Path, pass: &str) -> Result<TempDir> {
    ensure!(
        pass.chars().filter(|c| !c.is_whitespace()).count() >= 20 && pass.len() <= 1024,
        "Phrase invalide"
    );
    directory(source)?;
    let parent = target.parent().context("Destination invalide")?;
    directory(parent)?;
    ensure!(
        !target.starts_with(source) && !source.starts_with(target),
        "Dossiers imbriqués"
    );
    ensure!(
        matches!(fs::symlink_metadata(target),Err(e) if e.kind()==std::io::ErrorKind::NotFound),
        "Destination occupée"
    );
    let temp = tempfile::Builder::new()
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(parent)?;
    Ok(temp)
}

fn publish(staging: &TempDir, target: &Path) -> Result<()> {
    let parent = File::open(target.parent().context("Parent absent")?)?;
    File::open(staging.path())?.sync_all()?;
    renameat_with(
        &parent,
        staging.path().file_name().context("Staging invalide")?,
        &parent,
        target.file_name().context("Destination invalide")?,
        RenameFlags::NOREPLACE,
    )?;
    // Après rename le profil existe. Ne jamais retirer sa clé si fsync échoue.
    Ok(())
}

fn input(path: &Path) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
        .open(path)?;
    let meta = file.metadata()?;
    ensure!(
        meta.is_file() && meta.nlink() == 1,
        "Fichier non régulier ou partagé"
    );
    Ok(file)
}

fn output(path: &Path) -> Result<File> {
    Ok(OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)?)
}

fn valid(name: &str) -> bool {
    name == INDEX
        || (name.len() == 64
            && name
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
}

fn contents(root: &Path, marker: &str) -> Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    for item in fs::read_dir(root)? {
        let item = item?;
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| anyhow!("Nom invalide"))?;
        ensure!(
            item.file_type()?.is_file() && (name == marker || valid(&name)),
            "Contenu inattendu"
        );
        input(&item.path())?;
        names.insert(name);
    }
    ensure!(
        names.remove(marker) && names.contains(INDEX),
        "Ensemble incomplet"
    );
    Ok(names)
}

fn expected(drive: &Drive) -> BTreeSet<String> {
    drive
        .list()
        .into_iter()
        .filter(|e| !e.folder)
        .map(|e| e.id)
        .chain([INDEX.to_owned()])
        .collect()
}

fn copy(source: &Path, target: &Path, name: &str, proof: Option<&Proof>) -> Result<Proof> {
    ensure!(valid(name), "Nom inattendu");
    let mut src = input(&source.join(name))?;
    let size = src.metadata()?.len();
    ensure!(
        size > 0 && proof.is_none_or(|p| p.size == size),
        "Taille inattendue"
    );
    let mut dest = output(&target.join(name))?;
    let mut digest = Sha256::new();
    let mut buf = vec![0; 256 * 1024];
    let mut remaining = size;
    while remaining > 0 {
        let n = remaining.min(buf.len() as u64) as usize;
        src.read_exact(&mut buf[..n])?;
        digest.update(&buf[..n]);
        dest.write_all(&buf[..n])?;
        remaining -= n as u64;
    }
    ensure!(src.read(&mut [0])? == 0, "Fichier modifié");
    let hash = hex::encode(digest.finalize());
    ensure!(proof.is_none_or(|p| p.hash == hash), "Empreinte invalide");
    dest.sync_all()?;
    Ok(Proof {
        name: name.into(),
        size,
        hash,
    })
}

pub fn backup(profile: &Path, destination: &Path, pass: &str) -> Result<()> {
    let staging = stage(profile, destination, pass)?;
    input(&profile.join("profile"))?;
    input(&profile.join(INDEX))?;
    let drive = Drive::for_backup(profile)?;
    let names = expected(&drive);
    let files = names
        .iter()
        .map(|name| copy(profile, staging.path(), name, None))
        .collect::<Result<Vec<_>>>()?;
    let secret = drive.backup_device().encode();
    let verified = Drive::verify_restored(staging.path(), Device::decode(&secret)?)?;
    ensure!(expected(&verified) == names, "Copie incohérente");
    drop(verified);
    let mut recipient = age::scrypt::Recipient::new(pass.to_owned().into());
    recipient.set_work_factor(COST);
    let encryptor =
        age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))?;
    let mut writer = encryptor.wrap_output(output(&staging.path().join(MANIFEST))?)?;
    serde_json::to_writer(
        &mut writer,
        &Manifest {
            version: 1,
            device: &secret,
            files,
        },
    )
    .map_err(|_| anyhow!("Écriture du manifeste impossible"))?;
    let file = writer.finish()?;
    ensure!(file.metadata()?.len() <= LIMIT, "Manifeste trop grand");
    file.sync_all()?;
    publish(&staging, destination)?;
    File::open(destination.parent().context("Destination invalide")?)?.sync_all()?;
    Ok(())
}

fn decrypt(path: &Path, pass: &str) -> Result<Zeroizing<Vec<u8>>> {
    let file = input(path)?;
    let size = file.metadata()?.len();
    ensure!(size <= LIMIT, "Manifeste trop grand");
    let mut identity = age::scrypt::Identity::new(pass.to_owned().into());
    identity.set_max_work_factor(COST);
    let decryptor = age::Decryptor::new(file.take(size))?;
    ensure!(decryptor.is_scrypt(), "Format invalide");
    let mut reader = decryptor.decrypt(std::iter::once(&identity as &dyn age::Identity))?;
    let mut buf = Zeroizing::new(Vec::with_capacity(size as usize));
    reader.read_to_end(&mut buf)?;
    Ok(buf)
}

pub fn restore(archive: &Path, profile: &Path, pass: &str) -> Result<()> {
    let staging = stage(archive, profile, pass)?;
    let mut names = contents(archive, MANIFEST)?;
    let bytes = decrypt(&archive.join(MANIFEST), pass)
        .map_err(|_| anyhow!("Archive ou phrase invalide"))?;
    let manifest: Manifest<'_> =
        serde_json::from_slice(&bytes).map_err(|_| anyhow!("Manifeste invalide"))?;
    ensure!(
        manifest.version == 1 && manifest.files.len() == names.len(),
        "Inventaire invalide"
    );
    let device = Device::decode(manifest.device)?;
    for item in &manifest.files {
        ensure!(names.remove(&item.name), "Objet absent ou répété");
        copy(archive, staging.path(), &item.name, Some(item))?;
    }
    let restored = Drive::verify_restored(staging.path(), device)?;
    ensure!(
        expected(&restored) == manifest.files.iter().map(|p| p.name.clone()).collect(),
        "Index incohérent"
    );
    let id = restored.register_restored()?;
    if let Err(error) = publish(&staging, profile) {
        guuu::vault::clear(&id).context("Nettoyage du trousseau impossible")?;
        return Err(error);
    }
    File::open(profile.parent().context("Profil invalide")?)?.sync_all()?;
    Ok(())
}

#[cfg(test)]
#[path = "recovery_tests.rs"]
mod recovery_tests;
