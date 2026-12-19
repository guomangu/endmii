//! Constrained transport for already signed journal reads on the private WebKit page.
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use serde::Deserialize;
use std::{cell::RefCell, collections::HashMap, rc::Rc, time::Duration};
use webkit2gtk::{
    UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebView,
    WebViewExt,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    cap: String,
    nonce: String,
    data: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    id: u64,
    #[serde(default)]
    cancel: bool,
    #[serde(default)]
    url: String,
    #[serde(default)]
    date: String,
    #[serde(default)]
    authorization: String,
}

fn lower_hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn label(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 63
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn valid_url(url: &str) -> bool {
    let Some((host, path)) = url
        .strip_prefix("https://")
        .and_then(|s| s.split_once("/guuu-portable-v1/"))
    else {
        return false;
    };
    let Some((bucket, zone)) = host
        .strip_suffix(".idrivee2.com")
        .and_then(|s| s.split_once(".s3."))
    else {
        return false;
    };
    let Some((account, id)) = path.split_once("/journal/") else {
        return false;
    };
    label(bucket)
        && bucket.len() >= 3
        && !bucket.starts_with('-')
        && !bucket.ends_with('-')
        && label(zone)
        && lower_hex(account, 64)
        && lower_hex(id, 64)
}

fn valid_signature(date: &str, auth: &str) -> bool {
    if date.len() != 16
        || !date.bytes().enumerate().all(|(i, b)| match i {
            8 => b == b'T',
            15 => b == b'Z',
            _ => b.is_ascii_digit(),
        })
    {
        return false;
    }
    let n = |s: &str| s.parse::<i32>().unwrap_or(-1);
    if glib::DateTime::from_utc(
        n(&date[..4]),
        n(&date[4..6]),
        n(&date[6..8]),
        n(&date[9..11]),
        n(&date[11..13]),
        f64::from(n(&date[13..15])),
    )
    .is_err()
    {
        return false;
    }
    let Some((scope, sig)) = auth
        .strip_prefix("AWS4-HMAC-SHA256 Credential=")
        .and_then(|s| {
            s.split_once(
                "/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=",
            )
        })
    else {
        return false;
    };
    let mut fields = scope.split('/');
    let (Some(key), Some(day), Some(region), None) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return false;
    };
    (1..=256).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && day == &date[..8]
        && label(region)
        && region.len() >= 2
        && region.as_bytes()[0].is_ascii_lowercase()
        && !region.ends_with('-')
        && lower_hex(sig, 64)
}

fn fetch(agent: ureq::Agent, req: Request) -> Option<(u16, String)> {
    if cfg!(test) || !valid_url(&req.url) || !valid_signature(&req.date, &req.authorization) {
        return None;
    }
    let mut res = agent
        .get(req.url.as_str())
        .header("Authorization", req.authorization)
        .header("x-amz-date", req.date)
        .header(
            "x-amz-content-sha256",
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        )
        .call()
        .ok()?;
    let status = res.status().as_u16();
    if status != 200 {
        return Some((status, String::new()));
    }
    let bytes = res
        .body_mut()
        .with_config()
        .limit(16384)
        .read_to_vec()
        .ok()?;
    Some((status, glib::base64_encode(&bytes).to_string()))
}

fn reply(view: &WebView, nonce: &str, id: u64, (status, body): (u16, String)) {
    // Only validated hex, integers and standard base64 enter this literal.
    let script = format!(
        r#"window.guuuJournalReturn?.('{nonce}','{{"id":{id},"status":{status},"body":"{body}"}}')"#
    );
    view.evaluate_javascript(&script, None, None, None::<&gio::Cancellable>, |_| {});
}

