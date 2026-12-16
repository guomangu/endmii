//! Espace de test isolé. Le protocole vérifie les signatures avant tout usage métier.
use super::{Config, Object, TTL, valid_etag};
use anyhow::{Context, Result, anyhow, bail, ensure};
use rusty_s3::{Bucket, Credentials, S3Action};
use sha2::{Digest, Sha256};
use std::io::Read;

type Hash = [u8; 32];
type Response = ureq::http::Response<ureq::Body>;

#[derive(Clone, Copy)]
enum Kind {
    History,
    Catalog,
    Deposit,
}

impl Kind {
    fn limit(self) -> usize {
        match self {
            Self::History => 4096,
            Self::Catalog => 2 * 1024 * 1024,
            Self::Deposit => 76 * 1024,
        }
    }
    fn name(self, hash: Hash) -> String {
        let hex = hex::encode(hash);
        match self {
            Self::History => format!("history/{hex}"),
            Self::Catalog => format!("catalogs/{hex}.age"),
            Self::Deposit => format!("inbox/{hex}.age"),
        }
    }
    fn digest(self, bytes: &[u8]) -> Result<Hash> {
        ensure!(
            (1..=self.limit()).contains(&bytes.len()),
            "Objet hors limites"
        );
        Ok(Sha256::digest(bytes).into())
    }
}

fn namespace(space: &str) -> Result<String> {
    ensure!(
        space.len() == 64
            && space.bytes().any(|b| b != b'0')
            && space
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
        "Identifiant d’espace invalide"
    );
    Ok(format!("guuu-tests/{space}/"))
}

fn unique<'a>(response: &'a Response, key: &str) -> Result<&'a str> {
    let mut values = response.headers().get_all(key).iter();
    let value = values
        .next()
        .and_then(|v| v.to_str().ok())
        .context("En-tête S3 manquant")?;
    ensure!(values.next().is_none(), "En-tête S3 ambigu");
    Ok(value)
}

struct Item {
    data: Vec<u8>,
    etag: String,
}

pub(crate) struct S3Store {
    agent: ureq::Agent,
    bucket: Bucket,
    credentials: Credentials,
    prefix: String,
}

impl S3Store {
    pub(crate) fn new(config: Config, space: &str) -> Result<Self> {
        let prefix = namespace(space)?;
        let (agent, bucket, credentials) = Object::connect(config)?;
        Ok(Self {
            agent,
            bucket,
            credentials,
            prefix,
        })
    }

    fn get(&self, name: &str, limit: usize) -> Result<Option<Item>> {
        let key = format!("{}{name}", self.prefix);
        let action = self.bucket.get_object(Some(&self.credentials), &key);
        let mut response = self
            .agent
            .get(action.sign(TTL).as_str())
            .call()
            .map_err(|_| anyhow!("Lecture S3 impossible"))?;
        if response.status() == 404 {
            return Ok(None);
        }
        ensure!(
            response.status() == 200,
            "Lecture S3 HTTP {}",
            response.status().as_u16()
        );
        for key in ["transfer-encoding", "content-encoding", "content-range"] {
            ensure!(
                !response.headers().contains_key(key),
                "Encodage S3 inattendu"
            );
        }
        let etag = unique(&response, "etag")?.to_owned();
        ensure!(valid_etag(&etag), "ETag S3 invalide");
        let length = unique(&response, "content-length")?;
        let n = length
            .parse::<usize>()
            .map_err(|_| anyhow!("Taille S3 invalide"))?;
        ensure!(
            (1..=limit).contains(&n) && length == n.to_string(),
            "Taille S3 hors limites"
        );
        let mut data = Vec::with_capacity(n + 1);
        response
            .body_mut()
            .as_reader()
            .take(n as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| anyhow!("Corps S3 illisible"))?;
        ensure!(data.len() == n, "Corps S3 incomplet");
        Ok(Some(Item { data, etag }))
    }

