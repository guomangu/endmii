//! Dépôts autonomes de petite taille. Le propriétaire vérifie séparément le rôle.
use crate::{
    identity::Device,
    invitation::fingerprint,
    publication::{Snapshot, sign, verify},
};
use age::pq::Recipient;
use anyhow::{Result, ensure};
use ed25519_dalek::VerifyingKey;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read, Write};

const DOMAIN: &[u8] = b"guuu/proposal/v1";
const MAX_DATA: usize = 64 * 1024;
const MAX_SIGNED: usize = MAX_DATA + 4096;
const MAX_CIPHER: usize = MAX_SIGNED + 8192;
type Hash = [u8; 32];

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    version: u8,
    space: String,
    epoch: u64,
    base: Hash,
    author: String,
    destination: Hash,
    id: Hash,
    name: String,
    digest: Hash,
    #[serde(with = "serde_bytes")]
    data: Vec<u8>,
}

pub(crate) struct Deposit {
    pub id: Hash,
    pub name: String,
    pub data: Vec<u8>,
}

fn validate(space: &str, name: &str, size: usize) -> Result<()> {
    ensure!(
        (1..=128).contains(&space.len())
            && space.trim() == space
            && !space.chars().any(char::is_control),
        "Espace invalide"
    );
    ensure!(
        (1..=255).contains(&name.len())
            && name.trim() == name
            && !name.ends_with('.')
            && !name.contains(['/', '\\', ':'])
            && !name.chars().any(char::is_control),
        "Nom de dépôt invalide"
    );
    ensure!(size <= MAX_DATA, "Dépôt trop volumineux");
    Ok(())
}

fn destination(owner: &Recipient) -> Hash {
    Sha256::digest(owner.to_string().as_bytes()).into()
}

pub fn submit(
    space: &str,
    base: &Snapshot,
    author: &Device,
    owner: &Recipient,
    name: &str,
    data: &[u8],
) -> Result<Vec<u8>> {
    validate(space, name, data.len())?;
    let mut id = [0; 32];
    getrandom::fill(&mut id).map_err(|_| anyhow::anyhow!("Aléa indisponible"))?;
    let proposal = Proposal {
        version: 1,
        space: space.into(),
        epoch: base.epoch,
        base: base.hash,
        author: fingerprint(&author.recipient(), &author.signing().verifying_key()),
        destination: destination(owner),
        id,
        name: name.into(),
        digest: Sha256::digest(data).into(),
        data: data.to_vec(),
    };
    let signed = sign(DOMAIN, &proposal, author)?;
    ensure!(signed.len() <= MAX_SIGNED, "Proposition trop longue");
    let enc = age::Encryptor::with_recipients(std::iter::once(owner as &dyn age::Recipient))?;
    let mut writer = enc.wrap_output(Vec::new())?;
    writer.write_all(&signed)?;
    let bytes = writer.finish()?;
    ensure!(bytes.len() <= MAX_CIPHER, "Enveloppe trop longue");
    Ok(bytes)
}

pub(crate) fn open(
    space: &str,
    base: &Snapshot,
    owner: &Device,
    author: &Recipient,
    key: &VerifyingKey,
    bytes: &[u8],
) -> Result<Deposit> {
    base.check(space, &owner.signing().verifying_key())?;
    ensure!(bytes.len() <= MAX_CIPHER, "Enveloppe trop longue");
    let mut signed = Vec::new();
    crate::open_age(Cursor::new(bytes), owner.encryption())?
        .take(MAX_SIGNED as u64 + 1)
        .read_to_end(&mut signed)?;
    ensure!(signed.len() <= MAX_SIGNED, "Proposition trop longue");
    let p: Proposal = verify(DOMAIN, &signed, key)?;
    ensure!(
        p.version == 1
            && p.space == space
            && p.epoch == base.epoch
            && p.base == base.hash
            && p.author == fingerprint(author, key)
            && p.destination == destination(&owner.recipient()),
        "Proposition hors contexte"
    );
    validate(space, &p.name, p.data.len())?;
    ensure!(
        p.digest == Hash::from(Sha256::digest(&p.data)),
        "Empreinte invalide"
    );
    Ok(Deposit {
        id: p.id,
        name: p.name,
        data: p.data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_flat_deposit() {
        for name in ["", ".", "..", "a/b", "a\\b", "x:y", "a\0b", "a\nb", " x"] {
            assert!(validate("cinema", name, 1).is_err());
        }
        assert!(validate("cinema", "été.bin", MAX_DATA).is_ok());
        assert!(validate("cinema", "été.bin", MAX_DATA + 1).is_err());
    }
}
