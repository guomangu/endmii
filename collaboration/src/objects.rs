//! Local fixture only. Never log presigned URLs or underlying HTTP errors.
use reqwest::{Client, StatusCode, header::IF_NONE_MATCH};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::time::Duration;

const MAX_BYTES: usize = 675_000;
const TTL: Duration = Duration::from_secs(30);

/// Deliberately opaque: upstream errors may contain a signed URL.
#[derive(Debug)]
pub struct ObjectError;

#[derive(Clone)]
pub struct Objects {
    bucket: Bucket,
    credentials: Credentials,
    http: Client,
}

fn valid_key(key: &str) -> bool {
    key.strip_prefix("snapshots/")
        .and_then(|s| s.strip_suffix(".bin"))
        .is_some_and(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
        })
}

impl Objects {
    pub fn new(endpoint: &str, access: &str, secret: &str) -> Result<Self, ObjectError> {
        let port = endpoint
            .strip_prefix("http://127.0.0.1:")
            .ok_or(ObjectError)?
            .parse::<u16>()
            .map_err(|_| ObjectError)?;
        if port == 0
            || endpoint != format!("http://127.0.0.1:{port}")
            || [access, secret]
                .iter()
                .any(|v| v.is_empty() || v.len() > 128 || !v.bytes().all(|b| b.is_ascii_graphic()))
        {
            return Err(ObjectError);
        }
        let bucket = Bucket::new(
            endpoint.parse().map_err(|_| ObjectError)?,
            UrlStyle::Path,
            "guuu-lab",
            "us-east-1",
        )
        .map_err(|_| ObjectError)?;
        let http = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_millis(1500))
            .build()
            .map_err(|_| ObjectError)?;
        Ok(Self {
            bucket,
            credentials: Credentials::new(access.to_owned(), secret.to_owned()),
            http,
        })
    }

    async fn get(&self, key: &str) -> Result<Option<Vec<u8>>, ObjectError> {
        if !valid_key(key) {
            return Err(ObjectError);
        }
        let url = self
            .bucket
            .get_object(Some(&self.credentials), key)
            .sign(TTL);
        let mut response = self.http.get(url).send().await.map_err(|_| ObjectError)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if response.status() != StatusCode::OK
            || response
                .content_length()
                .is_some_and(|n| n > MAX_BYTES as u64)
        {
            return Err(ObjectError);
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| ObjectError)? {
            if chunk.len() > MAX_BYTES - bytes.len() {
                return Err(ObjectError);
            }
            bytes.extend_from_slice(&chunk);
        }
        if bytes.len() < 29 {
            return Err(ObjectError);
        }
        Ok(Some(bytes))
    }

    pub async fn read(&self, key: &str) -> Result<Vec<u8>, ObjectError> {
        self.get(key).await?.ok_or(ObjectError)
    }

    pub async fn put_verified(&self, key: &str, bytes: &[u8]) -> Result<(), ObjectError> {
        if !valid_key(key) || !(29..=MAX_BYTES).contains(&bytes.len()) {
            return Err(ObjectError);
        }
        for attempt in 0..2 {
            let mut action = self.bucket.put_object(Some(&self.credentials), key);
            action.headers_mut().insert("if-none-match", "*");
            let result = self
                .http
                .put(action.sign(TTL))
                .header(IF_NONE_MATCH, "*")
                .body(bytes.to_vec())
                .send()
                .await;
            // Lost acknowledgement or conflicting operation may have left
            // no object. Only retry after an explicit 404, never on collision.
            let retry = match result.map(|r| r.status()) {
                Ok(StatusCode::OK | StatusCode::PRECONDITION_FAILED) => false,
                Ok(StatusCode::CONFLICT) | Err(_) => true,
                _ => return Err(ObjectError),
            };
            match self.get(key).await? {
                Some(actual) if actual == bytes => return Ok(()),
                None if retry && attempt == 0 => continue,
                _ => return Err(ObjectError),
            }
        }
        Err(ObjectError)
    }
}
