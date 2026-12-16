//! Les clés sont dérivées uniquement d’identifiants binaires de taille fixe.
use super::{Config, Manifest, Object, OwnedRemote, Verified, destination, valid_etag};
use anyhow::{Result, anyhow, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Seek, Write};

const MAX_MEDIA: u64 = 51 << 30;
// 52 224 pages au plus, chacune représentée par 66 octets CBOR au maximum.
const MAX_MANIFEST: u64 = 4 << 20;
const DOMAIN: &str = "guuu/media/pages/v1";

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Binding {
    space: [u8; 32],
    destination: [u8; 32],
    nonce: [u8; 16],
    len: u64,
    etag: String,
}

impl Binding {
    fn prefix(&self) -> String {
        format!(
            "guuu-tests/{}/media/{}",
            hex::encode(self.space),
            hex::encode(self.nonce)
        )
    }
    fn payload(&self) -> String {
        format!("{}/payload.age", self.prefix())
    }
    fn manifest(&self) -> String {
        format!("{}/manifest.age", self.prefix())
    }
}

/// À conserver dans un catalogue authentifié. Aucune clé S3 libre.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MediaReceipt {
    version: u8,
    binding: Binding,
    manifest_etag: String,
    manifest_len: u64,
    digest: [u8; 32],
}

fn space_id(space: &str) -> Result<[u8; 32]> {
    let mut id = [0; 32];
    ensure!(
        space.len() == 64
            && hex::decode_to_slice(space, &mut id).is_ok()
            && hex::encode(id) == space,
        "Espace média invalide"
    );
    Ok(id)
}

impl MediaReceipt {
    pub fn validate(&self, space: &str, destination: &str) -> Result<()> {
        ensure!(
            self.version == 1
                && self.binding.space == space_id(space)?
                && hex::encode(self.binding.destination) == destination
                && (1..=MAX_MEDIA).contains(&self.binding.len)
                && (1..=MAX_MANIFEST).contains(&self.manifest_len)
                && valid_etag(&self.binding.etag)
                && valid_etag(&self.manifest_etag),
            "Reçu média invalide"
        );
        Ok(())
    }

    fn decode(&self, bytes: &[u8], key: &age::pq::Identity) -> Result<Manifest> {
        ensure!(
            bytes.len() as u64 == self.manifest_len
                && self.manifest_len <= MAX_MANIFEST
                && <[u8; 32]>::from(Sha256::digest(bytes)) == self.digest,
            "Manifeste média substitué"
        );
        let plain = age::decrypt(key, bytes)?;
        let mut input = plain.as_slice();
        let (domain, binding, manifest): (String, Binding, Manifest) =
            ciborium::from_reader(&mut input)?;
        ensure!(
            input.is_empty()
                && domain == DOMAIN
                && binding == self.binding
                && manifest.length() == binding.len,
            "Contexte média invalide"
        );
        Ok(manifest)
    }
}

fn seal(binding: &Binding, manifest: &Manifest, recipient: &age::pq::Recipient) -> Result<Vec<u8>> {
    let mut plain = Vec::new();
    ciborium::into_writer(&(DOMAIN, binding, manifest), &mut plain)?;
    let bytes = age::encrypt(recipient, &plain)?;
    ensure!(
        bytes.len() as u64 <= MAX_MANIFEST,
        "Manifeste média trop grand"
    );
    Ok(bytes)
}

