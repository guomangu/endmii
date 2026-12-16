//! Multipart séquentiel. Le seul DELETE autorisé ici cible un upload en cours.
use super::{
    Config, Manifest, Object, Receipt, TTL, destination, random_key, valid_etag, valid_key,
};
use anyhow::{Result, anyhow, ensure};
use rusty_s3::{
    S3Action,
    actions::{CompleteMultipartUploadResponse, CreateMultipartUpload},
};
use serde::{Deserialize, Serialize};
use std::io::Seek;
use std::{fs::File, io::Read};

#[path = "parts.rs"]
mod parts;

const MAX_XML: usize = 64 * 1024;
type Response = ureq::http::Response<ureq::Body>;

fn body(mut response: Response) -> Result<String> {
    ensure!(
        response.status() == 200,
        "Multipart HTTP {}",
        response.status().as_u16()
    );
    let mut xml = String::new();
    response
        .body_mut()
        .as_reader()
        .take(MAX_XML as u64 + 1)
        .read_to_string(&mut xml)
        .map_err(|_| anyhow!("Réponse multipart illisible"))?;
    ensure!(xml.len() <= MAX_XML, "Réponse multipart trop longue");
    Ok(xml)
}

// Certains fournisseurs omettent l'espace de noms par défaut. Ne normaliser
// que la racine attendue, sans accepter d'autres espaces de noms.
fn document(xml: &str, root: &str, field: &str) -> Result<String> {
    ensure!(xml.len() <= MAX_XML, "Réponse multipart trop longue");
    let mut xml = xml.trim();
    if let Some(decl) = xml.strip_prefix("<?xml ") {
        let (options, rest) = decl
            .split_once("?>")
            .ok_or_else(|| anyhow!("Déclaration XML invalide"))?;
        ensure!(
            !options.contains('<') && options.len() < 256,
            "Déclaration XML invalide"
        );
        xml = rest.trim_start();
    }
    let plain = format!("<{root}>");
    let standard = format!("<{root} xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">");
    ensure!(
        (xml.starts_with(&plain) || xml.starts_with(&standard))
            && xml.ends_with(&format!("</{root}>"))
            && xml.matches(&format!("<{root}")).count() == 1
            && xml.matches(&format!("<{field}>")).count() == 1
            && !xml.contains("<!")
            && !xml.contains("<?")
            && !xml.contains("<Error")
            && xml.matches('<').count() <= 64,
        "Structure XML multipart invalide"
    );
    Ok(xml.replacen(&plain, &standard, 1))
}

pub(super) fn initiation(xml: &str) -> Result<String> {
    let doc = document(xml, "InitiateMultipartUploadResult", "UploadId")?;
    let parsed = CreateMultipartUpload::parse_response(&doc)
        .map_err(|_| anyhow!("Initialisation multipart invalide"))?;
    let id = parsed.upload_id();
    ensure!(
        (1..=1024).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_graphic()),
        "Identifiant multipart invalide"
    );
    Ok(id.into())
}

pub(super) fn completion(xml: &str) -> Result<String> {
    let doc = document(xml, "CompleteMultipartUploadResult", "ETag")?;
    let parsed = CompleteMultipartUploadResponse::parse(&doc)
        .map_err(|_| anyhow!("Finalisation multipart invalide"))?;
    ensure!(valid_etag(parsed.etag()), "ETag multipart invalide");
    Ok(parsed.etag().into())
}

fn header<'a>(response: &'a Response, key: &str) -> Option<&'a str> {
    let mut values = response.headers().get_all(key).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

fn send_part(obj: &Object, id: &str, number: u16, bytes: &[u8]) -> parts::Attempt {
    use parts::Attempt;
    let action = obj
        .bucket
        .upload_part(Some(&obj.credentials), &obj.key, number, id);
    match obj.agent.put(action.sign(TTL).as_str()).send(bytes) {
        Ok(response) if response.status() != 200 => Attempt::Status(response.status().as_u16()),
        Ok(response) => match header(&response, "etag").filter(|v| valid_etag(v)) {
            Some(etag) => Attempt::Accepted(etag.into()),
            None => Attempt::Failed,
        },
        Err(ureq::Error::Io(_) | ureq::Error::Timeout(_) | ureq::Error::ConnectionFailed) => {
            Attempt::Transient
        }
        Err(_) => Attempt::Failed,
    }
}

