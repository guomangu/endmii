//! Transport destiné exclusivement au simulateur Moto local.
use anyhow::{Result, anyhow, ensure};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{
    fs::File,
    io::{self, Read, Seek},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const TTL: Duration = Duration::from_secs(60);
static NEXT: AtomicU64 = AtomicU64::new(0);

pub struct Object {
    agent: ureq::Agent,
    bucket: Bucket,
    credentials: Credentials,
    key: String,
    etag: String,
    len: u64,
}

impl Object {
    pub fn upload(port: u16, file: &mut File) -> Result<Self> {
        ensure!(port != 0, "Port Moto invalide");
        let endpoint = format!("http://127.0.0.1:{port}")
            .parse()
            .map_err(|_| anyhow!("Adresse locale invalide"))?;
        let bucket = Bucket::new(endpoint, UrlStyle::Path, "guuu-test", "us-east-1")
            .map_err(|_| anyhow!("Bucket local invalide"))?;
        let credentials = Credentials::new("test", "test");
        let key = format!(
            "corpus/{}-{}-{}.age",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(None)
            .timeout_global(Some(Duration::from_secs(30)))
            .max_redirects(0)
            .build()
            .into();
        let len = file.metadata()?.len();
        file.rewind()?;
        let mut action = bucket.put_object(Some(&credentials), &key);
        action.headers_mut().insert("if-none-match", "*");
        let response = agent
            .put(action.sign(TTL).as_str())
            .header("if-none-match", "*")
            .send(&*file)
            .map_err(|_| anyhow!("Échec PUT Moto"))?;
        ensure!(response.status() == 200, "Statut PUT Moto inattendu");
        let etag = response
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .filter(|v| {
                v.len() > 2
                    && v.starts_with('"')
                    && v.ends_with('"')
                    && !v[1..v.len() - 1].contains('"')
            })
            .ok_or_else(|| anyhow!("ETag Moto invalide"))?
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
            .map_err(|_| io::Error::other("Échec GET Moto"))?;
        let header = |name: &str| {
            let mut values = response.headers().get_all(name).iter();
            let value = values.next().and_then(|v| v.to_str().ok());
            if values.next().is_some() { None } else { value }
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "En-tête Moto invalide"))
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
                "Réponse Moto incohérente",
            ));
        }
        let mut reader = response.body_mut().as_reader();
        reader
            .read_exact(out)
            .map_err(|_| io::Error::new(io::ErrorKind::UnexpectedEof, "Plage Moto incomplète"))?;
        if !matches!(reader.read(&mut [0]), Ok(0)) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Fin de plage Moto invalide",
            ));
        }
        Ok(())
    }

    pub fn delete(&self) -> Result<()> {
        let mut action = self
            .bucket
            .delete_object(Some(&self.credentials), &self.key);
        action.headers_mut().insert("if-match", self.etag.as_str());
        let response = self
            .agent
            .delete(action.sign(TTL).as_str())
            .header("if-match", self.etag.as_str())
            .call()
            .map_err(|_| anyhow!("Échec DELETE Moto"))?;
        ensure!(response.status() == 204, "Statut DELETE Moto inattendu");
        Ok(())
    }
}
