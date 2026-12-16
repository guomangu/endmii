//! Seul le descripteur chiffré passe par le catalogue. Le média reste sur S3.
use crate::{
    s3::{self, MediaReceipt},
    settings::Config,
};
use age::{pq, secrecy::ExposeSecret};
use anyhow::{Result, anyhow, ensure};
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Seek, SeekFrom, Write};
use zeroize::Zeroizing;

const MAGIC: &[u8] = b"\xffGUUU/media/1\0";
const MAX: u64 = 50 << 30;
const LIMIT: usize = 64 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Descriptor {
    name: String,
    pub size: u64,
    prefix: String,
    secret: String,
    receipt: MediaReceipt,
}

fn validate(name: &str, size: u64) -> Result<()> {
    ensure!(
        (1..=MAX).contains(&size)
            && (1..=255).contains(&name.len())
            && name.trim() == name
            && !name.contains(['/', '\\', ':'])
            && !name.chars().any(char::is_control),
        "Nom ou taille incompatible"
    );
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    ensure!(
        matches!(
            ext.as_deref(),
            Some(
                "mp4"
                    | "m4v"
                    | "webm"
                    | "ogv"
                    | "mp3"
                    | "ogg"
                    | "oga"
                    | "opus"
                    | "flac"
                    | "aac"
                    | "m4a"
                    | "wav"
                    | "png"
                    | "jpg"
                    | "jpeg"
                    | "gif"
                    | "webp"
                    | "pdf"
                    | "txt"
                    | "md"
                    | "log"
                    | "json"
                    | "csv"
            )
        ),
        "Format non pris en charge"
    );
    Ok(())
}

pub(crate) fn parse(
    data: &[u8],
    name: &str,
    space: &str,
    destination: &str,
) -> Result<Option<Descriptor>> {
    ensure!(data.len() <= LIMIT, "Descripteur trop long");
    let Some(raw) = data.strip_prefix(MAGIC) else {
        ensure!(std::str::from_utf8(data).is_ok(), "Contenu inconnu");
        return Ok(None);
    };
    let descriptor: Descriptor =
        ciborium::from_reader(raw).map_err(|_| anyhow!("Descripteur invalide"))?;
    validate(name, descriptor.size)?;
    ensure!(
        descriptor.name == name
            && descriptor.prefix.len() == 64
            && descriptor
                .prefix
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
        "Pièce jointe substituée"
    );
    descriptor.receipt.validate(space, destination)?;
    let key = descriptor
        .secret
        .parse::<pq::Identity>()
        .map_err(|_| anyhow!("Clé invalide"))?;
    ensure!(
        key.to_string().expose_secret() == descriptor.secret,
        "Clé non canonique"
    );
    ensure!(
        descriptor.encode()?.as_slice() == data,
        "Descripteur non canonique"
    );
    Ok(Some(descriptor))
}

impl Drop for Descriptor {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.secret);
    }
}
impl Descriptor {
    fn encode(&self) -> Result<Zeroizing<Vec<u8>>> {
        let mut bytes = Zeroizing::new(Vec::with_capacity(LIMIT));
        bytes.extend_from_slice(MAGIC);
        ciborium::into_writer(self, &mut *bytes)?;
        ensure!(bytes.len() <= LIMIT, "Descripteur trop long");
        Ok(bytes)
    }

    pub fn open(&self, config: Config, space: &str) -> Result<impl Read + Seek + Send + use<>> {
        let key = self
            .secret
            .parse::<pq::Identity>()
            .map_err(|_| anyhow!("Clé invalide"))?;
        let source = s3::reopen_media(config, space, &self.receipt, &key)?;
        checked_reader(source, &key, &self.prefix, self.size)
    }
}

fn checked_reader<R: Read + Seek>(
    source: R,
    key: &pq::Identity,
    prefix: &str,
    size: u64,
) -> Result<impl Read + Seek + use<R>> {
    let mut reader = crate::open_age(source, key)?;
    let mut found = [0; 64];
    reader.read_exact(&mut found)?;
    ensure!(
        found == prefix.as_bytes() && reader.seek(SeekFrom::End(0))? == size + 64,
        "Objet média différent"
    );
    reader.seek(SeekFrom::Start(64))?;
    Ok(reader)
}

