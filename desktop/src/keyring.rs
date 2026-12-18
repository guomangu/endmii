//! Encrypted profile catalogue and independently consented passwords, separate from the Tauri profile.
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use serde::Deserialize;
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use webkit2gtk::{
    UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebView,
    WebViewExt,
};
use zeroize::Zeroizing;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    cap: String,
    id: String,
    op: String,
    data: Option<serde_json::Value>,
}

fn valid(value: &serde_json::Value) -> bool {
    let Some(fields) = value.as_object() else {
        return false;
    };
    fields.len() == 6
        && [
            "url",
            "region",
            "username",
            "accessKey",
            "secretKey",
            "password",
        ]
        .iter()
        .all(|k| {
            fields
                .get(*k)
                .and_then(|v| v.as_str())
                .is_some_and(|s| !s.is_empty() && !s.contains('\0'))
        })
        && value["url"].as_str().is_some_and(|url| {
            url.starts_with("https://")
                && url[8..].bytes().all(|c| {
                    c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'-')
                })
        })
}

fn parse(input: &str, cap: &str) -> Option<Request> {
    if input.len() > 1120000 {
        return None;
    }
    let req: Request = serde_json::from_str(input).ok()?;
    if req.cap != cap || req.id.len() != 32 || !req.id.bytes().all(|x| x.is_ascii_hexdigit()) {
        return None;
    }
    match (req.op.as_str(), &req.data) {
        ("lookup" | "clear" | "available" | "status" | "readProfiles", None) => Some(req),
        ("writeProfiles", Some(v)) if catalogue(&v["previous"]) && catalogue(&v["next"]) => {
            Some(req)
        }
        ("loadPassword" | "deletePassword" | "suspendPassword", Some(v)) if binding(v, 2) => {
            Some(req)
        }
        ("savePassword", Some(v)) if binding(v, 3) && password(v) => Some(req),
        _ => None,
    }
}

use serde_json::Value;

fn hex_field(v: &Value, key: &str, len: usize) -> bool {
    v[key]
        .as_str()
        .is_some_and(|s| s.len() == len && s.bytes().all(|b| matches!(b,b'0'..=b'9'|b'a'..=b'f')))
}
fn binding(v: &Value, n: usize) -> bool {
    v.as_object().is_some_and(|m| m.len() == n)
        && hex_field(v, "id", 64)
        && hex_field(v, "generation", 64)
}
fn password(v: &Value) -> bool {
    v["password"]
        .as_str()
        .is_some_and(|s| !s.is_empty() && s.len() <= 4096 && !s.contains('\0'))
}
fn catalogue(v: &Value) -> bool {
    v.as_array().is_some_and(|a| {
        a.len() <= 32
            && a.iter().enumerate().all(|(i, p)| {
                binding(p, 7)
                    && p["version"] == 1
                    && p["auto"].is_boolean()
                    && p["suspended"].is_boolean()
                    && hex_field(p, "salt", 32)
                    && p["ciphertext"].as_str().is_some_and(|s| {
                        (60..=16384).contains(&s.len())
                            && s.len() % 2 == 0
                            && hex_field(p, "ciphertext", s.len())
                    })
                    && !a[..i].iter().any(|q| q["id"] == p["id"])
            })
    })
}

const PROFILES: &str = "portable-profiles-v2";
const LEGACY: &str = "portable-direct-v1";
fn profiles(tool: &str) -> Option<Value> {
    let value = secret(tool, "lookup", PROFILES, None)?;
    catalogue(&value).then_some(value)
}
fn persistent_default() -> Result<(), &'static str> {
    let bus = dbus::blocking::Connection::new_session().map_err(|_| "service")?;
    let service = bus.with_proxy(
        "org.freedesktop.secrets",
        "/org/freedesktop/secrets",
        Duration::from_secs(3),
    );
    let alias = |name: &str| -> Option<String> {
        let (path,): (dbus::Path<'static>,) = service
            .method_call("org.freedesktop.Secret.Service", "ReadAlias", (name,))
            .ok()?;
        Some(path.to_string())
    };
    let default = alias("default").ok_or("service")?;
    (default != "/"
        && default != alias("session").ok_or("service")?
        && !default.ends_with("/session"))
    .then_some(())
    .ok_or("collection")
}

