//! Session web temporaire en lecture seule sur la boucle locale.
use crate::{
    Session,
    bridge::{MediaReader, remote_block},
    media_type, pdf, protocol, read_preview,
};
use std::{
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const HEADERS: &str = "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'\r\n";

struct Ticket {
    token: String,
    mime: &'static str,
    size: u64,
    reader: Mutex<Box<dyn MediaReader>>,
}

struct State {
    session: Session,
    preferences: std::path::PathBuf,
    host: String,
    bearer: String,
    ticket: Mutex<Option<Arc<Ticket>>>,
    expires: Instant,
    stopped: AtomicBool,
}

pub struct Server {
    state: Arc<State>,
    workers: Vec<JoinHandle<()>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.state.stopped.store(true, Ordering::Release);
        for worker in self.workers.drain(..) {
            worker.thread().unpark();
            let _ = worker.join();
        }
    }
}

fn token() -> io::Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| io::Error::other("Aléa indisponible"))?;
    Ok(hex::encode(bytes))
}

impl Server {
    pub fn active(&self) -> bool {
        self.state.active()
    }

    pub fn start(session: Session, preferences: std::path::PathBuf) -> io::Result<(Self, String)> {
        let socket = Arc::new(TcpListener::bind(("127.0.0.1", 0))?);
        socket.set_nonblocking(true)?;
        let host = socket.local_addr()?.to_string();
        let secret = token()?;
        let url = format!("http://{host}/#{secret}");
        let mut server = Self {
            state: Arc::new(State {
                session,
                preferences,
                host,
                bearer: format!("Bearer {secret}"),
                ticket: Mutex::default(),
                expires: Instant::now() + Duration::from_secs(600),
                stopped: AtomicBool::new(false),
            }),
            workers: Vec::new(),
        };
        for _ in 0..3 {
            let listener = socket.clone();
            let state = server.state.clone();
            server.workers.push(thread::Builder::new().spawn(move || {
                while state.active() {
                    match listener.accept() {
                        Ok((client, _)) => {
                            let _ = state.serve(client);
                        }
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                            thread::park_timeout(Duration::from_millis(20))
                        }
                        Err(_) => break,
                    }
                }
                if let Ok(mut current) = state.ticket.lock() {
                    *current = None;
                }
            })?);
        }
        Ok((server, url))
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn deny(client: &mut TcpStream, status: u16) -> io::Result<()> {
    write!(
        client,
        "HTTP/1.1 {status} Error\r\n{HEADERS}Content-Length: 0\r\n\r\n"
    )
}

impl State {
    fn active(&self) -> bool {
        !self.stopped.load(Ordering::Acquire) && Instant::now() < self.expires
    }

    fn serve(&self, mut client: TcpStream) -> io::Result<()> {
        client.set_nonblocking(false)?;
        client.set_read_timeout(Some(Duration::from_secs(1)))?;
        client.set_write_timeout(Some(Duration::from_secs(1)))?;
        let mut raw = [0; 16384];
        let mut n = 0;
        let deadline = Instant::now() + Duration::from_secs(3);
        while self.active() && Instant::now() < deadline {
            let count = client.read(&mut raw[n..])?;
            if count == 0 {
                return Ok(());
            }
            n += count;
            if raw[..n].windows(4).any(|s| s == b"\r\n\r\n") {
                break;
            }
        }
        if !self.active() {
            return Ok(());
        }
        let request =
            match protocol::headers(&raw[..n], &self.host, &format!("http://{}", self.host)) {
                Ok(request) => request,
                Err(status) => return deny(&mut client, status),
            };
        if request.post || request.path == "/theme" {
            if request.head || request.authorization != Some(self.bearer.as_str()) {
                return deny(&mut client, 403);
            }
            if request.path == "/end" {
                self.stopped.store(true, Ordering::Release);
                return write!(client, "HTTP/1.1 204 No Content\r\n{HEADERS}\r\n");
            }
            let file = self.preferences.join("companion-theme");
            let dark = if request.post {
                std::fs::create_dir_all(&self.preferences)?;
                let mut temp = tempfile::NamedTempFile::new_in(&self.preferences)?;
                let dark = request.path == "/theme/dark";
                temp.write_all(if dark { b"dark" } else { b"light" })?;
                temp.persist(&file)?;
                dark
            } else {
                std::fs::symlink_metadata(&file).is_ok_and(|m| m.is_file() && m.len() == 4)
                    && std::fs::read(&file).is_ok_and(|bytes| bytes == b"dark")
            };
            return self.send(
                &mut client,
                "text/plain",
                if dark { b"dark" } else { b"light" },
            );
        }
        if let Some(ticket) = request.path.strip_prefix("/media/") {
            let current = self.ticket.lock().map_err(|_| invalid())?.clone();
            let Some(current) = current.filter(|t| t.token == ticket) else {
                return deny(&mut client, 403);
            };
            return self.stream(&mut client, &request, &current);
        }
        if request.head {
            return deny(&mut client, 405);
        }
        let (mime, bytes): (&str, &[u8]) = match request.path {
            "/" => (
                "text/html; charset=utf-8",
                include_str!("../../web/companion/index.html").as_bytes(),
            ),
            "/windows.js" => (
                "text/javascript; charset=utf-8",
                include_str!("../../web/companion/windows.js").as_bytes(),
            ),
            "/style.css" => (
                "text/css; charset=utf-8",
                include_str!("../../web/companion/style.css").as_bytes(),
            ),
            "/app.js" => (
                "text/javascript; charset=utf-8",
                include_str!("../../web/companion/app.js").as_bytes(),
            ),
            _ if request.authorization != Some(self.bearer.as_str()) => {
                return deny(&mut client, 403);
            }
            path => {
                return match self.api(path) {
                    Ok((mime, data)) => self.send(&mut client, mime, &data),
                    Err(_) => deny(&mut client, 422),
                };
            }
        };
        self.send(&mut client, mime, bytes)
    }

