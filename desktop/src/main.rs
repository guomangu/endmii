mod drive;

use drive::{Drive, Entry};
use std::{
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{
    Manager,
    http::{Method, Request, Response},
};

type Session = Arc<Mutex<Option<Drive>>>;
type Reply<T> = Result<T, String>;
const LOCKED: &str = "Espace verrouillé";
const FAILURE: &str = "Opération locale impossible";

async fn run<T: Send + 'static>(work: impl FnOnce() -> Reply<T> + Send + 'static) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| FAILURE.to_owned())?
}

#[tauri::command]
async fn unlock(app: tauri::AppHandle) -> Reply<Vec<Entry>> {
    run(move || {
        let root = app.path().app_local_data_dir().map_err(|_| FAILURE)?;
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        if session.is_none() {
            *session = Some(
                Drive::unlock(&root)
                    .map_err(|_| "Déverrouillage impossible. Vérifiez le trousseau système.")?,
            );
        }
        Ok(session.as_ref().ok_or(LOCKED)?.list())
    })
    .await
}

#[tauri::command]
async fn lock(app: tauri::AppHandle) -> Reply<()> {
    run(move || {
        *app.state::<Session>().lock().map_err(|_| FAILURE)? = None;
        Ok(())
    })
    .await
}

#[tauri::command]
async fn list(app: tauri::AppHandle) -> Reply<Vec<Entry>> {
    run(move || {
        Ok(app
            .state::<Session>()
            .lock()
            .map_err(|_| FAILURE)?
            .as_ref()
            .ok_or(LOCKED)?
            .list())
    })
    .await
}

#[tauri::command]
async fn mkdir(app: tauri::AppHandle, parent: String, name: String) -> Reply<Vec<Entry>> {
    run(move || {
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        drive
            .mkdir(&parent, &name)
            .map_err(|_| "Création impossible. Vérifiez le nom et le dossier.")?;
        Ok(drive.list())
    })
    .await
}

#[tauri::command]
async fn import_file(app: tauri::AppHandle, parent: String) -> Reply<Vec<Entry>> {
    run(move || {
        let state = app.state::<Session>();
        if state.lock().map_err(|_| FAILURE)?.is_none() {
            return Err(LOCKED.into());
        }
        let result = Command::new("/usr/bin/zenity")
            .args(["--file-selection", "--title=Importer dans GUUU"])
            .output()
            .map_err(|_| "Sélecteur de fichiers indisponible")?;
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        if result.status.code() == Some(1) {
            return Ok(drive.list());
        }
        if !result.status.success() {
            return Err("Échec du sélecteur de fichiers".into());
        }
        let raw = String::from_utf8(result.stdout).map_err(|_| "Nom de fichier incompatible")?;
        let path = PathBuf::from(raw.strip_suffix('\n').ok_or(FAILURE)?);
        if !path.is_absolute() || !path.is_file() {
            return Err("Fichier indisponible".into());
        }
        drive.import(&parent, &path).map_err(
            |_| "Import impossible. Vérifiez la taille, le nom et les droits de lecture.",
        )?;
        Ok(drive.list())
    })
    .await
}

const PREVIEW_LIMIT: u64 = 8 * 1024 * 1024;

fn video_type(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "webm" => Some("video/webm"),
        "mp4" | "m4v" => Some("video/mp4"),
        "ogv" => Some("video/ogg"),
        _ => None,
    }
}

fn preview(state: &Session, id: &str) -> Reply<Vec<u8>> {
    let session = state.lock().map_err(|_| FAILURE)?;
    let drive = session.as_ref().ok_or(LOCKED)?;
    let entry = drive
        .list()
        .into_iter()
        .find(|e| !e.folder && e.id == id)
        .ok_or("Vidéo introuvable")?;
    if video_type(&entry.name).is_none() || !(1..=PREVIEW_LIMIT).contains(&entry.size) {
        return Err("Format ou taille incompatible avec l’aperçu".into());
    }
    let bytes = drive
        .range(id, 0, entry.size as usize)
        .map_err(|_| FAILURE)?;
    if bytes.len() as u64 != entry.size {
        return Err(FAILURE.into());
    }
    Ok(bytes)
}

#[tauri::command]
async fn preview_video(app: tauri::AppHandle, id: String) -> Reply<tauri::ipc::Response> {
    run(move || preview(&app.state::<Session>(), &id).map(tauri::ipc::Response::new)).await
}

const CHUNK: u64 = 2 * 1024 * 1024;

fn range(header: &str, total: u64) -> Option<(u64, u64)> {
    let (a, b) = header.strip_prefix("bytes=")?.split_once('-')?;
    if total == 0 || !a.bytes().chain(b.bytes()).all(|n| n.is_ascii_digit()) {
        return None;
    }
    let (start, end) = if a.is_empty() {
        let suffix = b.parse::<u64>().ok()?;
        if suffix > CHUNK {
            return None;
        }
        (total.saturating_sub(suffix), total - 1)
    } else {
        let start = a.parse::<u64>().ok()?;
        let end = if b.is_empty() {
            total - 1
        } else {
            b.parse::<u64>().ok()?.min(total - 1)
        };
        (start, end.min(start.saturating_add(CHUNK - 1)))
    };
    (start <= end).then_some((start, end))
}

