//! Transport HTTPS et reçus de sauvegarde sans identifiants.
use crate::{
    pages::{Manifest, Verified},
    ranged::Remote,
    settings::Config,
};
use anyhow::{Result, anyhow, ensure};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::SeekFrom;
use std::{
    fs::File,
    io::{self, Read, Seek},
    time::Duration,
};

#[path = "multipart.rs"]
mod multipart;
#[cfg(test)]
#[path = "multipart_tests.rs"]
mod multipart_tests;

#[path = "media_store.rs"]
mod media_store;
pub use media_store::{MediaReceipt, backup_media, reopen_media};

const TTL: Duration = Duration::from_secs(60);

/// Vérification de la connexion uniquement. Ne crée aucun objet.
pub fn check_bucket(config: &Config) -> Result<()> {
    let (agent, bucket, credentials) = Object::connect(Config {
        bucket: config.bucket.clone(),
        endpoint: config.endpoint.clone(),
        region: config.region.clone(),
        access_key: config.access_key.clone(),
        secret_key: config.secret_key.clone(),
    })?;
    let head = bucket.head_bucket(Some(&credentials));
    let response = agent
        .head(head.sign(TTL).as_str())
        .call()
        .map_err(|_| anyhow!("Connexion S3 impossible"))?;
    ensure!(response.status() == 200, "Accès au bucket refusé");
    Ok(())
}

pub struct Object {
    agent: ureq::Agent,
    bucket: Bucket,
    credentials: Credentials,
    key: String,
    etag: String,
    len: u64,
}

impl Object {
    fn connect(config: Config) -> Result<(ureq::Agent, Bucket, Credentials)> {
        let endpoint = format!("https://{}", config.endpoint)
            .parse::<url::Url>()
            .map_err(|_| anyhow!("Adresse S3 invalide"))?;
        ensure!(
            endpoint.host_str() == Some(config.endpoint.as_str())
                && endpoint.port().is_none()
                && endpoint.username().is_empty()
                && endpoint.password().is_none(),
            "Hôte S3 invalide"
        );
        let bucket = Bucket::new(endpoint, UrlStyle::Path, config.bucket, config.region)
            .map_err(|_| anyhow!("Bucket S3 invalide"))?;
        let credentials = Credentials::new(config.access_key, config.secret_key);
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .https_only(true)
            .proxy(None)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .max_redirects(0)
            .build()
            .into();
        Ok((agent, bucket, credentials))
    }

    pub fn upload(config: Config, file: &mut File) -> Result<Self> {
        Self::upload_at(Self::connect(config)?, random_key()?, file, None)
    }