    fn send(&self, client: &mut TcpStream, mime: &str, data: &[u8]) -> io::Result<()> {
        if !self.active() {
            return Ok(());
        }
        write!(
            client,
            "HTTP/1.1 200 OK\r\n{HEADERS}Content-Type: {mime}\r\nContent-Length: {}\r\n\r\n",
            data.len()
        )?;
        for chunk in data.chunks(64 * 1024) {
            if !self.active() {
                break;
            }
            client.write_all(chunk)?;
        }
        Ok(())
    }

    fn api(&self, path: &str) -> io::Result<(&'static str, Vec<u8>)> {
        let parts: Vec<_> = path.split('/').collect();
        match parts.as_slice() {
            ["", "ping"] => {
                let left = self.expires.saturating_duration_since(Instant::now());
                let seconds = left.as_secs() + u64::from(left.subsec_nanos() != 0);
                return Ok(("application/json", seconds.to_string().into_bytes()));
            }
            ["", "external", id] if valid_id(id) => {
                return Ok((
                    "text/vtt",
                    crate::subtitles::external(&self.session, id, true).map_err(|_| invalid())?,
                ));
            }
            ["", kind @ ("audio" | "subtitle"), id, index] if valid_id(id) => {
                let index = index.parse().map_err(|_| invalid())?;
                if *kind == "audio" {
                    return Ok((
                        "application/octet-stream",
                        crate::tracks::audio(&self.session, id, index, true)
                            .map_err(|_| invalid())?,
                    ));
                }
                let vtt = crate::tracks::subtitle(&self.session, id, index, true)
                    .map_err(|_| invalid())?;
                return Ok((
                    "text/vtt",
                    crate::subtitles::normalize(&vtt).map_err(|_| invalid())?,
                ));
            }
            [
                "",
                "window",
                kind @ ("audio" | "subtitle"),
                id,
                index,
                start,
            ] if valid_id(id) => {
                let index = index.parse().map_err(|_| invalid())?;
                let start = start.parse().map_err(|_| invalid())?;
                let subtitle = *kind == "subtitle";
                let data = crate::window::read(
                    &self.session,
                    id.to_string(),
                    index,
                    start,
                    subtitle,
                    true,
                )
                .map_err(|_| invalid())?;
                return Ok((if subtitle { "text/vtt" } else { "audio/ogg" }, data));
            }
            _ => {}
        }
        if let Some(rest) = path.strip_prefix("/preview/") {
            let (id, page) = rest.split_once('/').ok_or_else(invalid)?;
            if !valid_id(id) || !page.bytes().all(|b| b.is_ascii_digit()) {
                return Err(invalid());
            }
            let page: u32 = page.parse().map_err(|_| invalid())?;
            let mut bytes =
                read_preview(&self.session, id, true, page > 0).map_err(|_| invalid())?;
            if page > 0 {
                bytes = pdf::render(bytes, page).map_err(|_| invalid())?;
            }
            return Ok(("application/octet-stream", bytes));
        }
        let guard = self.session.lock().map_err(|_| invalid())?;
        let drive = guard.as_ref().ok_or_else(invalid)?;
        if path == "/library" {
            let entries: Vec<_> = drive
                .views()
                .into_iter()
                .filter(|v| v.is_remote_file())
                .collect();
            return Ok(("application/json", serde_json::to_vec(&entries)?));
        }
        let id = path
            .strip_prefix("/ticket/")
            .filter(|s| valid_id(s))
            .ok_or_else(invalid)?;
        let entry = drive
            .list()
            .into_iter()
            .find(|e| e.id == id && !e.folder && e.copied && e.size > 0)
            .ok_or_else(invalid)?;
        let mime = media_type(&entry.name).ok_or_else(invalid)?;
        let reader = drive.remote_reader(id).map_err(|_| invalid())?;
        let token = token()?;
        let data = token.as_bytes().to_vec();
        let mut ticket = self.ticket.lock().map_err(|_| invalid())?;
        if !self.active() {
            return Err(invalid());
        }
        *ticket = Some(Arc::new(Ticket {
            token,
            mime,
            size: entry.size,
            reader: Mutex::new(Box::new(reader)),
        }));
        Ok(("text/plain", data))
    }

