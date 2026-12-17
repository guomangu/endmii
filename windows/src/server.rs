//! Accueil éphémère limité aux ressources liées au binaire.
use std::{
    io::{self, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    thread,
    time::{Duration, Instant},
};

const LIMIT: usize = 16384;
const SECURITY: &str = concat!(
    "Connection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n",
    "X-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n",
    "Cross-Origin-Resource-Policy: same-origin\r\n",
    "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; ",
    "img-src 'self'; connect-src 'none'; worker-src 'none'; base-uri 'none'; ",
    "frame-ancestors 'none'; form-action 'none'\r\n\r\n"
);

const PORTABLE: &str = concat!(
    "Connection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n",
    "X-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n",
    "Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; ",
    "img-src 'self' blob: data:; connect-src 'self' https:; media-src 'self' blob:; worker-src 'self'; frame-src blob:; ",
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\r\n\r\n"
);

const MEDIA_SW: &str = "/portable/media-sw.js";
const WORKER: &str = concat!(
    "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n",
    "Content-Security-Policy: default-src 'none'; script-src 'none'; connect-src 'none'; worker-src 'none'\r\n\r\n"
);

pub fn listen() -> io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
}

struct Resource {
    mime: &'static str,
    bytes: &'static [u8],
    head: bool,
    security: &'static str,
}

fn parse(raw: &[u8], host: &str) -> Result<Resource, u16> {
    if raw.len() > LIMIT {
        return Err(431);
    }
    let text = std::str::from_utf8(raw).map_err(|_| 400u16)?;
    let mut lines = text.strip_suffix("\r\n\r\n").ok_or(400u16)?.split("\r\n");
    let mut request = lines.next().ok_or(400u16)?.split(' ');
    let head = match request.next() {
        Some("GET") => false,
        Some("HEAD") => true,
        _ => return Err(405),
    };
    let path = request.next().ok_or(400u16)?;
    if request.next() != Some("HTTP/1.1") || request.next().is_some() {
        return Err(400);
    }
    let mut seen_host = false;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(400u16)?;
        if name.is_empty()
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || value.bytes().any(|b| b.is_ascii_control() && b != b'\t')
        {
            return Err(400);
        }
        let value = value.trim_matches([' ', '\t']);
        match name.to_ascii_lowercase().as_str() {
            "host" => {
                if seen_host || value != host {
                    return Err(403);
                }
                seen_host = true;
            }
            "service-worker" if path != MEDIA_SW => return Err(403),
            "origin" if value != format!("http://{host}") => return Err(403),
            "content-length" | "transfer-encoding" | "upgrade" | "expect" | "trailer" => {
                return Err(400);
            }
            _ => {}
        }
    }
    if !seen_host {
        return Err(403);
    }
    let (mime, bytes): (&str, &[u8]) = match path {
        "/" => (
            "text/html; charset=utf-8",
            include_bytes!("../ui/index.html"),
        ),
        "/style.css" => ("text/css; charset=utf-8", include_bytes!("../ui/style.css")),
        "/app.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../ui/app.js"),
        ),
        _ => include!(concat!(env!("OUT_DIR"), "/embedded.rs")),
    };
    Ok(Resource {
        mime,
        bytes,
        head,
        security: if path == MEDIA_SW {
            WORKER
        } else if path.starts_with("/portable/") {
            PORTABLE
        } else {
            SECURITY
        },
    })
}

pub(crate) fn response(raw: &[u8], host: &str) -> Vec<u8> {
    let (status, mime, body, head, security) = match parse(raw, host) {
        Ok(r) => ("200 OK".to_owned(), r.mime, r.bytes, r.head, r.security),
        Err(code) => (
            format!("{code} Error"),
            "text/plain",
            &[][..],
            true,
            SECURITY,
        ),
    };
    let mut bytes = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\n{security}",
        body.len()
    )
    .into_bytes();
    if !head {
        bytes.extend_from_slice(body);
    }
    bytes
}

// Une seule requête par connexion. Les préconnexions spéculatives du navigateur
// ne doivent pas retarder la livraison des ressources des autres sockets.
struct Client {
    socket: TcpStream,
    until: Instant,
    input: Vec<u8>,
    output: Vec<u8>,
    sent: usize,
}