struct Gate(std::fs::File);
impl Drop for Gate {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

fn gate() -> Result<Gate, &'static str> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let root = std::path::PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR").ok_or("storage")?);
    let meta = root.symlink_metadata().map_err(|_| "storage")?;
    if !root.is_absolute()
        || !meta.is_dir()
        || meta.mode() & 0o077 != 0
        || meta.uid() != rustix::process::geteuid().as_raw()
    {
        return Err("storage");
    }
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .mode(0o600)
        .custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32)
        .open(root.join("guuu-profiles.lock"))
        .map_err(|_| "storage")?;
    if !file.metadata().map_err(|_| "storage")?.is_file() {
        return Err("storage");
    }
    file.try_lock().map_err(|error| match error {
        std::fs::TryLockError::WouldBlock => "busy",
        std::fs::TryLockError::Error(_) => "storage",
    })?;
    Ok(Gate(file))
}

fn clear_verified(tool: &str, purpose: &str) -> Option<Value> {
    secret(tool, "clear", purpose, None)?;
    secret(tool, "verify-absent", purpose, None)
}

// A missing marker always denies automatic access, even if Secret Service
// was unavailable at explicit lock time. No secret is written here.
fn permission_dir(tool: &str) -> Option<std::path::PathBuf> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};
    let root = if cfg!(test) {
        std::path::PathBuf::from(tool).parent()?.to_owned()
    } else {
        std::path::PathBuf::from(std::env::var_os("HOME")?).join(".local/state")
    };
    if !root.is_absolute() {
        return None;
    }
    let path = root.join("guuu-auto");
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&path)
        .ok()?;
    let meta = path.symlink_metadata().ok()?;
    (meta.is_dir() && meta.uid() == rustix::process::geteuid().as_raw() && meta.mode() & 0o077 == 0)
        .then_some(path)
}

fn status(tool: &str) -> Result<(), &'static str> {
    use std::os::unix::fs::PermissionsExt;
    if !std::fs::metadata(tool).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0) {
        return Err("missing-tool");
    }
    let _gate = gate()?;
    persistent_default()?;
    permission_dir(tool).ok_or("storage")?;
    profiles(tool).ok_or("catalogue")?;
    Ok(())
}

fn execute(tool: &str, req: Request) -> Option<Value> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().ok()?;
    if matches!(req.op.as_str(), "status" | "available") {
        let result = status(tool);
        return if req.op == "status" {
            Some(result.err().unwrap_or("ready").into())
        } else {
            result.ok().map(|_| true.into())
        };
    }
    let _gate = if cfg!(test) { None } else { Some(gate().ok()?) };
    if !cfg!(test) && matches!(req.op.as_str(), "savePassword" | "loadPassword") {
        persistent_default().ok()?;
    }
    match req.op.as_str() {
        "readProfiles" => profiles(tool),
        "writeProfiles" => {
            let data = req.data?;
            if data["previous"] != profiles(tool)? {
                return None;
            }
            secret(tool, "store", PROFILES, Some(data["next"].clone()))
        }
        "lookup" => {
            let mut v = secret(tool, "lookup", LEGACY, None)?;
            if !valid(&v) {
                return None;
            }
            v.as_object_mut()?.remove("password");
            Some(v)
        }
        "clear" => clear_verified(tool, LEGACY),
        "savePassword" | "loadPassword" | "deletePassword" | "suspendPassword" => {
            let v = req.data?;
            let purpose = format!(
                "portable-password-v2-{}-{}",
                v["id"].as_str()?,
                v["generation"].as_str()?
            );
            let dir = permission_dir(tool)?;
            let marker = dir.join(&purpose);
            if req.op != "loadPassword" {
                match std::fs::remove_file(&marker) {
                    Ok(()) => std::fs::File::open(&dir).ok()?.sync_all().ok()?,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(_) => return None,
                }
            }
            if req.op == "suspendPassword" {
                return Some(true.into());
            }
            if req.op == "deletePassword" {
                return clear_verified(tool, &purpose);
            }
            let all = profiles(tool)?;
            let p = all.get(0)?;
            if p["id"] != v["id"] || p["generation"] != v["generation"] || p["auto"] != true {
                return None;
            }
            if req.op == "savePassword" {
                secret(tool, "store", &purpose, Some(v.clone()))?;
                if secret(tool, "lookup", &purpose, None)? != v {
                    return None;
                }
                let mut file = tempfile::NamedTempFile::new_in(&dir).ok()?;
                file.write_all(b"allowed-v1").ok()?;
                file.as_file().sync_all().ok()?;
                file.persist_noclobber(&marker).ok()?;
                std::fs::File::open(&dir).ok()?.sync_all().ok()?;
                return Some(true.into());
            }
            if p["suspended"] != false
                || !marker.symlink_metadata().ok()?.is_file()
                || std::fs::read(marker).ok()? != b"allowed-v1"
            {
                return None;
            }
            let saved = secret(tool, "lookup", &purpose, None)?;
            (binding(&saved, 3)
                && password(&saved)
                && saved["id"] == v["id"]
                && saved["generation"] == v["generation"])
                .then(|| saved["password"].clone())
        }
        _ => None,
    }
}

