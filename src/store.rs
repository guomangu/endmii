//! Stockage opaque SQLite ou S3. Le protocole appelant valide signatures et continuité.
use anyhow::{Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use std::path::Path;

const HEAD_MAX: usize = 4096;
const CATALOG_MAX: usize = 2 * 1024 * 1024;
type Hash = [u8; 32];

const AGE_PREFIX: &[u8] = b"age-encryption.org/v1\n";
const DEPOSIT_MAX: usize = 76 * 1024;
enum Backend {
    Local(Connection),
    Remote(Box<crate::s3::S3Store>),
}
pub struct Store(Backend);

/// Identifiant opaque d'un nouvel espace S3, sans lien avec le nom affiché.
pub fn random_space() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("Aléa système indisponible"))?;
    Ok(hex::encode(bytes))
}

fn tip(db: &Connection, space: &str) -> Result<Option<Hash>> {
    Ok(db
        .query_row("SELECT hash FROM tips WHERE space=?1", [space], |row| {
            row.get(0)
        })
        .optional()?)
}

fn read_object(db: &Connection, hash: Hash, kind: &str, max: usize) -> Result<Vec<u8>> {
    let bytes: Vec<u8> = db.query_row(
        "SELECT data FROM objects
         WHERE hash = ?1 AND kind = ?2
           AND typeof(data)='blob' AND length(data) BETWEEN 1 AND ?3",
        params![hash, kind, max as i64],
        |row| row.get(0),
    )?;
    ensure!(Hash::from(Sha256::digest(&bytes)) == hash, "objet corrompu");
    Ok(bytes)
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS objects(
                hash BLOB NOT NULL, kind TEXT NOT NULL, data BLOB NOT NULL,
                PRIMARY KEY(hash,kind));
            CREATE TABLE IF NOT EXISTS publications(
                hash BLOB PRIMARY KEY NOT NULL, space TEXT NOT NULL,
                previous BLOB, catalog BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS tips(space TEXT PRIMARY KEY NOT NULL, hash BLOB NOT NULL);
        ",
        )?;
        Ok(Self(Backend::Local(db)))
    }

    pub fn s3(config: crate::settings::Config, space: &str) -> Result<Self> {
        Ok(Self(Backend::Remote(Box::new(crate::s3::S3Store::new(
            config, space,
        )?))))
    }

    pub fn tip(&self, space: &str) -> Result<Option<Hash>> {
        match &self.0 {
            Backend::Local(db) => tip(db, space),
            Backend::Remote(remote) => remote.tip(space),
        }
    }

    pub fn history(&self, hash: Hash) -> Result<Vec<u8>> {
        match &self.0 {
            Backend::Local(db) => read_object(db, hash, "head", HEAD_MAX),
            Backend::Remote(remote) => remote.history(hash),
        }
    }

    pub fn catalog(&self, hash: Hash) -> Result<Vec<u8>> {
        match &self.0 {
            Backend::Local(db) => read_object(db, hash, "catalog", CATALOG_MAX),
            Backend::Remote(remote) => remote.catalog(hash),
        }
    }

    pub fn put_deposit(&self, bytes: &[u8]) -> Result<Hash> {
        ensure!(
            bytes.starts_with(AGE_PREFIX) && bytes.len() > AGE_PREFIX.len(),
            "Dépôt age binaire requis"
        );
        ensure!(
            (1..=DEPOSIT_MAX).contains(&bytes.len()),
            "Dépôt hors limites"
        );
        match &self.0 {
            Backend::Local(db) => {
                let hash = Hash::from(Sha256::digest(bytes));
                db.execute(
                    "INSERT INTO objects(hash,kind,data) VALUES(?1,'deposit',?2)
                     ON CONFLICT(hash,kind) DO NOTHING",
                    params![hash, bytes],
                )?;
                ensure!(self.deposit(hash)? == bytes, "Dépôt incohérent");
                Ok(hash)
            }
            Backend::Remote(remote) => remote.put_deposit(bytes),
        }
    }

    pub fn deposit(&self, hash: Hash) -> Result<Vec<u8>> {
        match &self.0 {
            Backend::Local(db) => read_object(db, hash, "deposit", DEPOSIT_MAX),
            Backend::Remote(remote) => remote.deposit(hash),
        }
    }

    pub(crate) fn commit(
        &mut self,
        space: &str,
        expected: Option<Hash>,
        head: &[u8],
        catalog: &[u8],
    ) -> Result<Hash> {
        ensure!(
            !space.is_empty()
                && (1..=HEAD_MAX).contains(&head.len())
                && (1..=CATALOG_MAX).contains(&catalog.len()),
            "publication hors limites"
        );
        let db = match &mut self.0 {
            Backend::Remote(remote) => return remote.commit(space, expected, head, catalog),
            Backend::Local(db) => db,
        };
        let hash: Hash = Sha256::digest(head).into();
        let digest: Hash = Sha256::digest(catalog).into();
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Un rejeu n'est confirmé que par la chaîne signée dans Pending.
        ensure!(tip(&tx, space)? == expected, "conflit de publication");
        tx.execute(
            "INSERT INTO publications(hash,space,previous,catalog) VALUES(?1,?2,?3,?4)",
            params![hash, space, expected, digest],
        )?;
        for (key, kind, data, max) in [
            (hash, "head", head, HEAD_MAX),
            (digest, "catalog", catalog, CATALOG_MAX),
        ] {
            tx.execute(
                "INSERT INTO objects(hash,kind,data) VALUES(?1,?2,?3)
                     ON CONFLICT(hash,kind) DO NOTHING",
                params![key, kind, data],
            )?;
            ensure!(
                read_object(&tx, key, kind, max)? == data,
                "objet incohérent"
            );
        }

        tx.execute(
            "INSERT INTO tips(space,hash) VALUES(?1,?2)
                 ON CONFLICT(space) DO UPDATE SET hash=excluded.hash",
            params![space, hash],
        )?;
        tx.commit()?;
        Ok(hash)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_immutable_deposit() -> Result<()> {
        let store = Store::open(Path::new(":memory:"))?;
        let mut data = vec![42; DEPOSIT_MAX];
        assert!(store.put_deposit(&data).is_err());
        data[..AGE_PREFIX.len()].copy_from_slice(AGE_PREFIX);
        let id = store.put_deposit(&data)?;
        assert_eq!(store.put_deposit(&data)?, id);
        assert!(store.deposit(id)? == data);
        assert!(store.history(id).is_err());
        assert!(store.catalog(id).is_err());
        assert!(store.put_deposit(&[]).is_err());
        let mut oversized = data.clone();
        oversized.push(1);
        assert!(store.put_deposit(&oversized).is_err());
        let Backend::Local(db) = &store.0 else {
            unreachable!()
        };
        db.execute("UPDATE objects SET data = X'00'", [])?;
        assert!(store.deposit(id).is_err());
        assert!(store.put_deposit(&data).is_err());
        Ok(())
    }

    #[test]
    fn random_space_is_distinct_lowercase_hex() -> Result<()> {
        let first = random_space()?;
        assert_eq!(first.len(), 64);
        assert!(
            first
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        );
        assert_ne!(first, random_space()?);
        Ok(())
    }
}