    fn upload_at(
        (agent, bucket, credentials): (ureq::Agent, Bucket, Credentials),
        key: String,
        file: &mut File,
        expected: Option<u64>,
    ) -> Result<Self> {
        let len = file.metadata()?.len();
        ensure!(
            expected.is_none_or(|n| n == len),
            "Longueur de source modifiée"
        );
        file.rewind()?;
        if len > 16 * 1024 * 1024 {
            let mut object = Self {
                agent,
                bucket,
                credentials,
                key,
                etag: String::new(),
                len,
            };
            object.etag = multipart::upload(&object, file)?;
            return Ok(object);
        }
        let mut action = bucket.put_object(Some(&credentials), &key);
        action.headers_mut().insert("if-none-match", "*");
        let response = agent
            .put(action.sign(TTL).as_str())
            .header("if-none-match", "*")
            .send(&*file)
            .map_err(|_| anyhow!("Échec PUT S3"))?;
        ensure!(
            response.status() == 200,
            "PUT S3 HTTP {}",
            response.status().as_u16()
        );
        ensure!(
            response.headers().get_all("etag").iter().count() == 1,
            "PUT accepté, ETag absent ou ambigu, nettoyage à vérifier"
        );
        let etag = response
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .filter(|v| valid_etag(v))
            .ok_or_else(|| anyhow!("ETag S3 invalide"))?
            .to_owned();
        Ok(Self {
            agent,
            bucket,
            credentials,
            key,
            etag,
            len,
        })
    }
    pub fn len(&self) -> u64 {
        self.len
    }
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    pub fn get(&self, start: u64, out: &mut [u8]) -> io::Result<()> {
        if out.is_empty() {
            return Ok(());
        }
        let end = start
            .checked_add(out.len() as u64 - 1)
            .filter(|&n| n < self.len)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Plage hors objet"))?;
        let range = format!("bytes={start}-{end}");
        let mut action = self.bucket.get_object(Some(&self.credentials), &self.key);
        action.headers_mut().insert("range", range.as_str());
        action.headers_mut().insert("if-match", self.etag.as_str());
        let mut response = self
            .agent
            .get(action.sign(TTL).as_str())
            .header("range", range.as_str())
            .header("if-match", self.etag.as_str())
            .call()
            .map_err(|_| io::Error::other("Échec GET S3"))?;
        if response.status() != 206 {
            return Err(io::Error::other(format!(
                "GET S3 HTTP {}",
                response.status().as_u16()
            )));
        }
        let header = |name: &str| {
            let mut values = response.headers().get_all(name).iter();
            let value = values.next().and_then(|v| v.to_str().ok());
            if values.next().is_some() { None } else { value }
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "En-tête S3 invalide"))
        };
        crate::ranged::validate(
            response.status().as_u16(),
            header("content-range")?,
            header("content-length")?,
            start,
            out.len(),
            self.len,
        )?;
        if header("etag")? != self.etag
            || response.headers().contains_key("transfer-encoding")
            || response.headers().contains_key("content-encoding")
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Réponse S3 incohérente",
            ));
        }
        let mut reader = response.body_mut().as_reader();
        reader
            .read_exact(out)
            .map_err(|_| io::Error::new(io::ErrorKind::UnexpectedEof, "Plage S3 incomplète"))?;
        if !matches!(reader.read(&mut [0]), Ok(0)) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Fin de plage S3 invalide",
            ));
        }
        Ok(())
    }

    pub fn delete(&self) -> Result<()> {
        ensure!(
            valid_key(&self.key),
            "Suppression réservée au fichier de test"
        );
        let mut action = self
            .bucket
            .delete_object(Some(&self.credentials), &self.key);
        action.headers_mut().insert("if-match", self.etag.as_str());
        let response = self
            .agent
            .delete(action.sign(TTL).as_str())
            .header("if-match", self.etag.as_str())
            .call()
            .map_err(|_| anyhow!("Échec DELETE S3"))?;
        ensure!(
            response.status() == 204,
            "DELETE S3 HTTP {}",
            response.status().as_u16()
        );
        Ok(())
    }
}

fn random_key() -> Result<String> {
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce).map_err(|_| anyhow!("Aléa indisponible"))?;
    Ok(format!("guuu-tests/{}/payload.age", hex::encode(nonce)))
}
fn valid_key(key: &str) -> bool {
    key.strip_prefix("guuu-tests/")
        .and_then(|s| s.strip_suffix("/payload.age"))
        .is_some_and(|s| {
            s.len() == 32
                && s.bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        })
}

pub use multipart::{Checkpoint, backup_resumable};

fn valid_etag(value: &str) -> bool {
    (3..=256).contains(&value.len())
        && value.starts_with('"')
        && value.ends_with('"')
        && value[1..value.len() - 1]
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'"')
}

pub fn destination(config: &Config) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(b"guuu/s3/v1");
    for value in [&config.endpoint, &config.bucket, &config.region] {
        hash.update((value.len() as u64).to_be_bytes());
        hash.update(value.as_bytes());
    }
    hash.finalize().into()
}

/// À conserver exclusivement dans un index authentifié.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    version: u8,
    destination: [u8; 32],
    key: String,
    etag: String,
    len: u64,
    manifest: Manifest,
}

impl Receipt {
    pub fn destination(&self) -> [u8; 32] {
        self.destination
    }
    pub fn validate_file(&self) -> Result<()> {
        let valid_key = valid_key(&self.key);
        ensure!(
            self.version == 1
                && valid_key
                && valid_etag(&self.etag)
                && self.len == self.manifest.length()
                && self.len > 0,
            "Reçu S3 invalide"
        );
        Ok(())
    }
    fn check(&self, config: &Config) -> Result<()> {
        self.validate_file()?;
        ensure!(
            self.destination == destination(config),
            "Destination S3 différente"
        );
        Ok(())
    }
}