fn secret(tool: &str, op: &str, purpose: &str, data: Option<Value>) -> Option<Value> {
    let mut cmd = Command::new(tool);
    cmd.arg(if op == "verify-absent" { "lookup" } else { op });
    if op == "store" {
        cmd.arg("--label=GUUU Drive");
    }
    let mut child = cmd
        .args(["application", "app.guuu.desktop", "purpose", purpose])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let output = child.stdout.take()?;
    let writer = thread::spawn(move || {
        if let Some(value) = data {
            let bytes = Zeroizing::new(serde_json::to_vec(&value).ok()?);
            input.write_all(&bytes).ok()?;
        }
        drop(input);
        Some(())
    });
    let reader = thread::spawn(move || {
        let mut bytes = Zeroizing::new(Vec::new());
        output.take(560001).read_to_end(&mut bytes).ok()?;
        (bytes.len() <= 560000).then_some(bytes)
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(status)) => {
                // libsecret returns 1 without diagnostics for a missing item.
                let mut byte = [0];
                if status.code() == Some(1) && child.stderr.take()?.read(&mut byte).ok()? == 0 {
                    if op == "lookup" && purpose == PROFILES {
                        return Some(serde_json::json!([]));
                    }
                    if op == "clear" || op == "verify-absent" {
                        return Some(true.into());
                    }
                }
                return None;
            }
            Ok(None) if start.elapsed() < Duration::from_secs(30) => {
                thread::sleep(Duration::from_millis(40))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    writer.join().ok()??;
    let bytes = reader.join().ok()??;
    if op == "verify-absent" {
        return None;
    }
    if op != "lookup" {
        return Some(true.into());
    }
    serde_json::from_slice(&bytes).ok()
}

pub fn attach(view: &WebView, root: &str) {
    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut random = [0u8; 32];
    if getrandom::fill(&mut random).is_err() {
        return;
    }
    let cap = hex::encode(random);
    let source = include_str!("keyring.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let expected = root.to_owned();
    let weak = view.downgrade();
    manager.connect_script_message_received(Some("guuuKeyring"),move |_,message|{
        let Some(view)=weak.upgrade() else{return};
        if view.uri().as_deref()!=Some(expected.as_str()){return}
        let Some(value)=message.js_value().filter(|v|v.is_string()) else{return};
        let Some(req)=parse(&value.to_str(),&cap) else{return};
        let id=req.id.clone();
        let (tx,rx)=mpsc::channel();
        thread::spawn(move || {
            // Unit and GTK integration tests must never contact the user's keyring.
            let reply=if cfg!(test){
                match req.op.as_str(){
                    "available"=>Some(true.into()),
                    "readProfiles"=>Some(serde_json::json!([])),
                    _=>None,
                }
            }else{execute("/usr/bin/secret-tool",req)};
            let _=tx.send(reply);
        });
        let weak=view.downgrade();
        let expected=expected.clone();
        glib::timeout_add_local(Duration::from_millis(40),move ||{
            let Some(view)=weak.upgrade() else{return glib::ControlFlow::Break};
            if view.uri().as_deref()!=Some(expected.as_str()){return glib::ControlFlow::Break}
            let result=match rx.try_recv(){
                Ok(value)=>value,
                Err(mpsc::TryRecvError::Empty)=>return glib::ControlFlow::Continue,
                Err(_)=>None,
            };
            let json=serde_json::to_string(&result).unwrap_or_else(|_|"null".into());
            let script=Zeroizing::new(format!(
                "if(window===top && location.href==='{expected}')window.guuuKeyringReturn?.('{id}',{json})"));
            view.evaluate_javascript(&script,None,None,None::<&gio::Cancellable>,|_|{});
            glib::ControlFlow::Break
        });
    });
    if manager.register_script_message_handler("guuuKeyring") {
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
    use std::{fs, os::unix::fs::PermissionsExt};

    fn request(op: &str, data: serde_json::Value) -> String {
        serde_json::json!({"cap":"fake","id":"0".repeat(32),"op":op,"data":data}).to_string()
    }

    #[test]
    fn status_requires_capability_and_never_takes_a_secret() {
        let status = request("status", Value::Null);
        assert!(parse(&status, "other").is_none());
        assert!(parse(&request("status", "secret".into()), "fake").is_none());
        let reply = execute("/missing/tool", parse(&status, "fake").unwrap());
        assert_eq!(reply, Some("missing-tool".into()));
    }

    #[test]
    fn only_direct_connection_with_capability() {
        for value in [
            serde_json::json!({"kit":"x"}),
            serde_json::json!({"link":"x"}),
            serde_json::json!({}),
        ] {
            assert!(parse(&request("store", value), "fake").is_none());
        }
        let clear = request("clear", serde_json::Value::Null);
        assert!(parse(&clear, "other").is_none());
        assert!(parse(&clear, "fake").is_some());
        assert!(parse(&request("dump", true.into()), "fake").is_none());
    }

    #[test]
    fn isolated_secret_tool_pipe() {
        let dir = tempfile::tempdir().unwrap();
        let tool = dir.path().join("mock");
        fs::write(
            &tool,
            r#"#!/bin/sh
set -eu
case "$*" in *fake-password*|*fake-key*) exit 7;; esac
case "$1" in
store) cat > "$0.$6";;
lookup) test -f "$0.$5" || exit 1; cat "$0.$5";;
clear) test -f "$0.keep" || rm -f "$0.$5";;
*) exit 8;;
esac
"#,
        )
        .unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
        let data = serde_json::json!({"url":"https://demo.s3.example.invalid","username":"demo",
            "accessKey":"fake-key","secretKey":"fake-key","region":"eu-west-1","password":"fake-password"});
        let run = |op: &str, data| {
            execute(
                tool.to_str().unwrap(),
                parse(&request(op, data), "fake").unwrap(),
            )
        };
        assert!(parse(&request("store", data.clone()), "fake").is_none());
        assert_eq!(
            secret(tool.to_str().unwrap(), "store", LEGACY, Some(data.clone())),
            Some(true.into())
        );
        let mut data = data;
        data.as_object_mut().unwrap().remove("password");
        assert_eq!(run("lookup", serde_json::Value::Null), Some(data));
        fs::write(tool.with_extension("keep"), b"").unwrap();
        assert!(run("clear", Value::Null).is_none());
        fs::remove_file(tool.with_extension("keep")).unwrap();
        assert_eq!(run("clear", Value::Null), Some(true.into()));
        assert!(run("lookup", serde_json::Value::Null).is_none());
        let target = serde_json::json!({"id":"a".repeat(64),"generation":"b".repeat(64)});
        let mut profile = target.clone();
        let mut save = target.clone();
        save["password"] = "fake-password".into();
        profile["salt"] = "c".repeat(32).into();
        profile["ciphertext"] = "d".repeat(128).into();
        profile["version"] = 1.into();
        profile["auto"] = true.into();
        profile["suspended"] = true.into();
        assert_eq!(
            run("readProfiles", Value::Null),
            Some(serde_json::json!([]))
        );
        assert!(run("savePassword", save.clone()).is_none());
        assert!(run("writeProfiles", serde_json::json!({"previous":run("readProfiles",Value::Null).unwrap(),"next":[profile]})).is_some());
        assert!(
            run(
                "writeProfiles",
                serde_json::json!({"previous":[],"next":[]})
            )
            .is_none()
        );
        assert!(run("savePassword", save.clone()).is_some());
        assert!(run("loadPassword", target.clone()).is_none());
        profile["suspended"] = false.into();
        assert!(run("writeProfiles", serde_json::json!({"previous":run("readProfiles",Value::Null).unwrap(),"next":[profile]})).is_some());
        assert_eq!(
            run("loadPassword", target.clone()),
            Some("fake-password".into())
        );
        assert!(run("suspendPassword", target.clone()).is_some());
        assert!(run("loadPassword", target.clone()).is_none());
        assert!(run("savePassword", save).is_some());
        assert!(run("deletePassword", target.clone()).is_some());
        assert!(run("loadPassword", target).is_none());
    }
}
