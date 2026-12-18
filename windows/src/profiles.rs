//! Strict one-instance catalogue. Encrypted envelopes and public routes use separate DPAPI stores.
use std::collections::HashSet;
const MAX: usize = 540000;
const HISTORY: usize = 8 * 1024 * 1024;
fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn valid(text: &str) -> bool {
    let mut ids = HashSet::new();
    if text.is_empty() {
        return true;
    }
    text.split('\n').all(|line| {
        let mut fields = line.split(':');
        let (Some(id), Some(generation), Some(salt), Some(cipher)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            return false;
        };
        fields.next().is_none()
            && hex(id, 64)
            && ids.insert(id)
            && ids.len() <= 32
            && hex(generation, 64)
            && hex(salt, 32)
            && (60..=16384).contains(&cipher.len())
            && cipher.len() % 2 == 0
            && hex(cipher, cipher.len())
    })
}

// A separate versioned catalogue prevents a route update from rewriting profiles.
// Only public HTTPS coordinates are permitted, never fragments or bearer values.
fn valid_routes(text: &str) -> bool {
    if text.is_empty() {
        return true;
    }
    let mut ids = HashSet::new();
    text.split('\n').all(|line| {
        let Some((id, json)) = line.split_once(':') else {
            return false;
        };
        let Some((base, origin)) = json
            .strip_prefix("{\"launchBase\":\"")
            .and_then(|v| v.strip_suffix("\"}"))
            .and_then(|v| v.split_once("\",\"origin\":\""))
        else {
            return false;
        };
        hex(id, 64)
            && ids.insert(id)
            && ids.len() <= 33
            && [base, origin].iter().all(|v| {
                v.is_empty()
                    || (v.len() <= 300
                        && v.starts_with("https://")
                        && v.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b":/._-".contains(&c)))
            })
    })
}

fn valid_history(text: &str) -> bool {
    let mut keys = HashSet::new();
    text.is_empty()
        || (text.len() <= HISTORY
            && text.split('\n').all(|line| {
                let Some((key, value)) = line.split_once(':') else {
                    return false;
                };
                let Some(id) = key
                    .strip_prefix("guuu.sent.v1.")
                    .or_else(|| key.strip_prefix("guuu.received.v1."))
                else {
                    return false;
                };
                hex(id, 64)
                    && keys.insert(key)
                    && keys.len() <= 64
                    && (40..=5600000).contains(&value.len())
                    && value.len() % 4 == 0
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
            }))
}

