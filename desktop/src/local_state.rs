//! Small public routing preferences and sealed upload cursors. No WebKit storage.
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::Path,
};
use webkit2gtk::{
    UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebView,
    WebViewExt,
};

const LIMIT: usize = 64 * 1024 * 1024;
type Store = BTreeMap<String, String>;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    cap: String,
    id: String,
    op: String,
    key: String,
    value: Option<String>,
    expected: Option<String>,
}
fn hex_id(id: &str, len: usize) -> bool {
    id.len() == len
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn route(text: &str) -> bool {
    let Ok(v) = serde_json::from_str::<Value>(text) else {
        return false;
    };
    if !v.as_object().is_some_and(|o| o.len() == 2) {
        return false;
    }
    for field in ["launchBase", "origin"] {
        let Some(s) = v[field].as_str() else {
            return false;
        };
        if s.is_empty() {
            continue;
        }
        let Ok(url) = url::Url::parse(s) else {
            return false;
        };
        if s.len() > 300
            || !s
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b":/.-_".contains(&b))
            || url.scheme() != "https"
            || url.domain().is_none()
            || (if field == "origin" {
                url.origin().ascii_serialization() != s
            } else {
                url.as_str() != s || !s.ends_with('/')
            })
        {
            return false;
        }
    }
    serde_json::to_string(&v).ok().as_deref() == Some(text)
}
fn profile<'a>(key: &'a str, value: Option<&str>) -> Option<&'a str> {
    if let Some(id) = key.strip_prefix("guuu.routes.v3.") {
        return (hex_id(id, 64) && value.is_none_or(route)).then_some(id);
    }
    if let Some(rest) = key
        .strip_prefix("guuu.index.v1.")
        .or_else(|| key.strip_prefix("guuu.anchor.v2."))
    {
        let mut parts = rest.split('.');
        let id = parts.next()?;
        if !hex_id(id, 64) {
            return None;
        }
        if let Some(generation) = parts.next() {
            if !key.starts_with("guuu.anchor.v2.") || !hex_id(generation, 64) || parts.next().is_some() {
                return None;
            }
        }
        if let Some(text) = value {
            if !(40..=48 * 1024 * 1024).contains(&text.len())
                || !text.len().is_multiple_of(4)
                || !text
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
            {
                return None;
            }
            if glib::base64_encode(&glib::base64_decode(text)).as_str() != text {
                return None;
            }
        }
        return Some(id);
    }
    if let Some(id) = key
        .strip_prefix("guuu.sent.v1.")
        .or_else(|| key.strip_prefix("guuu.received.v1."))
    {
        if !hex_id(id, 64) {
            return None;
        }
        if let Some(text) = value {
            if !(40..=5600000).contains(&text.len())
                || !text.len().is_multiple_of(4)
                || !text
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
            {
                return None;
            }
            if glib::base64_encode(&glib::base64_decode(text)).as_str() != text {
                return None;
            }
        }
        return Some(id);
    }
    let rest = key.strip_prefix("guuu.upload.v1.")?;
    let mut parts = rest.split('.');
    let id = parts.next()?;
    if !hex_id(id, 64)
        || !hex_id(parts.next()?, 64)
        || !hex_id(parts.next()?, 64)
        || parts.next().is_some()
    {
        return None;
    }
    if let Some(text) = value {
        if !(40..4096).contains(&text.len())
            || !text.len().is_multiple_of(4)
            || !text
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
        {
            return None;
        }
        let bytes = glib::base64_decode(text);
        if bytes.len() < 29 || glib::base64_encode(&bytes).as_str() != text {
            return None;
        }
    }
    Some(id)
}
fn private(meta: &fs::Metadata) -> bool {
    meta.mode() & 0o077 == 0 && meta.uid() == rustix::process::geteuid().as_raw()
}
fn execute(root: &Path, r: Request) -> Option<Value> {
    let clear = r.op == "clearProfile" && hex_id(&r.key, 64);
    if (r.op == "set") != r.value.is_some() {
        return None;
    }
    if !clear {
        profile(&r.key, r.value.as_deref())?;
    }
    if !root.is_absolute() {
        return None;
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(root)
        .ok()?;
    let meta = root.symlink_metadata().ok()?;
    if !meta.is_dir() || !private(&meta) {
        return None;
    }
    let gate = fs::File::open(root).ok()?;
    let mut locked = false;
    for _ in 0..100 {
        if gate.try_lock().is_ok() {
            locked = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    if !locked {
        return None;
    }
    let file = root.join("state.json");
    let mut data = Store::new();
    match fs::OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(&file)
    {
        Ok(input) => {
            let meta = input.metadata().ok()?;
            if !meta.is_file() || !private(&meta) || meta.nlink() != 1 {
                return None;
            }
            let mut bytes = Vec::new();
            input
                .take((LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .ok()?;
            if bytes.len() > LIMIT {
                return None;
            }
            data = serde_json::from_slice(&bytes).ok()?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return None,
    }
    if (r.key.starts_with("guuu.sent.") || r.key.starts_with("guuu.received."))
        && matches!(r.op.as_str(), "set" | "remove")
    {
        let previous = data.get(&r.key).map(String::as_str).unwrap_or_default();
        if r.expected? != hex::encode(Sha256::digest(previous.as_bytes())) {
            return None;
        }
    }
    match r.op.as_str() {
        "get" => {
            let v = data.get(&r.key);
            profile(&r.key, v.map(String::as_str))?;
            return Some(json!({"value":v}));
        }
        "set" => {
            data.insert(r.key, r.value?);
        }
        "remove" => {
            data.remove(&r.key);
        }
        "clearProfile" if clear => data.retain(|k, _| profile(k, None) != Some(r.key.as_str())),
        _ => return None,
    }
    let bytes = serde_json::to_vec(&data).ok()?;
    if bytes.len() > LIMIT {
        return None;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(root).ok()?;
    tmp.write_all(&bytes).ok()?;
    tmp.as_file().sync_all().ok()?;
    tmp.persist(&file).ok()?;
    gate.sync_all().ok()?;
    Some(json!({"value":true}))
}
pub fn attach(view: &WebView, root: &str) {
    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut bytes = [0; 32];
    if getrandom::fill(&mut bytes).is_err() {
        return;
    }
    let cap = hex::encode(bytes);
    let source = include_str!("local_state.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let expected = root.to_owned();
    let weak = view.downgrade();
    manager.connect_script_message_received(Some("guuuLocalState"), move |_, message| {
        let Some(view) = weak.upgrade() else { return };
        if view.uri().as_deref() != Some(expected.as_str()) {
            return;
        }
        let Some(value) = message.js_value().filter(|v| v.is_string()) else {
            return;
        };
        let raw = value.to_str();
        if raw.len() > 48 * 1024 * 1024 + 4096 {
            return;
        }
        let Ok(req) = serde_json::from_str::<Request>(&raw) else {
            return;
        };
        if req.cap != cap || !hex_id(&req.id, 32) {
            return;
        }
        let id = req.id.clone();
        let weak = view.downgrade();
        let expected = expected.clone();
        glib::MainContext::default().spawn_local(async move {
            let result = gio::spawn_blocking(move || {
                if cfg!(test) {
                    return None;
                }
                let directory = std::path::PathBuf::from(std::env::var_os("HOME")?)
                    .join(".local/state/guuu-drive");
                execute(&directory, req)
            })
            .await
            .ok()
            .flatten();
            let Some(view) = weak
                .upgrade()
                .filter(|v| v.uri().as_deref() == Some(expected.as_str()))
            else {
                return;
            };
            let script = format!("window.guuuLocalStateReturn?.('{id}',{});", json!(result));
            view.evaluate_javascript(&script, None, None, None::<&gio::Cancellable>, |_| {});
        });
    });
    if manager.register_script_message_handler("guuuLocalState") {
        manager.add_script(&UserScript::new(
            &source,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn req(op: &str, key: &str, v: Option<&str>) -> Request {
        Request {
            cap: String::new(),
            id: String::new(),
            op: op.into(),
            key: key.into(),
            value: v.map(str::to_owned),
            expected: None,
        }
    }
    #[test]
    fn persist_and_forget() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("store");
        let id = "f".repeat(64);
        let route = format!("guuu.routes.v3.{id}");
        let other = format!("guuu.routes.v3.{}", "0".repeat(64));
        let cursor = format!("guuu.upload.v1.{id}.{id}.{id}");
        let encrypted = glib::base64_encode(&[8; 200]);
        let value = r#"{"launchBase":"https://drive.example.org:8443/s/","origin":"https://relay.example.org"}"#;
        let send = |op, k, v| execute(&dir, req(op, k, v));
        assert!(send("set", &route, Some(value)).is_some());
        assert!(send("set", &cursor, Some(&encrypted)).is_some());
        assert!(send("set", &other, Some(value)).is_some());
        assert_eq!(send("get", &route, None).unwrap()["value"], value);
        assert_eq!(
            send("get", &cursor, None).unwrap()["value"],
            encrypted.as_str()
        );
        assert!(send("set", &cursor, Some("cleartext")).is_none());
        let invalid = value.replace("/s/", "/s/#secret");
        assert!(send("set", &route, Some(&invalid)).is_none());
        assert!(send("set", "../secret", Some(value)).is_none());
        let sent = format!("guuu.sent.v1.{id}");
        let mut first = req("set", &sent, Some(&encrypted));
        first.expected = Some(hex::encode(Sha256::digest(b"")));
        assert!(execute(&dir, first).is_some());
        let mut stale = req("set", &sent, Some(&encrypted));
        stale.expected = Some(hex::encode(Sha256::digest(b"")));
        assert!(execute(&dir, stale).is_none());
        assert!(send("clearProfile", &id, None).is_some());
        for k in [&route, &cursor, &sent] {
            assert!(send("get", k, None).unwrap()["value"].is_null())
        }
        assert_eq!(send("get", &other, None).unwrap()["value"], value);
        assert!(send("remove", &other, None).is_some());
        let target = dir.join("state.json");
        fs::remove_file(&target).unwrap();
        std::os::unix::fs::symlink(tmp.path().join("other"), target).unwrap();
        assert!(send("set", &other, Some(value)).is_none());
    }
}
