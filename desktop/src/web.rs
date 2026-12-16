//! Serveur HTTP local à capacité éphémère, une requête par socket.
use std::{
    collections::HashMap,
    io::{self, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

const SECURITY: &str = "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'\r\n";
const WORKERS: usize = 6;
const MAX_BODY: usize = 1 << 20;
struct State {
    host: String,
    bearer: String,
    relay: Option<crate::route::Relay>,
    expires: Instant,
    stopped: AtomicBool,
    sockets: Mutex<[Option<TcpStream>; WORKERS]>,
}
pub struct Web(Arc<State>);
impl Drop for Web {
    fn drop(&mut self) {
        self.0.stop();
    }
}
impl Web {
    pub fn active(&self) -> bool {
        self.0.active()
    }
    pub fn host(&self) -> &str {
        &self.0.host
    }
    pub fn start(app: tauri::AppHandle) -> crate::Reply<(Web, String)> {
        Self::listen(app, false).map_err(|_| crate::FAILURE.into())
    }
    pub fn remote(&self) -> bool {
        self.0.relay.is_some()
    }

    pub fn start_remote(app: tauri::AppHandle) -> crate::Reply<(Web, String)> {
        Self::listen(app, true).map_err(|_| crate::FAILURE.into())
    }

    fn listen(app: tauri::AppHandle, remote: bool) -> io::Result<(Web, String)> {
        let listener = Arc::new(TcpListener::bind(("127.0.0.1", 0))?);
        listener.set_nonblocking(true)?;
        let host = listener.local_addr()?.to_string();
        let mut bytes = [0; 32];
        getrandom::fill(&mut bytes).map_err(|_| io::ErrorKind::Other)?;
        let token = hex::encode(bytes);
        let (url, relay) = if remote {
            (
                format!("https://guuu.fr/#{token}"),
                Some(crate::route::Relay::publish(listener.local_addr()?.port())?),
            )
        } else {
            (format!("http://{host}/#{token}"), None)
        };
        let web = Self(Arc::new(State {
            host,
            relay,
            bearer: format!("Bearer {token}"),
            expires: Instant::now() + Duration::from_secs(3 * 3600),
            stopped: AtomicBool::new(false),
            sockets: Mutex::default(),
        }));
        for slot in 0..WORKERS {
            let state = web.0.clone();
            let socket = listener.clone();
            let app = app.clone();
            thread::Builder::new().spawn(move || {
                while state.active() {
                    match socket.accept() {
                        Ok((client, _)) => {
                            let Ok(copy) = client.try_clone() else {
                                continue;
                            };
                            let Ok(mut slots) = state.sockets.lock() else {
                                break;
                            };
                            if !state.active() {
                                break;
                            }
                            slots[slot] = Some(copy);
                            drop(slots);
                            let _ = state.serve(&app, client);
                            if let Ok(mut slots) = state.sockets.lock() {
                                slots[slot] = None;
                            }
                        }
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(25))
                        }
                        Err(_) => break,
                    }
                }
            })?;
        }
        let timer = web.0.clone();
        thread::Builder::new().spawn(move || {
            while timer.active() {
                thread::sleep(
                    timer
                        .expires
                        .saturating_duration_since(Instant::now())
                        .min(Duration::from_secs(1)),
                );
            }
            if !timer.stopped.load(Ordering::Acquire) {
                timer.stop();
                crate::web_expired(&app, &timer.host);
            }
        })?;
        Ok((web, url))
    }
}
enum Route<'a> {
    Asset(&'a str, bool),
    Media,
    Api(&'a str, usize),
}
fn parse<'a>(
    raw: &'a [u8],
    host: &str,
    bearer: &str,
    relay: Option<&str>,
) -> Result<Route<'a>, u16> {
    let text = std::str::from_utf8(raw).map_err(|_| 400u16)?;
    let mut lines = text.strip_suffix("\r\n\r\n").ok_or(400u16)?.split("\r\n");
    let mut parts = lines.next().ok_or(400u16)?.split(' ');
    let method = parts.next().ok_or(400u16)?;
    let path = parts.next().ok_or(400u16)?;
    if parts.next() != Some("HTTP/1.1") || parts.next().is_some() {
        return Err(400);
    }
    let mut headers = HashMap::new();
    for line in lines {
        let (key, value) = line.split_once(':').ok_or(400u16)?;
        let key = key.to_ascii_lowercase();
        if key.is_empty()
            || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || value.bytes().any(|b| b.is_ascii_control() && b != b'\t')
            || matches!(
                key.as_str(),
                "expect" | "transfer-encoding" | "upgrade" | "trailer" | "content-encoding"
            )
            || headers
                .insert(key, value.trim_matches([' ', '\t']))
                .is_some()
        {
            return Err(400);
        }
    }
    let get = |key: &str| headers.get(key).copied();
    if get("x-guuu-relay") != relay {
        return Err(403);
    }
    let origin = format!("http://{host}");
    if get("host") != Some(host) || get("origin").is_some_and(|v| v != origin) {
        return Err(403);
    }
    match method {
        "POST" => {
            if get("origin") != Some(origin.as_str()) || get("authorization") != Some(bearer) {
                return Err(403);
            }
            let command = path
                .strip_prefix("/api/")
                .filter(|c| {
                    !c.is_empty()
                        && c.bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
                })
                .ok_or(404u16)?;
            if get("range").is_some()
                || !get("content-type").is_some_and(|v| {
                    v.split(';')
                        .next()
                        .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
                })
            {
                return Err(415);
            }
            let len = get("content-length")
                .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|s| s.parse::<usize>().ok())
                .ok_or(400u16)?;
            if len > MAX_BODY {
                return Err(413);
            }
            Ok(Route::Api(command, len))
        }
        "GET" | "HEAD" => {
            if get("content-length").is_some_and(|v| v != "0") {
                return Err(400);
            }
            if let Some(ticket) = path.strip_prefix("/media/") {
                if ticket.len() != 64
                    || !ticket
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                {
                    return Err(404);
                }
                Ok(Route::Media)
            } else {
                Ok(Route::Asset(path, method == "HEAD"))
            }
        }
        _ => Err(405),
    }
}
fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    include!(concat!(env!("OUT_DIR"), "/web_assets.rs"))
}
fn send(
    client: &mut TcpStream,
    status: u16,
    mime: &str,
    body: &[u8],
    head: bool,
) -> io::Result<()> {
    if mime.contains(['\r', '\n']) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let reason = if status == 200 { "OK" } else { "Error" };
    write!(
        client,
        "HTTP/1.1 {status} {reason}\r\n{SECURITY}Content-Type: {mime}\r\nContent-Length: {}\r\n\r\n",
        body.len()
    )?;
    if !head {
        client.write_all(body)?
    }
    Ok(())
}
impl State {
    fn active(&self) -> bool {
        !self.stopped.load(Ordering::Acquire) && Instant::now() < self.expires
    }
    fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(relay) = &self.relay {
            relay.remove();
        }
        if let Ok(slots) = self.sockets.lock() {
            for socket in slots.iter().flatten() {
                let _ = socket.shutdown(Shutdown::Both);
            }
        }
    }
    fn serve(&self, app: &tauri::AppHandle, mut client: TcpStream) -> io::Result<()> {
        client.set_nonblocking(false)?;
        client.set_read_timeout(Some(Duration::from_secs(3)))?;
        client.set_write_timeout(Some(Duration::from_secs(10)))?;
        let deny = |client: &mut TcpStream, status| {
            send(client, status, "application/json", b"null", false)
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut buf = [0; 16384];
        let mut n: usize = 0;
        let end = loop {
            if !self.active() || Instant::now() >= deadline {
                return deny(&mut client, 403);
            }
            if n == buf.len() {
                return deny(&mut client, 431);
            }
            let offset = n.saturating_sub(3);
            let count = client.read(&mut buf[n..])?;
            if count == 0 {
                return Ok(());
            }
            n += count;
            if let Some(pos) = buf[offset..n].windows(4).position(|v| v == b"\r\n\r\n") {
                break offset + pos + 4;
            }
        };
        let raw = &buf[..end];
        let route = match parse(
            raw,
            &self.host,
            &self.bearer,
            self.relay.as_ref().map(|r| r.secret.as_str()),
        ) {
            Ok(route) => route,
            Err(status) => return deny(&mut client, status),
        };
        if !self.active() {
            return deny(&mut client, 403);
        }
        if !matches!(route, Route::Api(..)) && end != n {
            return deny(&mut client, 400);
        }
        match route {
            Route::Asset(path, _) if self.relay.is_none() && path.starts_with("/portable/") => {
                client.write_all(&crate::portable_server::response(raw, &self.host))
            }
            Route::Asset(path, head) => match asset(path) {
                Some((mime, bytes)) => send(&mut client, 200, mime, bytes, head),
                None => deny(&mut client, 404),
            },
            Route::Media => crate::web_media(app, client, raw, &self.host),
            Route::Api(command, len) => {
                let mut body = buf[end..n].to_vec();
                if body.len() > len {
                    return deny(&mut client, 400);
                }
                let mut received = body.len();
                body.resize(len, 0);
                while received < len {
                    if !self.active() || Instant::now() >= deadline {
                        return deny(&mut client, 403);
                    }
                    let count = client.read(&mut body[received..])?;
                    if count == 0 {
                        return deny(&mut client, 400);
                    }
                    received += count;
                }
                let Ok(args @ serde_json::Value::Object(_)) = serde_json::from_slice(&body) else {
                    return deny(&mut client, 400);
                };
                if !self.active() {
                    return deny(&mut client, 403);
                }
                if self.relay.is_some() && command.starts_with("portable_") {
                    return deny(&mut client, 403);
                }
                if matches!(command, "ping" | "end") {
                    let response = send(&mut client, 200, "application/json", b"null", false);
                    if command == "end" {
                        self.stop();
                        crate::web_expired(app, &self.host);
                    }
                    return response;
                }
                let result = crate::web_command(app.clone(), &self.host, command, args);
                if !self.active() {
                    return deny(&mut client, 403);
                }
                match result {
                    Ok((mime, body)) => send(&mut client, 200, &mime, &body, false),
                    Err(msg) => send(
                        &mut client,
                        422,
                        "application/json",
                        &serde_json::to_vec(&msg)?,
                        false,
                    ),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_origin_host_capability_and_framing() {
        let host = "127.0.0.1:2345";
        let bearer = "Bearer secret";
        let raw = format!(
            "POST /api/list HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nAuthorization: {bearer}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n"
        );
        assert!(matches!(
            parse(raw.as_bytes(), host, bearer, None),
            Ok(Route::Api("list", 2))
        ));
        for (from, to) in [
            ("Host: 127", "Host: 128"),
            ("Origin: http", "Origin: https"),
            ("Origin:", "Missing:"),
            ("secret", "other"),
            ("POST", "PATCH"),
            ("application/json", "text/plain"),
            ("Length: 2", "Length: 1048577"),
            ("Length: 2", "Length: 2\r\nContent-Length: 2"),
            ("Length: 2", "Length: 2\r\nTransfer-Encoding: chunked"),
            ("/api/list", "/api/../list"),
        ] {
            assert!(parse(raw.replace(from, to).as_bytes(), host, bearer, None).is_err());
        }
        assert!(asset("/").is_some());
        assert!(asset("/../index.html").is_none());
    }
    #[test]
    fn ticket_shape() {
        let check = |ticket: &str| {
            matches!(
                parse(
                    format!("HEAD /media/{ticket} HTTP/1.1\r\nHost: local\r\n\r\n").as_bytes(),
                    "local",
                    "Bearer secret",
                    None
                ),
                Ok(Route::Media)
            )
        };
        assert!(check(&"a".repeat(64)));
        assert!(!check(&"a".repeat(63)));
        assert!(!check(&"z".repeat(64)));
    }

    #[test]
    fn relay_required_for_every_remote_route() {
        for path in [
            "/".to_owned(),
            format!("/media/{}", "a".repeat(64)),
            "/app.js".to_owned(),
            "/api/list".to_owned(),
        ] {
            let request = if path.starts_with("/api/") {
                format!(
                    "POST {path} HTTP/1.1\r\nOrigin: http://local\r\nAuthorization: Bearer test\r\nContent-Type: application/json\r\nContent-Length: 2\r\n"
                )
            } else {
                format!("GET {path} HTTP/1.1\r\n")
            };
            let raw = format!("{request}Host: local\r\n\r\n");
            let marked = format!("{request}Host: local\r\nX-Guuu-Relay: private\r\n\r\n");
            assert!(parse(raw.as_bytes(), "local", "Bearer test", Some("private")).is_err());
            assert!(parse(marked.as_bytes(), "local", "Bearer test", None).is_err());
            assert!(parse(marked.as_bytes(), "local", "Bearer test", Some("other")).is_err());
            assert!(parse(marked.as_bytes(), "local", "Bearer test", Some("private")).is_ok());
        }
    }
}