    fn current(&self, ticket: &Arc<Ticket>) -> bool {
        self.active()
            && self
                .ticket
                .lock()
                .is_ok_and(|t| t.as_ref().is_some_and(|active| Arc::ptr_eq(active, ticket)))
    }

    fn stream(
        &self,
        client: &mut TcpStream,
        headers: &protocol::Headers<'_>,
        ticket: &Arc<Ticket>,
    ) -> io::Result<()> {
        let request = match headers.select(ticket.size) {
            Ok(r) => r,
            Err(416) => {
                return write!(
                    client,
                    "HTTP/1.1 416 Range Not Satisfiable\r\n{HEADERS}Content-Range: bytes */{}\r\nContent-Length: 0\r\n\r\n",
                    ticket.size
                );
            }
            Err(status) => return deny(client, status),
        };
        let mut pos = request.start;
        let end = pos + request.len;
        let status = if request.status == 206 {
            format!(
                "206 Partial Content\r\nContent-Range: bytes {pos}-{}/{}",
                end - 1,
                ticket.size
            )
        } else {
            "200 OK".into()
        };
        if !self.current(ticket) {
            return Ok(());
        }
        write!(
            client,
            "HTTP/1.1 {status}\r\n{HEADERS}Content-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\n\r\n",
            ticket.mime, request.len
        )?;
        if request.head {
            return Ok(());
        }
        while pos < end && self.current(ticket) {
            let len = (end - pos).min(512 * 1024) as usize;
            let block = remote_block(
                ticket.reader.lock().map_err(|_| invalid())?.as_mut(),
                pos,
                len,
            )?;
            for chunk in block.chunks(64 * 1024) {
                if !self.current(ticket) {
                    return Ok(());
                }
                client.write_all(chunk)?;
            }
            pos += len as u64;
        }
        Ok(())
    }
}

#[test]
fn companion_origin_and_headers() {
    let host = "127.0.0.1:51828";
    let origin = format!("http://{host}");
    let raw = format!(
        "GET /library HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nAuthorization: Bearer synthetic\r\n\r\n"
    );
    let request = protocol::headers(raw.as_bytes(), host, &origin).unwrap();
    assert_eq!(request.authorization, Some("Bearer synthetic"));
    assert!(protocol::headers(raw.as_bytes(), host, "https://example.invalid").is_err());
    assert!(protocol::headers(raw.as_bytes(), "localhost:51828", &origin).is_err());
    assert!(!HEADERS.contains("Access-Control-Allow-Origin"));
    assert!(HEADERS.contains("frame-ancestors 'none'"));
    assert!(HEADERS.contains("no-store"));
}

#[test]
fn companion_session_revocation() -> io::Result<()> {
    let temp = tempfile::tempdir()?;
    let (server, url) = Server::start(Session::default(), temp.path().to_owned())?;
    let (origin, token) = url.split_once("/#").ok_or_else(invalid)?;
    assert!(valid_id(token));
    assert!(origin.starts_with("http://127.0.0.1:"));
    let call = |authorization: &str| -> io::Result<String> {
        let mut client = TcpStream::connect(&server.state.host)?;
        client.set_read_timeout(Some(Duration::from_secs(5)))?;
        write!(
            client,
            "GET /library HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {authorization}\r\n\r\n",
            server.state.host
        )?;
        let mut reply = String::new();
        client.read_to_string(&mut reply)?;
        Ok(reply)
    };
    assert!(call("invalid")?.starts_with("HTTP/1.1 403"));
    assert!(call(token)?.starts_with("HTTP/1.1 422"));
    let theme = |path: &str, auth: &str, referer: &str| -> io::Result<String> {
        let mut client = TcpStream::connect(&server.state.host)?;
        client.set_read_timeout(Some(Duration::from_secs(5)))?;
        write!(
            client,
            "POST {path} HTTP/1.1\r\nHost: {}\r\nOrigin: {referer}\r\nAuthorization: Bearer {auth}\r\nContent-Length: 0\r\n\r\n",
            server.state.host
        )?;
        let mut reply = String::new();
        client.read_to_string(&mut reply)?;
        Ok(reply)
    };
    assert!(theme("/theme/dark", "invalid", origin)?.starts_with("HTTP/1.1 403"));
    assert!(theme("/theme/dark", token, "null")?.starts_with("HTTP/1.1 403"));
    assert!(theme("/library", token, origin)?.starts_with("HTTP/1.1 405"));
    assert!(!temp.path().join("companion-theme").exists());
    assert!(theme("/theme/dark", token, origin)?.ends_with("dark"));
    assert_eq!(std::fs::read(temp.path().join("companion-theme"))?, b"dark");
    assert!(server.active());
    assert!(theme("/end", "invalid", origin)?.starts_with("HTTP/1.1 403"));
    assert!(theme("/end", token, "null")?.starts_with("HTTP/1.1 403"));
    let (_, seconds) = server.state.api("/ping")?;
    let remaining: u64 = serde_json::from_slice(&seconds)?;
    assert!((1..=600).contains(&remaining));
    assert!(theme("/end", token, origin)?.starts_with("HTTP/1.1 204"));
    assert!(!server.active());
    let state = server.state.clone();
    drop(server);
    assert!(!state.active());
    Ok(())
}
