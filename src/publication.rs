//! Historique authentifié. La première synchronisation exige une clé épinglée.
use crate::{identity::Device, store::Store};
use age::pq::Recipient;
use anyhow::{Context, Result, ensure};
use coset::{CborSerializable, CoseSign1, CoseSign1Builder, Header, HeaderBuilder, iana};
use ed25519_dalek::{Signature, Signer, VerifyingKey};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};

type Hash = [u8; 32];
const BODY: usize = 1 << 20;
const LIMIT: usize = 2 << 20;
const HEAD: &[u8] = b"guuu/head/v1";
const CATALOG: &[u8] = b"guuu/catalog/v1";

fn hash(data: impl AsRef<[u8]>) -> Hash {
    Sha256::digest(data).into()
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Revision {
    version: u8,
    space: String,
    sequence: u64,
    epoch: u64,
    signer: Hash,
    previous: Option<Hash>,
    id: Hash,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Head {
    revision: Revision,
    catalog: Hash,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    revision: Revision,
    readers: Vec<Hash>,
    #[serde(with = "serde_bytes")]
    body: Vec<u8>,
}

pub struct State {
    pub hash: Hash,
    pub sequence: u64,
    pub epoch: u64,
    pub body: Vec<u8>,
}
pub struct Snapshot {
    state: State,
    space: String,
    signer: Hash,
}
impl std::ops::Deref for Snapshot {
    type Target = State;
    fn deref(&self) -> &State {
        &self.state
    }
}
impl Snapshot {
    pub(crate) fn check(&self, space: &str, key: &VerifyingKey) -> Result<()> {
        ensure!(
            self.space == space && self.signer == hash(key.as_bytes()),
            "Ancre hors contexte"
        );
        Ok(())
    }
}

fn header() -> Header {
    HeaderBuilder::new()
        .algorithm(iana::Algorithm::Ed25519)
        .build()
}
fn encode(value: &impl Serialize) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    ciborium::into_writer(value, &mut buf)?;
    Ok(buf)
}
pub(crate) fn sign(domain: &[u8], value: &impl Serialize, owner: &Device) -> Result<Vec<u8>> {
    Ok(CoseSign1Builder::new()
        .protected(header())
        .payload(encode(value)?)
        .create_signature(domain, |msg| owner.signing().sign(msg).to_bytes().to_vec())
        .build()
        .to_vec()?)
}
pub(crate) fn verify<T: DeserializeOwned + Serialize>(
    domain: &[u8],
    bytes: &[u8],
    key: &VerifyingKey,
) -> Result<T> {
    let signed = CoseSign1::from_slice(bytes)?;
    ensure!(
        signed.protected.header == header() && signed.unprotected == Header::default(),
        "En-tête COSE invalide"
    );
    signed.verify_signature(domain, |sig, msg| {
        key.verify_strict(msg, &Signature::from_slice(sig)?)
    })?;
    let payload = signed.payload.context("Message absent")?;
    let value: T = ciborium::from_reader(payload.as_slice())?;
    ensure!(encode(&value)? == payload, "CBOR inattendu");
    Ok(value)
}

pub struct Pending {
    owner: VerifyingKey,
    sequence: u64,
    space: String,
    previous: Option<Hash>,
    head: Vec<u8>,
    catalog: Vec<u8>,
}
impl Pending {
    pub fn commit(&self, store: &mut Store) -> Result<Hash> {
        match store.commit(&self.space, self.previous, &self.head, &self.catalog) {
            Ok(id) => Ok(id),
            Err(error) => {
                // Aucune nouvelle écriture si le résultat de la publication est inconnu.
                self.confirm(store).map_err(|_| error)
            }
        }
    }

    fn confirm(&self, store: &Store) -> Result<Hash> {
        let id = hash(&self.head);
        let tip = store.tip(&self.space)?.context("Espace absent")?;
        let head = load(store, tip, &self.space, &self.owner)?;
        let (ancestor, _) = walk(store, &self.space, &self.owner, tip, &head, self.sequence)?;
        ensure!(
            ancestor == id
                && store.history(id)? == self.head
                && store.catalog(hash(&self.catalog))? == self.catalog,
            "Publication non confirmée"
        );
        Ok(id)
    }
}

pub fn prepare(
    space: &str,
    previous: Option<&Snapshot>,
    epoch: u64,
    body: &[u8],
    owner: &Device,
    readers: &[Recipient],
) -> Result<Pending> {
    ensure!(
        (1..=128).contains(&space.len())
            && !space.chars().any(char::is_control)
            && space.trim() == space,
        "Espace invalide"
    );
    ensure!(
        body.len() <= BODY && readers.len() <= 64,
        "Catalogue trop grand"
    );
    let key = owner.signing().verifying_key();
    let sequence = if let Some(prev) = previous {
        prev.check(space, &key)?;
        ensure!(epoch >= prev.epoch, "Époque en recul");
        prev.sequence.checked_add(1).context("Séquence épuisée")?
    } else {
        1
    };
    let previous = previous.map(|s| s.hash);
    let mut id = [0; 32];
    getrandom::fill(&mut id).map_err(|_| anyhow::anyhow!("Aléa indisponible"))?;
    let revision = Revision {
        version: 1,
        space: space.into(),
        sequence,
        epoch,
        signer: hash(key.as_bytes()),
        previous,
        id,
    };
    let own = owner.recipient();
    let recipients = std::iter::once(&own).chain(readers);
    let mut ids: Vec<_> = recipients.clone().map(|r| hash(r.to_string())).collect();
    ids.sort_unstable();
    ensure!(
        ids.windows(2).all(|p| p[0] != p[1]),
        "Destinataire dupliqué"
    );
    let value = Catalog {
        revision,
        readers: ids,
        body: body.to_vec(),
    };
    let enc = age::Encryptor::with_recipients(recipients.map(|r| r as &dyn age::Recipient))?;
    let mut writer = enc.wrap_output(Vec::new())?;
    writer.write_all(&sign(CATALOG, &value, owner)?)?;
    let catalog = writer.finish()?;
    let head = sign(
        HEAD,
        &Head {
            revision: value.revision,
            catalog: hash(&catalog),
        },
        owner,
    )?;
    ensure!(
        head.len() <= 4096 && catalog.len() <= LIMIT,
        "Publication trop grande"
    );
    Ok(Pending {
        owner: key,
        sequence,
        space: space.into(),
        previous,
        head,
        catalog,
    })
}

fn load(store: &Store, id: Hash, space: &str, key: &VerifyingKey) -> Result<Head> {
    let bytes = store.history(id)?;
    ensure!(
        bytes.len() <= 4096 && hash(&bytes) == id,
        "Historique altéré"
    );
    let head: Head = verify(HEAD, &bytes, key)?;
    let r = &head.revision;
    ensure!(
        r.version == 1
            && r.space == space
            && r.signer == hash(key.as_bytes())
            && r.sequence > 0
            && (r.sequence == 1) == r.previous.is_none(),
        "Head invalide"
    );
    Ok(head)
}

fn walk(
    store: &Store,
    space: &str,
    owner: &VerifyingKey,
    tip: Hash,
    head: &Head,
    stop: u64,
) -> Result<(Hash, u64)> {
    let mut id = tip;
    let mut seq = head.revision.sequence;
    let mut epoch = head.revision.epoch;
    let mut previous = head.revision.previous;
    ensure!(
        seq >= stop && seq - stop < 4096,
        "Recul ou historique trop long"
    );
    while seq > stop {
        id = previous.context("Chaîne incomplète")?;
        let r = load(store, id, space, owner)?.revision;
        ensure!(
            r.sequence == seq - 1 && r.epoch <= epoch,
            "Rupture historique"
        );
        seq = r.sequence;
        epoch = r.epoch;
        previous = r.previous;
    }
    Ok((id, epoch))
}

pub fn sync(
    store: &Store,
    space: &str,
    owner: &VerifyingKey,
    reader: &Device,
    trusted: Option<&Snapshot>,
) -> Result<Snapshot> {
    if let Some(anchor) = trusted {
        anchor.check(space, owner)?;
    }
    sync_at(
        store,
        space,
        owner,
        reader,
        trusted.map(|a| (a.hash, a.sequence, a.epoch)),
    )
}

pub(crate) fn sync_at(
    store: &Store,
    space: &str,
    owner: &VerifyingKey,
    reader: &Device,
    trusted: Option<(Hash, u64, u64)>,
) -> Result<Snapshot> {
    let tip = store.tip(space)?.context("Espace absent")?;
    let head = load(store, tip, space, owner)?;
    let (id, epoch) = walk(
        store,
        space,
        owner,
        tip,
        &head,
        trusted.map_or(1, |(_, n, _)| n),
    )?;
    if let Some((hash, _, expected_epoch)) = trusted {
        ensure!(
            id == hash && epoch == expected_epoch,
            "Divergence historique"
        );
    }
    let bytes = store.catalog(head.catalog)?;
    ensure!(
        bytes.len() <= LIMIT && hash(&bytes) == head.catalog,
        "Catalogue substitué"
    );
    let mut clear = Vec::new();
    crate::open_age(std::io::Cursor::new(bytes), reader.encryption())?
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut clear)?;
    ensure!(clear.len() <= LIMIT, "Catalogue trop grand");
    let cat: Catalog = verify(CATALOG, &clear, owner)?;
    ensure!(
        cat.revision == head.revision
            && cat.body.len() <= BODY
            && cat.readers.len() <= 65
            && cat.readers.windows(2).all(|p| p[0] < p[1])
            && cat.readers.contains(&hash(reader.recipient().to_string())),
        "Catalogue hors contexte"
    );
    let r = head.revision;
    Ok(Snapshot {
        space: r.space,
        signer: r.signer,
        state: State {
            hash: tip,
            sequence: r.sequence,
            epoch: r.epoch,
            body: cat.body,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn orphan_or_missing_catalog_cannot_acknowledge() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("test.db");
        let mut store = Store::open(&path)?;
        let device = Device::generate()?;
        let first = prepare("demo", None, 1, b"one", &device, &[])?;
        let id = first.commit(&mut store)?;
        let snapshot = sync(
            &store,
            "demo",
            &device.signing().verifying_key(),
            &device,
            None,
        )?;
        let next = prepare("demo", Some(&snapshot), 1, b"two", &device, &[])?;
        next.commit(&mut store)?;
        assert_eq!(first.commit(&mut store)?, id);
        let db = rusqlite::Connection::open(path)?;
        db.execute(
            "DELETE FROM objects WHERE kind='catalog' AND hash=?1",
            [hash(&first.catalog)],
        )?;
        assert!(first.commit(&mut store).is_err());
        db.execute("UPDATE tips SET hash=?1", [id])?;
        assert!(next.commit(&mut store).is_err());
        assert_eq!(store.tip("demo")?, Some(id));
        Ok(())
    }
}