fn media(state: &Session, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let reply = |code: u16| {
        Response::builder()
            .status(code)
            .header("Cache-Control", "no-store")
            .header("Access-Control-Allow-Origin", "tauri://localhost")
            .header(
                "Access-Control-Expose-Headers",
                "Content-Range, Accept-Ranges",
            )
            .header("X-Content-Type-Options", "nosniff")
    };
    let error = |code| reply(code).body(Vec::new()).unwrap();
    if req.uri().authority().map(|s| s.as_str()) != Some("localhost") || req.uri().query().is_some()
    {
        return error(403);
    }
    if let Some(origin) = req.headers().get("origin")
        && origin != "tauri://localhost"
    {
        return error(403);
    }
    if req.method() != Method::HEAD && req.method() != Method::GET {
        return error(405);
    }
    let Some(id) = req.uri().path().strip_prefix('/') else {
        return error(404);
    };
    if id.len() != 64
        || !id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return error(404);
    }
    let Ok(session) = state.lock() else {
        return error(500);
    };
    let Some(drive) = session.as_ref() else {
        return error(403);
    };
    let Some(entry) = drive.list().into_iter().find(|e| !e.folder && e.id == id) else {
        return error(404);
    };
    let Some(mime) = video_type(&entry.name) else {
        return error(415);
    };
    let total = entry.size;
    let invalid = || {
        reply(416)
            .header("Content-Range", format!("bytes */{total}"))
            .body(Vec::new())
            .unwrap()
    };
    let (builder, start, len) =
        if req.method() == Method::HEAD || !req.headers().contains_key("range") {
            if req.method() == Method::GET && total > CHUNK {
                return invalid();
            }
            (reply(200), 0, total)
        } else {
            let mut headers = req.headers().get_all("range").iter();
            let Some((start, end)) = headers
                .next()
                .and_then(|v| v.to_str().ok())
                .and_then(|v| range(v, total))
            else {
                return invalid();
            };
            if headers.next().is_some() {
                return invalid();
            }
            (
                reply(206).header("Content-Range", format!("bytes {start}-{end}/{total}")),
                start,
                end - start + 1,
            )
        };
    let body = if req.method() == Method::HEAD || len == 0 {
        Vec::new()
    } else {
        match drive.range(id, start, len as usize) {
            Ok(bytes) if bytes.len() == len as usize => bytes,
            _ => return error(500),
        }
    };
    builder
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes")
        .header("Content-Length", len)
        .body(body)
        .unwrap()
}

fn main() {
    let session: Session = Arc::default();
    tauri::Builder::default()
        .manage(session.clone())
        .invoke_handler(tauri::generate_handler![
            unlock,
            list,
            lock,
            mkdir,
            import_file,
            preview_video
        ])
        .register_asynchronous_uri_scheme_protocol("guuu-media", move |ctx, request, responder| {
            if ctx.webview_label() != "main" {
                responder.respond(
                    Response::builder()
                        .status(403)
                        .body(Vec::<u8>::new())
                        .unwrap(),
                );
                return;
            }
            let state = session.clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(media(&state, request)));
        })
        .run(tauri::generate_context!())
        .expect("Démarrage de GUUU impossible");
}

#[test]
fn single_range() {
    assert_eq!(range("bytes=7-", 10), Some((7, 9)));
    assert_eq!(range("bytes=-3", 10), Some((7, 9)));
    assert_eq!(range("bytes=0-", CHUNK + 100), Some((0, CHUNK - 1)));
    for bad in [
        "bytes=10-",
        "bytes=1-0",
        "bytes=-0",
        "bytes=0-1,4-5",
        "bytes=+-1",
    ] {
        assert_eq!(range(bad, 10), None);
    }
}

#[test]
fn locked_preview_and_media() {
    let session: Session = Arc::default();
    let id = "e".repeat(64);
    assert_eq!(preview(&session, &id).unwrap_err(), LOCKED);
    for method in ["GET", "HEAD"] {
        let req = Request::builder()
            .method(method)
            .uri(format!("guuu-media://localhost/{id}"))
            .header("range", "bytes=0-1")
            .body(Vec::new())
            .unwrap();
        let reply = media(&session, req);
        assert_eq!(reply.status(), 403);
        assert!(reply.body().is_empty());
        assert_eq!(reply.headers()["cache-control"], "no-store");
    }
}

#[test]
fn video_allowlist() {
    assert_eq!(video_type("exemple.MP4"), Some("video/mp4"));
    assert_eq!(video_type("exemple.mp4.html"), None);
    assert_eq!(video_type("webm"), None);
}
