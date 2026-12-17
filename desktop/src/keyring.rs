//! A single explicitly saved direct connection, separate from the Tauri profile.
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
    if input.len() > 65536 {
        return None;
    }
    let req: Request = serde_json::from_str(input).ok()?;
    if req.cap != cap || req.id.len() != 32 || !req.id.bytes().all(|x| x.is_ascii_hexdigit()) {
        return None;
    }
    match (req.op.as_str(), &req.data) {
        ("lookup" | "clear", None) => Some(req),
        ("store", Some(v)) if valid(v) => Some(req),
        _ => None,
    }
}

fn execute(tool: &str, req: Request) -> Option<serde_json::Value> {
    let mut cmd = Command::new(tool);
    cmd.arg(&req.op);
    if req.op == "store" {
        cmd.arg("--label=GUUU Drive");
    }
    let mut child = cmd
        .args([
            "application",
            "app.guuu.desktop",
            "purpose",
            "portable-direct-v1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let output = child.stdout.take()?;
    let writer = thread::spawn(move || {
        if let Some(value) = req.data {
            let bytes = Zeroizing::new(serde_json::to_vec(&value).ok()?);
            input.write_all(&bytes).ok()?;
        }
        drop(input);
        Some(())
    });
    let reader = thread::spawn(move || {
        let mut bytes = Zeroizing::new(Vec::new());
        output.take(65537).read_to_end(&mut bytes).ok()?;
        (bytes.len() <= 65536).then_some(bytes)
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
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
    if req.op != "lookup" {
        return Some(true.into());
    }
    let value = serde_json::from_slice(&bytes).ok()?;
    valid(&value).then_some(value)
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
            let reply=if cfg!(test){None}else{execute("/usr/bin/secret-tool",req)};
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
store) cat > "$0.fixture";;
lookup) cat "$0.fixture";;
clear) : > "$0.fixture";;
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
        assert_eq!(run("store", data.clone()), Some(true.into()));
        assert_eq!(run("lookup", serde_json::Value::Null), Some(data));
        assert_eq!(run("clear", serde_json::Value::Null), Some(true.into()));
        assert!(run("lookup", serde_json::Value::Null).is_none());
    }
}