fn finish(obj: &Object, file: &mut File, id: &str) -> Result<String> {
    let tags = parts::send(file, obj.len, |n, bytes| send_part(obj, id, n, bytes))?;
    complete(obj, id, &tags)
}

fn complete(obj: &Object, id: &str, tags: &[String]) -> Result<String> {
    let mut action = obj.bucket.complete_multipart_upload(
        Some(&obj.credentials),
        &obj.key,
        id,
        tags.iter().map(String::as_str),
    );
    action.headers_mut().insert("if-none-match", "*");
    let url = action.sign(TTL);
    let response = obj
        .agent
        .post(url.as_str())
        .header("if-none-match", "*")
        .header("content-type", "application/xml")
        .send(action.body().as_bytes())
        .map_err(|_| anyhow!("Finalisation multipart incertaine"))?;
    let etag = completion(&body(response)?)?;
    let mut head = obj.bucket.head_object(Some(&obj.credentials), &obj.key);
    head.headers_mut().insert("if-match", etag.as_str());
    let response = obj
        .agent
        .head(head.sign(TTL).as_str())
        .header("if-match", etag.as_str())
        .call()
        .map_err(|_| anyhow!("Échec HEAD après multipart"))?;
    ensure!(
        response.status() == 200
            && header(&response, "etag") == Some(etag.as_str())
            && header(&response, "content-length") == Some(obj.len.to_string().as_str()),
        "Objet multipart non confirmé"
    );
    Ok(etag)
}

fn begin(obj: &Object) -> Result<String> {
    parts::validate(obj.len)?;
    let create = obj
        .bucket
        .create_multipart_upload(Some(&obj.credentials), &obj.key);
    let response = obj
        .agent
        .post(create.sign(TTL).as_str())
        .send_empty()
        .map_err(|_| anyhow!("Échec initialisation multipart"))?;
    initiation(&body(response)?)
}

pub(super) fn upload(obj: &Object, file: &mut File) -> Result<String> {
    let id = begin(obj)?;
    let result = finish(obj, file, &id);
    if result.is_err() {
        let abort = obj
            .bucket
            .abort_multipart_upload(Some(&obj.credentials), &obj.key, &id);
        let stopped = obj
            .agent
            .delete(abort.sign(TTL).as_str())
            .call()
            .is_ok_and(|response| matches!(response.status().as_u16(), 204 | 404));
        ensure!(stopped, "Échec multipart et abandon non confirmé");
    }
    result
}

/// À conserver dans l'index authentifié jusqu'à la publication durable du reçu.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checkpoint {
    version: u8,
    destination: [u8; 32],
    fingerprint: [u8; 32],
    len: u64,
    key: String,
    upload_id: String,
    tags: Vec<String>,
}

impl Checkpoint {
    pub fn destination(&self) -> [u8; 32] {
        self.destination
    }
    pub fn validate(&self) -> Result<()> {
        parts::validate(self.len)?;
        ensure!(
            self.version == 1
                && self.len > parts::PART
                && valid_key(&self.key)
                && (1..=1024).contains(&self.upload_id.len())
                && self.upload_id.bytes().all(|b| b.is_ascii_graphic())
                && self.tags.len() as u64 <= self.len.div_ceil(parts::PART)
                && self.tags.iter().all(|tag| valid_etag(tag)),
            "Point de reprise invalide"
        );
        Ok(())
    }
    fn check(&self, target: [u8; 32], manifest: &Manifest) -> Result<()> {
        self.validate()?;
        ensure!(
            self.destination == target
                && self.len == manifest.length()
                && self.fingerprint == manifest.fingerprint(),
            "Destination ou chiffré différent"
        );
        Ok(())
    }
}

// Une réponse finale perdue ne permet pas de déduire le succès du seul ETag.
fn reconcile(obj: &mut Object, manifest: &Manifest) -> Result<Option<String>> {
    let action = obj.bucket.head_object(Some(&obj.credentials), &obj.key);
    let response = obj
        .agent
        .head(action.sign(TTL).as_str())
        .call()
        .map_err(|_| anyhow!("État distant inconnu"))?;
    if response.status() == 404 {
        return Ok(None);
    }
    ensure!(
        response.status() == 200
            && header(&response, "content-length") == Some(obj.len.to_string().as_str()),
        "Objet distant non confirmé"
    );
    obj.etag = header(&response, "etag")
        .filter(|s| valid_etag(s))
        .ok_or_else(|| anyhow!("ETag absent"))?
        .to_owned();
    let mut remote = crate::ranged::Remote::new(obj);
    let found = Manifest::scan(&mut remote)?;
    ensure!(
        found.fingerprint() == manifest.fingerprint(),
        "Objet distant différent"
    );
    Ok(Some(obj.etag.clone()))
}