pub fn backup_media(
    config: Config,
    space: &str,
    file: &mut File,
    recipient: &age::pq::Recipient,
) -> Result<MediaReceipt> {
    let mut binding = Binding {
        space: space_id(space)?,
        destination: destination(&config),
        nonce: [0; 16],
        len: file.metadata()?.len(),
        etag: String::new(),
    };
    ensure!(
        (1..=MAX_MEDIA).contains(&binding.len),
        "Taille média invalide"
    );
    getrandom::fill(&mut binding.nonce).map_err(|_| anyhow!("Aléa indisponible"))?;
    file.rewind()?;
    let manifest = Manifest::scan(&mut Read::by_ref(file).take(binding.len + 1))?;
    ensure!(manifest.length() == binding.len, "Média modifié");
    let payload = Object::upload_at(
        Object::connect(config)?,
        binding.payload(),
        file,
        Some(binding.len),
    )?;
    binding.etag = payload.etag;
    let bytes = seal(&binding, &manifest, recipient)?;
    let mut encrypted = tempfile::tempfile()?;
    encrypted.write_all(&bytes)?;
    let object = Object::upload_at(
        (payload.agent, payload.bucket, payload.credentials),
        binding.manifest(),
        &mut encrypted,
        Some(bytes.len() as u64),
    )?;
    Ok(MediaReceipt {
        version: 1,
        binding,
        manifest_etag: object.etag,
        manifest_len: object.len,
        digest: Sha256::digest(&bytes).into(),
    })
}

pub fn reopen_media(
    config: Config,
    space: &str,
    receipt: &MediaReceipt,
    key: &age::pq::Identity,
) -> Result<impl Read + Seek + Send + use<>> {
    receipt.validate(space, &hex::encode(destination(&config)))?;
    let (agent, bucket, credentials) = Object::connect(config)?;
    let binding = &receipt.binding;
    let object = Object {
        agent,
        bucket,
        credentials,
        key: binding.manifest(),
        etag: receipt.manifest_etag.clone(),
        len: receipt.manifest_len,
    };
    let mut bytes = vec![0; receipt.manifest_len as usize];
    object.get(0, &mut bytes)?;
    let manifest = receipt.decode(&bytes, key)?;
    let object = Object {
        key: binding.payload(),
        etag: binding.etag.clone(),
        len: binding.len,
        ..object
    };
    Ok(Verified::new(OwnedRemote { object, pos: 0 }, manifest))
}

#[cfg(test)]
impl MediaReceipt {
    pub(crate) fn fixture() -> MediaReceipt {
        MediaReceipt {
            version: 1,
            binding: Binding {
                space: [0xab; 32],
                destination: [1; 32],
                nonce: [0x23; 16],
                len: 3,
                etag: "\"opaque-2\"".into(),
            },
            manifest_len: 1,
            manifest_etag: "\"pages\"".into(),
            digest: [0; 32],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_namespace_and_bounds() -> Result<()> {
        let mut r = MediaReceipt::fixture();
        let space = "ab".repeat(32);
        let dest = "01".repeat(32);
        r.validate(&space, &dest)?;
        let root = format!("guuu-tests/{space}/media/{}", "23".repeat(16));
        assert_eq!(r.binding.payload(), format!("{root}/payload.age"));
        assert_eq!(r.binding.manifest(), format!("{root}/manifest.age"));
        for bad in ["../".to_owned(), space.to_uppercase(), "00".repeat(32)] {
            assert!(r.validate(&bad, &dest).is_err());
        }
        assert!(r.validate(&space, &space).is_err());
        r.binding.len = MAX_MEDIA + 1;
        assert!(r.validate(&space, &dest).is_err());
        r.binding.len = MAX_MEDIA;
        r.manifest_len = MAX_MANIFEST + 1;
        assert!(r.validate(&space, &dest).is_err());
        r.manifest_len = 1;
        r.manifest_etag = "*".into();
        assert!(r.validate(&space, &dest).is_err());
        Ok(())
    }

    #[test]
    fn manifest_bound_to_ciphertext_and_media() -> Result<()> {
        let mut r = MediaReceipt::fixture();
        let key = age::pq::Identity::generate();
        let manifest = Manifest::scan(&mut &b"abc"[..])?;
        let mut bytes = seal(&r.binding, &manifest, &key.to_public())?;
        r.manifest_len = bytes.len() as u64;
        r.digest = Sha256::digest(&bytes).into();
        assert!(r.decode(&bytes, &key)?.matches_pages(0, b"abc"));
        assert!(r.decode(&bytes, &age::pq::Identity::generate()).is_err());
        bytes[0] ^= 1;
        assert!(r.decode(&bytes, &key).is_err());
        bytes[0] ^= 1;
        r.binding.nonce[0] ^= 1;
        assert!(r.decode(&bytes, &key).is_err());
        Ok(())
    }
}