pub fn backup(config: Config, file: &mut File) -> Result<Receipt> {
    file.rewind()?;
    let manifest = Manifest::scan(file)?;
    ensure!(
        manifest.length() > 0 && manifest.length() == file.metadata()?.len(),
        "Chiffré vide ou modifié"
    );
    let destination = destination(&config);
    let obj = Object::upload(config, file)?;
    ensure!(
        obj.len == manifest.length(),
        "Longueur modifiée pendant le transfert"
    );
    Ok(Receipt {
        version: 1,
        destination,
        key: obj.key,
        etag: obj.etag,
        len: obj.len,
        manifest,
    })
}

struct OwnedRemote {
    object: Object,
    pos: u64,
}
impl OwnedRemote {
    fn cursor(&self) -> io::Result<Remote<'_>> {
        let mut remote = Remote::new(&self.object);
        remote.seek(SeekFrom::Start(self.pos))?;
        Ok(remote)
    }
}
impl Read for OwnedRemote {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let n = self.cursor()?.read(out)?;
        self.pos += n as u64;
        Ok(n)
    }
}
impl Seek for OwnedRemote {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.pos = self.cursor()?.seek(from)?;
        Ok(self.pos)
    }
}

pub fn reopen(config: Config, receipt: &Receipt) -> Result<impl Read + Seek + use<>> {
    receipt.check(&config)?;
    let (agent, bucket, credentials) = Object::connect(config)?;
    let object = Object {
        agent,
        bucket,
        credentials,
        key: receipt.key.clone(),
        etag: receipt.etag.clone(),
        len: receipt.len,
    };
    Ok(Verified::new(
        OwnedRemote { object, pos: 0 },
        receipt.manifest.clone(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_invalid_receipts() -> Result<()> {
        let mut config = Config {
            bucket: "demo".into(),
            endpoint: "s3.example.invalid".into(),
            region: "local".into(),
            access_key: String::new(),
            secret_key: String::new(),
        };
        let original = Receipt {
            version: 1,
            destination: destination(&config),
            key: format!("guuu-tests/{}/payload.age", "a".repeat(32)),
            etag: "\"opaque\"".into(),
            len: 3,
            manifest: Manifest::scan(&mut &b"abc"[..])?,
        };
        let mut bytes = Vec::new();
        ciborium::into_writer(&original, &mut bytes)?;
        let mut receipt: Receipt = ciborium::from_reader(bytes.as_slice())?;
        receipt.check(&config)?;
        receipt.len = 4;
        assert!(receipt.check(&config).is_err());
        receipt.len = 3;
        receipt.key.push_str("/..");
        assert!(receipt.check(&config).is_err());
        receipt.key = original.key.clone();
        receipt.etag = "*".into();
        assert!(receipt.check(&config).is_err());
        config.region.push('x');
        assert!(original.check(&config).is_err());
        for len in [0u64, 1048577] {
            bytes.clear();
            ciborium::into_writer(&(len, vec![[0u8; 32]]), &mut bytes)?;
            assert!(ciborium::from_reader::<Manifest, _>(bytes.as_slice()).is_err());
        }
        Ok(())
    }
}

#[path = "s3_store.rs"]
mod s3_store;
pub(crate) use s3_store::S3Store;

const FOLDER_LIMIT: u64 = 1 << 20;
const AGE_HEADER: &[u8] = b"age-encryption.org/v1\n";

fn folder_key(id: &str) -> Result<String> {
    ensure!(
        id.len() == 64
            && id.bytes().any(|b| b != b'0')
            && id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
        "Identifiant de dossier invalide"
    );
    Ok(format!("guuu-tests/{id}/folder.age"))
}

impl Receipt {
    /// Seuls les reçus de marqueurs portant cet identifiant sont acceptés.
    pub fn validate_folder(&self, id: &str) -> Result<()> {
        ensure!(
            self.version == 2
                && self.key == folder_key(id)?
                && valid_etag(&self.etag)
                && self.len == self.manifest.length()
                && self.len > AGE_HEADER.len() as u64
                && self.len <= FOLDER_LIMIT,
            "Reçu de dossier invalide"
        );
        Ok(())
    }
}

fn verify_folder(expected: &[u8], observed: &[u8]) -> Result<Manifest> {
    let mut source = expected;
    let manifest = Manifest::scan(&mut source)?;
    ensure!(
        expected == observed && manifest.matches_pages(0, observed),
        "Marqueur de dossier différent"
    );
    Ok(manifest)
}

/// Création immuable. Un rejeu exige exactement les mêmes octets age.
pub fn backup_folder(config: Config, id: &str, ciphertext: &[u8]) -> Result<Receipt> {
    let key = folder_key(id)?;
    let len = ciphertext.len() as u64;
    ensure!(
        ciphertext.starts_with(AGE_HEADER)
            && ciphertext.len() > AGE_HEADER.len()
            && len <= FOLDER_LIMIT,
        "Marqueur de dossier invalide"
    );
    let destination = destination(&config);
    let (agent, bucket, credentials) = Object::connect(config)?;
    let mut put = bucket.put_object(Some(&credentials), &key);
    put.headers_mut().insert("if-none-match", "*");
    let response = agent
        .put(put.sign(TTL).as_str())
        .header("if-none-match", "*")
        .send(ciphertext)
        .map_err(|_| anyhow!("Publication du dossier non confirmée"))?;
    ensure!(
        matches!(response.status().as_u16(), 200 | 412),
        "Publication du dossier HTTP {}",
        response.status().as_u16()
    );
    let head = bucket.head_object(Some(&credentials), &key);
    let response = agent
        .head(head.sign(TTL).as_str())
        .call()
        .map_err(|_| anyhow!("Contrôle du dossier impossible"))?;
    let headers = response.headers();
    ensure!(
        response.status() == 200
            && headers.get_all("content-length").iter().count() == 1
            && headers.get("content-length").and_then(|v| v.to_str().ok())
                == Some(len.to_string().as_str())
            && headers.get_all("etag").iter().count() == 1,
        "Marqueur de dossier incohérent"
    );
    let etag = headers
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .filter(|v| valid_etag(v))
        .ok_or_else(|| anyhow!("ETag de dossier invalide"))?
        .to_owned();
    let object = Object {
        agent,
        bucket,
        credentials,
        key,
        etag,
        len,
    };
    let mut observed = vec![0; ciphertext.len()];
    object.get(0, &mut observed)?;
    let manifest = verify_folder(ciphertext, &observed)?;
    Ok(Receipt {
        version: 2,
        destination,
        key: object.key,
        etag: object.etag,
        len,
        manifest,
    })
}

#[test]
fn folder_receipt_is_not_payload() -> Result<()> {
    let id = "ab".repeat(32);
    let bytes = b"age-encryption.org/v1\nexample";
    let config = Config {
        bucket: "demo".into(),
        endpoint: "s3.example.invalid".into(),
        region: "local".into(),
        access_key: String::new(),
        secret_key: String::new(),
    };
    let mut receipt = Receipt {
        version: 2,
        destination: destination(&config),
        key: folder_key(&id)?,
        etag: "\"opaque\"".into(),
        len: bytes.len() as u64,
        manifest: verify_folder(bytes, bytes)?,
    };
    receipt.validate_folder(&id)?;
    assert!(receipt.check(&config).is_err());
    assert!(receipt.validate_folder(&"bc".repeat(32)).is_err());
    assert!(folder_key(&"0".repeat(64)).is_err());
    assert!(folder_key(&id.to_uppercase()).is_err());
    assert!(folder_key("../folder").is_err());
    assert!(verify_folder(bytes, b"age-encryption.org/v1\nExample").is_err());
    receipt.version = 1;
    assert!(receipt.validate_folder(&id).is_err());
    assert!(receipt.check(&config).is_err());
    Ok(())
}