pub fn backup_resumable(
    config: Config,
    file: &mut File,
    previous: Option<Checkpoint>,
    mut persist: impl FnMut(&Checkpoint) -> Result<()>,
) -> Result<Receipt> {
    let len = file.metadata()?.len();
    if len <= parts::PART {
        ensure!(previous.is_none(), "Chiffré tronqué");
        return super::backup(config, file);
    }
    parts::validate(len)?;
    file.rewind()?;
    let manifest = Manifest::scan(file)?;
    ensure!(manifest.length() == len, "Chiffré modifié");
    let target = destination(&config);
    let key = if let Some(cp) = &previous {
        cp.check(target, &manifest)?;
        cp.key.clone()
    } else {
        random_key()?
    };
    let (agent, bucket, credentials) = Object::connect(config)?;
    let mut obj = Object {
        agent,
        bucket,
        credentials,
        key,
        etag: String::new(),
        len,
    };
    let mut cp = if let Some(cp) = previous {
        cp
    } else {
        let cp = Checkpoint {
            version: 1,
            destination: target,
            fingerprint: manifest.fingerprint(),
            len,
            key: obj.key.clone(),
            upload_id: begin(&obj)?,
            tags: vec![],
        };
        if let Err(error) = persist(&cp) {
            let abort =
                obj.bucket
                    .abort_multipart_upload(Some(&obj.credentials), &obj.key, &cp.upload_id);
            let _ = obj.agent.delete(abort.sign(TTL).as_str()).call();
            return Err(error);
        }
        cp
    };
    let confirmed = if cp.tags.len() as u64 == len.div_ceil(parts::PART) {
        reconcile(&mut obj, &manifest)?
    } else {
        None
    };
    let etag = if let Some(etag) = confirmed {
        etag
    } else {
        let id = cp.upload_id.clone();
        let tags = parts::resume(
            file,
            len,
            cp.tags.clone(),
            |number, bytes| {
                if !manifest.matches_pages(u64::from(number - 1) * parts::PART, bytes) {
                    return parts::Attempt::Failed;
                }
                send_part(&obj, &id, number, bytes)
            },
            |tags| {
                cp.tags.push(tags.last().expect("partie acquittée").clone());
                persist(&cp)
            },
        )?;
        complete(&obj, &id, &tags)?
    };
    Ok(Receipt {
        version: 1,
        destination: target,
        key: obj.key,
        etag,
        len,
        manifest,
    })
}

#[test]
fn persisted_resume_skips_only_matching_parts() -> Result<()> {
    use std::io::Write;
    let mut file = tempfile::tempfile()?;
    file.set_len(parts::PART)?;
    file.seek(std::io::SeekFrom::End(0))?;
    file.write_all(b"end")?;
    file.rewind()?;
    let manifest = Manifest::scan(&mut file)?;
    let cp = Checkpoint {
        version: 1,
        destination: [1; 32],
        fingerprint: manifest.fingerprint(),
        len: manifest.length(),
        key: random_key()?,
        upload_id: "example".into(),
        tags: vec!["\"first\"".into()],
    };
    let mut bytes = Vec::new();
    ciborium::into_writer(&cp, &mut bytes)?;
    let cp: Checkpoint = ciborium::from_reader(bytes.as_slice())?;
    cp.check([1; 32], &manifest)?;
    assert!(cp.check([2; 32], &manifest).is_err());
    let mut saves = 0;
    let tags = parts::resume(
        &mut file,
        cp.len,
        cp.tags.clone(),
        |n, data| {
            assert_eq!(n, 2);
            assert_eq!(data, b"end");
            parts::Attempt::Accepted("\"last\"".into())
        },
        |tags| {
            assert_eq!(tags.len(), 2);
            saves += 1;
            Ok(())
        },
    )?;
    assert_eq!(tags.len(), 2);
    assert_eq!(saves, 1);
    file.rewind()?;
    file.write_all(b"x")?;
    file.rewind()?;
    assert!(cp.check([1; 32], &Manifest::scan(&mut file)?).is_err());
    file.set_len(1)?;
    file.rewind()?;
    assert!(cp.check([1; 32], &Manifest::scan(&mut file)?).is_err());
    Ok(())
}