    // Sur conflit ou réponse perdue, seule une relecture des octets exacts
    // peut confirmer la publication. Ne jamais réémettre sans précondition.
    fn put(&self, name: &str, data: &[u8], etag: Option<&str>) -> Result<()> {
        let key = format!("{}{name}", self.prefix);
        let (header, value) = match etag {
            Some(tag) => ("if-match", tag),
            None => ("if-none-match", "*"),
        };
        let mut action = self.bucket.put_object(Some(&self.credentials), &key);
        action.headers_mut().insert(header, value);
        let response = self
            .agent
            .put(action.sign(TTL).as_str())
            .header(header, value)
            .send(data);
        if let Ok(reply) = response {
            match reply.status().as_u16() {
                200 | 409 | 412 | 500..=599 => (),
                status => bail!("Écriture S3 HTTP {status}"),
            }
        }
        let observed = self
            .get(
                name,
                if name == "head" {
                    Kind::History.limit()
                } else {
                    data.len()
                },
            )?
            .context("Publication S3 non confirmée")?;
        ensure!(observed.data == data, "conflit de publication");
        Ok(())
    }

    fn immutable(&self, kind: Kind, hash: Hash) -> Result<Vec<u8>> {
        let item = self
            .get(&kind.name(hash), kind.limit())?
            .context("Objet S3 absent")?;
        ensure!(kind.digest(&item.data)? == hash, "Objet S3 corrompu");
        Ok(item.data)
    }

    fn current(&self, space: &str) -> Result<Option<(Hash, String)>> {
        ensure!(namespace(space)? == self.prefix, "Espace inattendu");
        self.get("head", Kind::History.limit())?
            .map(|item| Ok((Kind::History.digest(&item.data)?, item.etag)))
            .transpose()
    }

    pub(crate) fn tip(&self, space: &str) -> Result<Option<Hash>> {
        Ok(self.current(space)?.map(|(hash, _)| hash))
    }
    pub(crate) fn history(&self, hash: Hash) -> Result<Vec<u8>> {
        self.immutable(Kind::History, hash)
    }
    pub(crate) fn catalog(&self, hash: Hash) -> Result<Vec<u8>> {
        self.immutable(Kind::Catalog, hash)
    }
    pub(crate) fn deposit(&self, hash: Hash) -> Result<Vec<u8>> {
        self.immutable(Kind::Deposit, hash)
    }
    pub(crate) fn put_deposit(&self, bytes: &[u8]) -> Result<Hash> {
        let hash = Kind::Deposit.digest(bytes)?;
        self.put(&Kind::Deposit.name(hash), bytes, None)?;
        Ok(hash)
    }

    pub(crate) fn commit(
        &mut self,
        space: &str,
        expected: Option<Hash>,
        head: &[u8],
        catalog: &[u8],
    ) -> Result<Hash> {
        let hash = Kind::History.digest(head)?;
        let digest = Kind::Catalog.digest(catalog)?;
        let current = self.current(space)?;
        let tip = current.as_ref().map(|(id, _)| *id);
        if tip == Some(hash) {
            ensure!(
                self.history(hash)? == head && self.catalog(digest)? == catalog,
                "Rejeu incohérent"
            );
            return Ok(hash);
        }
        ensure!(tip == expected, "conflit de publication");
        self.put(&Kind::Catalog.name(digest), catalog, None)?;
        self.put(&Kind::History.name(hash), head, None)?;
        self.put("head", head, current.as_ref().map(|(_, tag)| tag.as_str()))?;
        Ok(hash)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_namespace_and_object_names() -> Result<()> {
        let id = "ab".repeat(32);
        assert_eq!(namespace(&id)?, format!("guuu-tests/{id}/"));
        for bad in [
            "0".repeat(64),
            id.to_uppercase(),
            format!("../{id}"),
            "a".repeat(63),
            format!("/{}", &id[1..]),
        ] {
            assert!(namespace(&bad).is_err());
        }
        let hash = [0xab; 32];
        assert_eq!(Kind::History.name(hash), format!("history/{id}"));
        assert_eq!(Kind::Deposit.name(hash), format!("inbox/{id}.age"));
        assert_eq!(Kind::Catalog.name(hash), format!("catalogs/{id}.age"));
        Ok(())
    }

    #[test]
    fn objects_have_typed_bounds() {
        for kind in [Kind::History, Kind::Catalog, Kind::Deposit] {
            assert!(kind.digest(&[]).is_err());
            assert!(kind.digest(&vec![0; kind.limit() + 1]).is_err());
            assert!(kind.digest(&vec![0; kind.limit()]).is_ok());
        }
    }
}