fn encrypt(
    mut input: impl Read,
    size: u64,
    prefix: &str,
    key: &pq::Identity,
) -> Result<std::fs::File> {
    let recipient = key.to_public();
    let enc = age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))?;
    let mut writer = enc.wrap_output(tempfile::tempfile()?)?;
    writer.write_all(prefix.as_bytes())?;
    ensure!(
        io::copy(&mut input.by_ref().take(size), &mut writer)? == size
            && input.read(&mut [0])? == 0,
        "Taille source incompatible"
    );
    let mut file = writer.finish()?;
    file.rewind()?;
    Ok(file)
}

pub(crate) fn upload(
    config: Config,
    space: &str,
    name: &str,
    size: u64,
    input: impl Read,
) -> Result<Zeroizing<Vec<u8>>> {
    validate(name, size)?;
    let prefix = crate::store::random_space()?;
    let key = pq::Identity::generate();
    let mut file = encrypt(input, size, &prefix, &key)?;
    let receipt = s3::backup_media(config, space, &mut file, &key.to_public())?;
    Descriptor {
        name: name.to_owned(),
        size,
        prefix,
        secret: key.to_string().expose_secret().to_owned(),
        receipt,
    }
    .encode()
}

#[test]
fn encrypted_attachment_is_bound_to_source() -> Result<()> {
    let key = pq::Identity::generate();
    let prefix = "ab".repeat(32);
    let bytes = b"123456";
    for size in [5, 7] {
        assert!(encrypt(bytes.as_slice(), size, &prefix, &key).is_err());
    }
    let file = || encrypt(bytes.as_slice(), 6, &prefix, &key);
    assert!(checked_reader(file()?, &key, &"cd".repeat(32), 6).is_err());
    assert!(checked_reader(file()?, &key, &prefix, 5).is_err());
    let mut reader = checked_reader(file()?, &key, &prefix, 6)?;
    assert_eq!(reader.stream_position()?, 64);
    let mut data = Vec::new();
    reader.read_to_end(&mut data)?;
    assert_eq!(data, bytes);
    assert!(parse(MAGIC, "note.txt", "", "").is_err());
    assert!(parse(b"GUUU/media/1", "note.txt", "", "")?.is_none());
    assert!(validate("x.mp4", MAX + 1).is_err());
    assert!(validate("x.svg", 5).is_err());
    Ok(())
}

#[test]
fn descriptor_roundtrip_and_text_isolation() -> Result<()> {
    use crate::{
        exchange, identity::Device, invitation::Role, proposal, publication, sharing, store::Store,
    };
    let id = "ab".repeat(32);
    let destination = "01".repeat(32);
    let name = "son.wav";
    let key = pq::Identity::generate();
    let descriptor = Descriptor {
        name: name.into(),
        size: 3,
        prefix: "ef".repeat(32),
        secret: key.to_string().expose_secret().to_owned(),
        receipt: MediaReceipt::fixture(),
    };
    let bytes = descriptor.encode()?;
    let parsed =
        parse(&bytes, name, &id, &destination)?.ok_or_else(|| anyhow!("Descripteur attendu"))?;
    assert_eq!(parsed.size, 3);
    ensure!(
        parsed.encode()?.as_slice() == bytes.as_slice(),
        "Aller-retour invalide"
    );
    assert!(parse(&bytes, "autre.wav", &id, &destination).is_err());
    assert!(parse(&bytes, name, &destination, &destination).is_err());
    assert!(parse(&bytes, name, &id, &id).is_err());
    let owner = Device::generate()?;
    let mut store = Store::open(std::path::Path::new(":memory:"))?;
    let mut space = exchange::create(&mut store, &owner, &id, &destination)?;
    let base = publication::sync(&store, &id, &owner.signing().verifying_key(), &owner, None)?;
    let payload = proposal::submit(&id, &base, &owner, &owner.recipient(), name, &bytes)?;
    let author = sharing::Member::new(&owner, Role::Contributor);
    sharing::accept(&id, &base, &owner, &author, &payload)?.commit(&mut store)?;
    assert!(space.read(&mut store, &owner, name).is_err());
    let view = space.view(&mut store, &owner)?;
    assert!(view.files.is_empty());
    assert_eq!(view.media.len(), 1);
    assert_eq!(view.media[0].name, name);
    assert_eq!(view.media[0].size, 3);
    Ok(())
}
