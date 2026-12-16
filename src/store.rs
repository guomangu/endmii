//! Stockage local opaque. Le protocole appelant valide signatures et continuité.
use anyhow::{Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use std::path::Path;

const HEAD_MAX: usize = 4096;
const CATALOG_MAX: usize = 2 * 1024 * 1024;
type Hash = [u8; 32];

pub struct Store(Connection);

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
        Ok(Self(db))
    }

    pub fn tip(&self, space: &str) -> Result<Option<Hash>> {
        tip(&self.0, space)
    }
    pub fn history(&self, hash: Hash) -> Result<Vec<u8>> {
        read_object(&self.0, hash, "head", HEAD_MAX)
    }
    pub fn catalog(&self, hash: Hash) -> Result<Vec<u8>> {
        read_object(&self.0, hash, "catalog", CATALOG_MAX)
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
        let hash: Hash = Sha256::digest(head).into();
        let digest: Hash = Sha256::digest(catalog).into();
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Une réponse perdue peut être rejouée même après une publication plus récente.
        let prior: Option<bool> = tx
            .query_row(
                "SELECT space=?2 AND previous IS ?3 AND catalog=?4
                 FROM publications WHERE hash=?1",
                params![hash, space, expected, digest],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(matches) = prior {
            ensure!(matches, "rejeu incohérent");
        } else {
            ensure!(tip(&tx, space)? == expected, "conflit de publication");
            tx.execute(
                "INSERT INTO publications(hash,space,previous,catalog) VALUES(?1,?2,?3,?4)",
                params![hash, space, expected, digest],
            )?;
        }
        for (key, kind, data, max) in [
            (hash, "head", head, HEAD_MAX),
            (digest, "catalog", catalog, CATALOG_MAX),
        ] {
            if prior.is_none() {
                tx.execute(
                    "INSERT INTO objects(hash,kind,data) VALUES(?1,?2,?3)
                     ON CONFLICT(hash,kind) DO NOTHING",
                    params![key, kind, data],
                )?;
            }
            ensure!(
                read_object(&tx, key, kind, max)? == data,
                "objet incohérent"
            );
        }
        if prior.is_none() {
            tx.execute(
                "INSERT INTO tips(space,hash) VALUES(?1,?2)
                 ON CONFLICT(space) DO UPDATE SET hash=excluded.hash",
                params![space, hash],
            )?;
        }
        tx.commit()?;
        Ok(hash)
    }
}
