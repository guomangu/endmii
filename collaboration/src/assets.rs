//! A fixed in-memory bundle for the optional browser exercise, never a file server.
use super::{INVALID, Relay, Request, Router, Status, header, one};
use axum::{body::Bytes, routing::get};
use std::{env, fs, io::Read, os::unix::fs::MetadataExt, path::Path};

const MAX_BYTES: u64 = 5 * 1024 * 1024;
const POLICY: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

fn load(path: &Path) -> Result<Bytes, Status> {
    let expected = path.symlink_metadata().map_err(|_| INVALID)?;
    if !expected.is_file() || expected.nlink() != 1 || !(1..=MAX_BYTES).contains(&expected.len()) {
        return Err(INVALID);
    }
    let file = fs::File::open(path).map_err(|_| INVALID)?;
    let opened = file.metadata().map_err(|_| INVALID)?;
    if (opened.dev(), opened.ino()) != (expected.dev(), expected.ino()) {
        return Err(INVALID);
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() as u64 != expected.len() || std::str::from_utf8(&bytes).is_err() {
        return Err(INVALID);
    }
    Ok(bytes.into())
}

pub(super) fn install(mut routes: Router, relay: &Relay) -> Result<Router, Status> {
    let Some(value) = env::var_os("GUUU_TEAM_ASSETS") else {
        return Ok(routes);
    };
    // login::install has already checked that a configured issuer is valid.
    let dir = Path::new(&relay.socket).join("ui");
    if env::var_os("GUUU_OIDC_ISSUER").is_none() || value != dir.as_os_str() {
        return Err(INVALID);
    }
    let meta = dir.symlink_metadata().map_err(|_| INVALID)?;
    if !meta.is_dir()
        || meta.mode() & 0o7777 != 0o700
        || dir.canonicalize().map_err(|_| INVALID)? != dir
    {
        return Err(INVALID);
    }
    for (url, file, mime) in [
        ("/team-axum", "browser.html", "text/html; charset=utf-8"),
        ("/browser.css", "browser.css", "text/css; charset=utf-8"),
        (
            "/browser.js",
            "browser.js",
            "text/javascript; charset=utf-8",
        ),
    ] {
        let bytes = load(&dir.join(file))?;
        let host = relay.host.clone();
        routes = routes.route(
            url,
            get(move |req: Request| async move {
                let h = req.headers();
                if req.uri().query().is_some()
                    || req.uri().authority().is_some()
                    || one(h, header::HOST) != Some(&host)
                    || (h.contains_key(header::ORIGIN)
                        && one(h, header::ORIGIN) != Some(&format!("http://{host}")))
                {
                    return Err(Status::FORBIDDEN);
                }
                Ok((
                    [
                        (header::CONTENT_TYPE, mime),
                        (header::CONTENT_SECURITY_POLICY, POLICY),
                        (header::CACHE_CONTROL, "no-store"),
                        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                        (header::REFERRER_POLICY, "strict-origin"),
                        (
                            header::HeaderName::from_static("cross-origin-resource-policy"),
                            "same-origin",
                        ),
                    ],
                    bytes,
                ))
            }),
        );
    }
    Ok(routes)
}
