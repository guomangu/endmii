//! Transport HTTPS pour un objet synthétique unique.
use anyhow::{Result, anyhow, ensure};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{
    fs::File,
    io::{self, Read, Seek},
    time::Duration,
};

const TTL: Duration = Duration::from_secs(60);

pub struct Object {
    agent: ureq::Agent,
    bucket: Bucket,
    credentials: Credentials,
    key: String,
    etag: String,
    len: u64,
}

impl Object {
    pub fn upload(config: crate::settings::Config, file: &mut File) -> Result<Self> {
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
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(|_| anyhow!("Aléa indisponible"))?;
        let key = format!("guuu-tests/{}/payload.age", hex::encode(nonce));
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .https_only(true)
            .proxy(None)
            .http_status_as_error(false)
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
            .filter(|v| {
                v.len() > 2
                    && v.starts_with('"')
                    && v.ends_with('"')
                    && !v[1..v.len() - 1].contains('"')
            })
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
