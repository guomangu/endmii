//! A fixed in-memory bundle for the optional browser exercise, never a file server.
use super::{INVALID, Relay, Request, Router, Status, header, one};
use axum::{body::Bytes, routing::get};
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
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

// Only embed the two locally bundled inputs. An end tag inside either would
// let the HTML parser interpret part of the payload as separate markup.
fn viewer(dir: &Path) -> Result<(Bytes, String), Status> {
    let script = load(&dir.join("viewer.js"))?;
    let style = load(&dir.join("studio.css"))?;
    let code = std::str::from_utf8(&script).map_err(|_| INVALID)?;
    let css = std::str::from_utf8(&style).map_err(|_| INVALID)?;
    if code.to_ascii_lowercase().contains("</script")
        || css.to_ascii_lowercase().contains("</style")
    {
        return Err(INVALID);
    }
    let hash = |bytes: &[u8]| STANDARD.encode(Sha256::digest(bytes));
    let policy = format!(
        "default-src 'none'; script-src 'sha256-{}' 'wasm-unsafe-eval'; style-src 'sha256-{}'; img-src data: blob:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-downloads",
        hash(&script),
        hash(&style)
    );
    let body = format!(
        r#"<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PDF partagé</title><style>{css}</style><main id="pdf-root"></main><script>{code}</script></html>"#
    );
    Ok((body.into(), policy))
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
    let (pdf, pdf_policy) = viewer(&dir)?;
    let page_policy = format!("{POLICY}; frame-src http://{}/team-pdf.html", relay.host);
    for (url, bytes, mime, policy) in [
        (
            "/team-axum",
            load(&dir.join("browser.html"))?,
            "text/html; charset=utf-8",
            page_policy,
        ),
        (
            "/browser.css",
            load(&dir.join("browser.css"))?,
            "text/css; charset=utf-8",
            POLICY.into(),
        ),
        (
            "/browser.js",
            load(&dir.join("browser.js"))?,
            "text/javascript; charset=utf-8",
            POLICY.into(),
        ),
        (
            "/team-pdf.html",
            pdf,
            "text/html; charset=utf-8",
            pdf_policy,
        ),
    ] {
        let policy = header::HeaderValue::from_str(&policy).map_err(|_| INVALID)?;
        let host = relay.host.clone();
        routes = routes.route(
            url,
            get(move |req: Request| async move {
                let h = req.headers();
                if req.uri().query().is_some()
                    || req.uri().authority().is_some()
                    || (url == "/team-pdf.html"
                        && (one(h, header::HeaderName::from_static("sec-fetch-dest"))
                            != Some("iframe")
                            || one(h, header::HeaderName::from_static("sec-fetch-site"))
                                != Some("same-origin")))
                    || one(h, header::HOST) != Some(&host)
                    || (h.contains_key(header::ORIGIN)
                        && one(h, header::ORIGIN) != Some(&format!("http://{host}")))
                {
                    return Err(Status::FORBIDDEN);
                }
                Ok((
                    [
                        (header::CONTENT_TYPE, header::HeaderValue::from_static(mime)),
                        (header::CONTENT_SECURITY_POLICY, policy),
                        (
                            header::CACHE_CONTROL,
                            header::HeaderValue::from_static("no-store"),
                        ),
                        (
                            header::X_CONTENT_TYPE_OPTIONS,
                            header::HeaderValue::from_static("nosniff"),
                        ),
                        (
                            header::REFERRER_POLICY,
                            header::HeaderValue::from_static("strict-origin"),
                        ),
                        (
                            header::HeaderName::from_static("cross-origin-resource-policy"),
                            header::HeaderValue::from_static("same-origin"),
                        ),
                    ],
                    bytes,
                ))
            }),
        );
    }
    Ok(routes)
}