pub fn attach(view: &WebView, root: &str) {
    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut random = [0; 32];
    if getrandom::fill(&mut random).is_err() {
        return;
    }
    let cap = hex::encode(random);
    let source = include_str!("journal.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let expected = root.to_owned();
    let weak = view.downgrade();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(Duration::from_secs(15)))
        .max_idle_connections(48)
        .max_idle_connections_per_host(48)
        .build()
        .into();
    let Ok(pool) = glib::ThreadPool::shared(Some(48)) else {
        return;
    };
    let pool = Rc::new(pool);
    let pending = Rc::new(RefCell::new(HashMap::new()));
    let loading = pending.clone();
    view.connect_load_changed(move |_, event| {
        if event == webkit2gtk::LoadEvent::Started {
            for cancelled in loading.borrow_mut().values_mut() {
                *cancelled = true
            }
        }
    });
    manager.connect_script_message_received(Some("guuuJournal"), move |_, message| {
        let Some(view) = weak.upgrade() else { return };
        if view.uri().as_deref() != Some(expected.as_str()) {
            return;
        }
        let Some(value) = message.js_value().filter(|v| v.is_string()) else {
            return;
        };
        let raw = value.to_str();
        if raw.len() > 4096 {
            return;
        }
        let Ok(Envelope {
            cap: token,
            nonce,
            data,
        }) = serde_json::from_str(&raw)
        else {
            return;
        };
        if token != cap || !lower_hex(&nonce, 32) || data.len() > 2048 {
            return;
        }
        let Ok(req) = serde_json::from_str::<Request>(&data) else {
            if let Some(id) = serde_json::from_str::<serde_json::Value>(&data)
                .ok()
                .and_then(|v| v.get("id")?.as_u64())
                .filter(|id| (1..=9007199254740991).contains(id))
            {
                reply(&view, &nonce, id, (0, String::new()))
            }
            return;
        };
        let id = req.id;
        if !(1..=9007199254740991).contains(&id) {
            return;
        }
        let key = (nonce.clone(), id);
        if let Some(cancelled) = pending.borrow_mut().get_mut(&key) {
            if req.cancel {
                *cancelled = true
            }
            return;
        }
        if req.cancel {
            return;
        }
        if pending.borrow().len() >= 48 {
            return reply(&view, &nonce, id, (0, String::new()));
        }
        let pool = pool.clone();
        let agent = agent.clone();
        let Ok(task) = pool.push_future(move || fetch(agent, req)) else {
            return reply(&view, &nonce, id, (0, String::new()));
        };
        pending.borrow_mut().insert(key.clone(), false);
        let pending = pending.clone();
        let weak = view.downgrade();
        let expected = expected.clone();

        glib::MainContext::default().spawn_local(async move {
            let result = task.await.ok().flatten().unwrap_or_default();
            drop(pool);
            if pending.borrow_mut().remove(&key) != Some(false) {
                return;
            }
            if let Some(view) = weak
                .upgrade()
                .filter(|v| v.uri().as_deref() == Some(expected.as_str()))
            {
                reply(&view, &nonce, id, result)
            }
        });
    });
    if manager.register_script_message_handler("guuuJournal") {
        manager.add_script(&UserScript::new(
            &source,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_journal() {
        let path = format!(
            "https://abc.s3.us-east-1.idrivee2.com/guuu-portable-v1/{}/journal/{}",
            "a".repeat(64),
            "f".repeat(64)
        );
        assert!(valid_url(&path));
        for bad in [
            path.replace("abc", "-abc"),
            path.replace("abc", "abc@evil"),
            path.replace("https", "http"),
            path.replace(".com", ".com:443"),
            path.replace("journal", "data"),
            path.clone() + "?",
            path.clone() + "#x",
            path.replace("abc", "a.b"),
        ] {
            assert!(!valid_url(&bad))
        }
    }
    #[test]
    fn signed_only() {
        let auth = format!(
            "AWS4-HMAC-SHA256 Credential=abc/20261217/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature={}",
            "a".repeat(64)
        );
        assert!(valid_signature("20261217T111111Z", &auth));
        assert!(!valid_signature("20261217T256060Z", &auth));
        assert!(!valid_signature(
            "20260229T111111Z",
            &auth.replace("20261217", "20260229")
        ));
        assert!(!valid_signature("20261218T111111Z", &auth));
        assert!(!valid_signature(
            "20261217T111111Z",
            &auth.replace("host", "host\r\n")
        ));
        assert!(serde_json::from_str::<Request>(r#"{"id":1,"secretKey":"x"}"#).is_err());
    }
}