impl Client {
    fn pending(&mut self, host: &str) -> bool {
        if Instant::now() >= self.until {
            return false;
        }
        if self.output.is_empty() {
            let mut chunk = [0; 4096];
            match self.socket.read(&mut chunk) {
                Ok(0) => return false,
                Ok(n) => {
                    let offset = self.input.len().saturating_sub(3);
                    self.input.extend_from_slice(&chunk[..n]);
                    if self.input.len() <= LIMIT
                        && !self.input[offset..].windows(4).any(|s| s == b"\r\n\r\n")
                    {
                        return true;
                    }
                    self.output = response(&self.input, host);
                }
                Err(e) => return e.kind() == io::ErrorKind::WouldBlock,
            }
        }
        match self.socket.write(&self.output[self.sent..]) {
            Ok(0) => false,
            Ok(n) => {
                self.sent += n;
                self.sent < self.output.len()
            }
            Err(e) => e.kind() == io::ErrorKind::WouldBlock,
        }
    }
}

pub fn serve(listener: TcpListener) -> io::Result<()> {
    let end = Instant::now() + Duration::from_secs(300);
    let address = listener.local_addr()?;
    if address.ip() != Ipv4Addr::LOCALHOST {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let host = address.to_string();
    listener.set_nonblocking(true)?;
    let mut clients = Vec::new();
    while Instant::now() < end {
        if clients.len() < 16 {
            match listener.accept() {
                Ok((socket, peer))
                    if peer.ip().is_loopback() && socket.set_nonblocking(true).is_ok() =>
                {
                    clients.push(Client {
                        socket,
                        until: Instant::now() + Duration::from_secs(3),
                        input: Vec::new(),
                        output: Vec::new(),
                        sent: 0,
                    });
                }
                Ok(_) => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::WouldBlock
                            | io::ErrorKind::Interrupted
                            | io::ErrorKind::ConnectionAborted
                            | io::ErrorKind::ConnectionReset
                    ) => {}
                Err(e) => return Err(e),
            }
        }
        clients.retain_mut(|client| Instant::now() < end && client.pending(&host));
        thread::sleep(Duration::from_millis(10).min(end.saturating_duration_since(Instant::now())));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const HOST: &str = "127.0.0.1:2345";
    #[test]
    fn embedded_only() {
        for path in ["/", "/style.css", "/app.js"] {
            let get = format!("GET {path} HTTP/1.1\r\nHost: {HOST}\r\n\r\n");
            let body = response(get.as_bytes(), HOST);
            let head = response(get.replacen("GET", "HEAD", 1).as_bytes(), HOST);
            assert!(head.starts_with(b"HTTP/1.1 200 OK"));
            assert!(head.ends_with(SECURITY.as_bytes()));
            assert!(body.starts_with(&head) && body.len() > head.len());
        }
    }
    #[test]
    fn portable_worker_is_same_origin_and_media_tokens_are_not_routes() {
        let request = |path: &str, header: &str| {
            response(
                format!("HEAD {path} HTTP/1.1\r\nHost: {HOST}\r\n{header}\r\n").as_bytes(),
                HOST,
            )
        };
        let marker = "Service-Worker: script\r\n";
        let registration = String::from_utf8(request(MEDIA_SW, marker)).unwrap();
        assert!(registration.starts_with("HTTP/1.1 200 OK"));
        assert!(registration.contains("Content-Type: text/javascript"));
        assert!(registration.ends_with(WORKER));
        assert!(request("/portable/app.js", marker).starts_with(b"HTTP/1.1 403"));
        for path in ["/portable/", "/portable/media-range.js"] {
            assert!(request(path, "").ends_with(PORTABLE.as_bytes()));
        }
        assert!(PORTABLE.contains("media-src 'self' blob:"));
        assert!(PORTABLE.contains("worker-src 'self'"));
        assert!(SECURITY.contains("worker-src 'none'"));
        let path = format!("/portable/__media/{}", "a".repeat(64));
        assert!(request(&path, "").starts_with(b"HTTP/1.1 404"));
    }

    #[test]
    fn rejects_foreign_hosts_bodies_and_paths() {
        let get = format!("GET / HTTP/1.1\r\nHost: {HOST}\r\n\r\n");
        for bad in [
            get.replace(HOST, "localhost:2345"),
            get.replace(HOST, "127.0.0.1:2346"),
            get.replace("Host:", "Host: 127.0.0.1:2345\r\nhost:"),
            get.replace("Host:", "Transfer-Encoding: chunked\r\nHost:"),
            get.replace("Host:", "Origin: https://example.org\r\nHost:"),
            get.replace("GET", "POST"),
            get.replace(" / ", " /../app.js "),
            get.replace(" / ", " /api/list "),
            format!("{get}x"),
            "x".repeat(LIMIT + 1),
        ] {
            assert!(parse(bad.as_bytes(), HOST).is_err());
        }
    }
}
