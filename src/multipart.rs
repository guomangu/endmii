//! Multipart séquentiel. Le seul DELETE autorisé ici cible un upload en cours.
use super::{Object, TTL, valid_etag};
use anyhow::{Result, anyhow, ensure};
use rusty_s3::{
    S3Action,
    actions::{CompleteMultipartUploadResponse, CreateMultipartUpload},
};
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

pub(super) fn upload(obj: &Object, file: &mut File) -> Result<String> {
    parts::validate(obj.len)?;
    let create = obj
        .bucket
        .create_multipart_upload(Some(&obj.credentials), &obj.key);
    let response = obj
        .agent
        .post(create.sign(TTL).as_str())
        .send_empty()
        .map_err(|_| anyhow!("Échec initialisation multipart"))?;
    let id = initiation(&body(response)?)?;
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