fn request<'a>(input: &'a [u8], host: &str, token: &str) -> Result<Option<&'a str>, ()> {
    if input.len() > HISTORY + 16384 {
        return Err(());
    }
    let Some(end) = input.windows(4).position(|w| w == b"\r\n\r\n") else {
        return if input.len() > 16384 {
            Err(())
        } else {
            Ok(None)
        };
    };
    if end > 16384 {
        return Err(());
    }
    let mut lines = std::str::from_utf8(&input[..end])
        .map_err(|_| ())?
        .split("\r\n");
    if lines.next() != Some("POST /profiles HTTP/1.1") {
        return Err(());
    }
    let mut seen = HashSet::new();
    let mut size = None;
    let mut count = 0;
    for line in lines {
        let (key, value) = line.split_once(':').ok_or(())?;
        let key = key.to_ascii_lowercase();
        if key.is_empty()
            || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || !seen.insert(key.clone())
            || value.bytes().any(|b| b.is_ascii_control())
        {
            return Err(());
        }
        let value = value.trim_matches(' ');
        match key.as_str() {
            "host" if value == host => count += 1,
            "origin" if value == format!("http://{host}") => count += 1,
            "sec-fetch-site" if value == "same-origin" => count += 1,
            "x-guuu-session" if value == token => count += 1,
            "content-type" if value == "application/octet-stream" => count += 1,
            "content-length" if value.bytes().all(|b| b.is_ascii_digit()) => {
                size = Some(value.parse::<usize>().map_err(|_| ())?)
            }
            "transfer-encoding" | "expect" | "upgrade" | "trailer" | "service-worker" => {
                return Err(());
            }
            _ => {}
        }
    }
    let size = size.ok_or(())?;
    if count != 5 || size > HISTORY {
        return Err(());
    }
    let body = &input[end + 4..];
    if body.len() < size {
        return Ok(None);
    }
    if body.len() != size {
        return Err(());
    }
    let body = std::str::from_utf8(body).map_err(|_| ())?;
    let history = body.strip_prefix("history:");
    if history.is_none() && size > MAX {
        return Err(());
    }
    let routes = body.strip_prefix("routes:");
    let command = history.or(routes).unwrap_or(body);
    if command != "read" {
        let (revision, rows) = command
            .strip_prefix("write:")
            .and_then(|b| b.split_once('\n'))
            .ok_or(())?;
        if !hex(revision, 64)
            || !(if history.is_some() {
                valid_history(rows)
            } else if routes.is_some() {
                valid_routes(rows)
            } else {
                valid(rows)
            })
        {
            return Err(());
        }
    }
    Ok(Some(body))
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        fs,
        io::{self, Read, Write},
        os::windows::ffi::OsStringExt,
        path::PathBuf,
        ptr::{null, null_mut},
        sync::OnceLock,
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::*,
        UI::Shell::{CSIDL_LOCAL_APPDATA, SHGetFolderPathW},
    };
    static TOKEN: OnceLock<(String, std::time::Instant)> = OnceLock::new();
    fn random() -> io::Result<String> {
        let mut bytes = [0u8; 32];
        // SAFETY: output buffer has exactly 32 writable bytes.
        if unsafe {
            BCryptGenRandom(
                null_mut(),
                bytes.as_mut_ptr(),
                32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        } != 0
        {
            return Err(io::Error::other("RNG"));
        }
        Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
    }
    pub fn start() -> io::Result<String> {
        let token = random()?;
        TOKEN
            .set((token.clone(), std::time::Instant::now()))
            .map_err(|_| io::Error::other("session"))?;
        Ok(token)
    }
    fn protect(input: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
        let data = CRYPT_INTEGER_BLOB {
            cbData: input.len() as u32,
            pbData: input.as_ptr().cast_mut(),
        };
        let mut out = CRYPT_INTEGER_BLOB::default();
        // SAFETY: bounded live input, DPAPI allocates output, released once with LocalFree.
        unsafe {
            let ok = if encrypt {
                CryptProtectData(
                    &data,
                    null(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            } else {
                CryptUnprotectData(
                    &data,
                    null_mut(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            };
            if ok == 0 || out.pbData.is_null() {
                return Err(io::Error::last_os_error());
            }
            let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(out.pbData.cast());
            Ok(bytes)
        }
    }
    fn store(body: &str) -> io::Result<Vec<u8>> {
        let mut path = [0u16; 260];
        // SAFETY: MAX_PATH buffer and current user, no environment override.
        if unsafe {
            SHGetFolderPathW(
                null_mut(),
                CSIDL_LOCAL_APPDATA as i32,
                null_mut(),
                0,
                path.as_mut_ptr(),
            )
        } != 0
        {
            return Err(io::ErrorKind::NotFound.into());
        }
        let end = path
            .iter()
            .position(|u| *u == 0)
            .ok_or(io::ErrorKind::InvalidData)?;
        let dir = PathBuf::from(std::ffi::OsString::from_wide(&path[..end])).join("GUUU");
        if !dir.is_absolute() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        fs::create_dir_all(&dir)?;
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("profiles.lock"))?;
        lock.try_lock().map_err(|_| io::ErrorKind::WouldBlock)?;
        let routes = body.strip_prefix("routes:");
        let history = body.strip_prefix("history:");
        let body = history.or(routes).unwrap_or(body);
        let file = dir.join(if history.is_some() {
            "history.v1"
        } else if routes.is_some() {
            "routes.v3"
        } else {
            "profiles.v1"
        });
        let read = |path: &PathBuf| -> io::Result<Vec<u8>> {
            let mut bytes = Vec::new();
            let limit = if history.is_some() {
                HISTORY + 65536
            } else {
                600000
            };
            fs::File::open(path)?
                .take((limit + 1) as u64)
                .read_to_end(&mut bytes)?;
            if bytes.len() > limit {
                return Err(io::ErrorKind::InvalidData.into());
            }
            protect(&bytes, false)
        };
        let old = match read(&file) {
            Ok(bytes) => String::from_utf8(bytes).map_err(|_| io::ErrorKind::InvalidData)?,
            Err(e) if e.kind() == io::ErrorKind::NotFound && !file.try_exists()? => {
                format!("{}\n", "0".repeat(64))
            }
            Err(e) => return Err(e),
        };
        let (version, rows) = old.split_once('\n').ok_or(io::ErrorKind::InvalidData)?;
        if !hex(version, 64)
            || !(if history.is_some() {
                valid_history(rows)
            } else if routes.is_some() {
                valid_routes(rows)
            } else {
                valid(rows)
            })
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        if body == "read" {
            return Ok(old.into_bytes());
        }
        let (expected, next) = body[6..]
            .split_once('\n')
            .ok_or(io::ErrorKind::InvalidInput)?;
        if version != expected {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        let new = format!("{}\n{next}", random()?).into_bytes();
        let temp = dir.join(format!("{}.tmp", random()?));
        let mut writer = fs::File::create_new(&temp)?;
        let result = (|| {
            writer.write_all(&protect(&new, true)?)?;
            writer.sync_all()?;
            drop(writer);
            if read(&temp)? != new {
                return Err(io::ErrorKind::InvalidData.into());
            }
            fs::rename(&temp, &file)?;
            Ok(new)
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result
    }
    pub fn handle(input: &[u8], host: &str) -> Option<Vec<u8>> {
        let result = TOKEN.get().ok_or(()).and_then(|(token, started)| {
            if started.elapsed().as_secs() >= 43200 {
                return Err(());
            }
            request(input, host, token)
        });
        let (status, body) = match result {
            Ok(None) => return None,
            Ok(Some(request)) => match store(request) {
                Ok(bytes) => ("200 OK", bytes),
                Err(_) => ("409 Conflict", Vec::new()),
            },
            Err(()) => ("403 Forbidden", Vec::new()),
        };
        let mut response=format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\n\r\n",body.len()).into_bytes();
        response.extend(body);
        Some(response)
    }
}
#[cfg(windows)]
pub use native::{handle, start};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn routes_are_bounded_and_separate() {
        let row = format!(
            "{}:{{\"launchBase\":\"https://drive.example.org:8443/s/\",\"origin\":\"\"}}",
            "a".repeat(64)
        );
        assert!(valid_routes(&row));
        assert!(!valid(&row));
        assert!(!valid_routes(&format!("{row}\n{row}")));
        for bad in ["?secret", "#link=abc", "@other", "\n"] {
            assert!(!valid_routes(&row.replace("/s/", bad)));
        }
    }
    #[test]
    fn history_rejects_plaintext_and_duplicates() {
        let row = format!("guuu.received.v1.{}:{}", "a".repeat(64), "A".repeat(64));
        assert!(valid_history(&row));
        assert!(!valid_history(&format!("{row}\n{row}")));
        assert!(!valid_history(&row.replace("AAAA", "?url")));
        assert!(!valid_routes(&row));
    }
    #[test]
    fn profiles_require_launch_capability() {
        let raw = "POST /profiles HTTP/1.1\r\nHost: local\r\nOrigin: http://local\r\nSec-Fetch-Site: same-origin\r\nX-GUUU-Session: abc\r\nContent-Type: application/octet-stream\r\nContent-Length: 4\r\n\r\nread";
        let parse = |s: &str| request(s.as_bytes(), "local", "abc").map(|v| v.is_some());
        assert_eq!(parse(raw), Ok(true));
        assert_eq!(parse(&raw[..raw.len() - 1]), Ok(false));
        for (a, b) in [
            ("abc", "def"),
            ("http://local", "http://other"),
            ("same-origin", "none"),
            ("read", "exec"),
            ("Host:", "Host: local\r\nHost:"),
            ("read", "read+"),
        ] {
            assert!(parse(&raw.replace(a, b)).is_err())
        }
        let row = format!(
            "{}:{}:{}:{}",
            "1".repeat(64),
            "a".repeat(64),
            "0".repeat(32),
            "ab".repeat(30)
        );
        assert!(valid(&row));
        assert!(!valid(&format!("{row}\n{row}")));
        assert!(!valid(&format!("{row}:auto")));
    }
}
