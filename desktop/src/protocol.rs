//! Sous-ensemble HTTP/1.1 du lecteur local, une requête par connexion.
use std::collections::HashMap;

#[derive(Debug, PartialEq, Eq)]
pub struct Request {
    pub status: u16,
    pub head: bool,
    pub start: u64,
    pub len: u64,
}

fn number(text: &str) -> Option<u64> {
    if !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

// Retourne la position et la longueur, sans addition au dernier octet.
fn range(value: &str, total: u64) -> Option<(u64, u64)> {
    let last = total.checked_sub(1)?;
    let (left, right) = value.strip_prefix("bytes=")?.split_once('-')?;
    if left.is_empty() {
        let len = number(right)?.min(total);
        return (len > 0).then_some((total - len, len));
    }
    let start = number(left)?;
    let end = if right.is_empty() {
        last
    } else {
        number(right)?.min(last)
    };
    Some((start, end.checked_sub(start)? + 1))
}

pub struct Headers<'a> {
    pub path: &'a str,
    pub post: bool,
    pub head: bool,
    pub authorization: Option<&'a str>,
    pub range: Option<&'a str>,
}

pub fn headers<'a>(raw: &'a [u8], host: &str, origin: &str) -> Result<Headers<'a>, u16> {
    if raw.len() > 16384 {
        return Err(431);
    }
    let text = std::str::from_utf8(raw).map_err(|_| 400u16)?;
    let mut lines = text.strip_suffix("\r\n\r\n").ok_or(400u16)?.split("\r\n");
    let mut request = lines.next().ok_or(400u16)?.split(' ');
    let (head, post) = match request.next() {
        Some("GET") => (false, false),
        Some("HEAD") => (true, false),
        Some("POST") if origin.starts_with("http://127.0.0.1:") => (false, true),
        _ => return Err(405),
    };
    let path = request.next().ok_or(400u16)?;
    if request.next() != Some("HTTP/1.1") || request.next().is_some() {
        return Err(400);
    }
    let mut headers = HashMap::new();
    for line in lines {
        let (key, value) = line.split_once(':').ok_or(400u16)?;
        if key.is_empty()
            || !key
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.'))
            || value.bytes().any(|c| c.is_ascii_control() && c != b'\t')
        {
            return Err(400);
        }
        let key = key.to_ascii_lowercase();
        let value = value.trim_matches([' ', '\t']);
        if matches!(
            key.as_str(),
            "transfer-encoding" | "trailer" | "expect" | "upgrade"
        ) || (key == "content-length" && value != "0")
            || headers.insert(key, value).is_some()
        {
            return Err(400);
        }
    }
    if headers.get("host").copied() != Some(host)
        || headers.get("origin").is_some_and(|o| *o != origin)
    {
        return Err(403);
    }
    if post
        && (!matches!(path, "/theme/dark" | "/theme/light" | "/end")
            || !headers.contains_key("origin")
            || headers.contains_key("range"))
    {
        return Err(405);
    }
    Ok(Headers {
        post,
        path,
        head,
        authorization: headers.get("authorization").copied(),
        range: headers.get("range").copied(),
    })
}

pub fn parse(raw: &[u8], host: &str, path: &str, total: u64) -> Result<Request, u16> {
    let request = headers(raw, host, "tauri://localhost")?;
    if request.path != path {
        return Err(404);
    }
    request.select(total)
}

impl Headers<'_> {
    pub fn select(&self, total: u64) -> Result<Request, u16> {
        let head = self.head;
        if !head && let Some(value) = self.range {
            let (start, len) = range(value, total).ok_or(416u16)?;
            return Ok(Request {
                status: 206,
                head,
                start,
                len,
            });
        }
        Ok(Request {
            status: 200,
            head,
            start: 0,
            len: total,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const HOST: &str = "127.0.0.1:32101";
    fn read(method: &str, path: &str, headers: &str, total: u64) -> Result<Request, u16> {
        let raw = format!("{method} {path} HTTP/1.1\r\n{headers}\r\n\r\n");
        parse(raw.as_bytes(), HOST, "/token", total)
    }
    #[test]
    fn full_and_partial() {
        let h = format!("Host: {HOST}\r\nOrigin: tauri://localhost");
        assert_eq!(
            read("GET", "/token", &h, 0),
            Ok(Request {
                status: 200,
                head: false,
                start: 0,
                len: 0
            })
        );
        assert_eq!(
            read("HEAD", "/token", &format!("{h}\r\nRange: bytes=999-"), 8),
            Ok(Request {
                status: 200,
                head: true,
                start: 0,
                len: 8
            })
        );
        for (r, start, len) in [
            ("0-0", 0, 1),
            ("2-4", 2, 3),
            ("6-", 6, 2),
            ("-3", 5, 3),
            ("-100", 0, 8),
            ("7-99", 7, 1),
        ] {
            assert_eq!(
                read("GET", "/token", &format!("{h}\r\nrAnGe: bytes={r}"), 8),
                Ok(Request {
                    status: 206,
                    head: false,
                    start,
                    len
                })
            );
        }
        assert_eq!(range("bytes=0-", u64::MAX), Some((0, u64::MAX)));
    }
    #[test]
    fn invalid_ranges() {
        for value in [
            "bytes=1-2,4-5",
            "bytes=-0",
            "bytes=8-",
            "bytes=2-1",
            "bytes=0-18446744073709551616",
            "bytes=+1-",
            "bytes=-",
            "items=1-2",
        ] {
            assert_eq!(
                read(
                    "GET",
                    "/token",
                    &format!("Host: {HOST}\r\nRange: {value}"),
                    8
                ),
                Err(416)
            );
        }
        assert_eq!(range("bytes=0-", 0), None);
    }
    #[test]
    fn reject_other_origins_and_ambiguous_frames() {
        let host = format!("Host: {HOST}");
        assert_eq!(read("POST", "/token", &host, 8), Err(405));
        for path in ["/token?x", "//token", "/../token", "/%74oken"] {
            assert_eq!(read("GET", path, &host, 8), Err(404));
        }
        for headers in [
            "Host: localhost:32101",
            "Origin: tauri://localhost",
            "Host: 127.0.0.1:32101\r\nOrigin: null",
            "Host: 127.0.0.1:32101\r\nOrigin: https://example.test",
        ] {
            assert_eq!(read("GET", "/token", headers, 8), Err(403));
        }
        for extra in [
            "hoST: other",
            "Host : x",
            "Content-Length: 1",
            "Transfer-Encoding: chunked",
            "Range: bytes=0-\r\nrange: bytes=1-",
            " folded",
            "X: a\nb",
            "\r\nbody: x",
        ] {
            assert_eq!(
                read("GET", "/token", &format!("{host}\r\n{extra}"), 8),
                Err(400)
            );
        }
    }
}
