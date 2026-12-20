mod background;
mod bridge;
mod cast;
mod cli;
mod companion;
mod destinations;
mod dispatch;
mod drive;
#[path = "../../windows/src/server.rs"]
mod portable_server;
mod web;
mod web_session;
use web_session::{web_close, web_command, web_expired, web_media, web_open};
mod cover_index;
mod export;
mod journal;
mod keyring;
mod launch;
mod local_state;
mod metadata;
mod mpris;
mod pdf;
mod picker;
mod portable_window;
mod probe;
mod protocol;
mod providers;
mod recovery;
mod settings;
mod subtitles;
mod tracks;
mod window;

use drive::{Drive, EntryView};
use std::{
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::Manager;
type Companion = Mutex<Option<companion::Server>>;
type Playback = Mutex<Option<bridge::Bridge>>;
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
async fn share(app: tauri::AppHandle, request: drive::ShareRequest) -> Reply<drive::ShareReply> {
    run(move ||{
        let state=app.state::<Session>();
        let mut session=state.lock().map_err(|_|FAILURE)?;
        session.as_mut().ok_or(LOCKED)?.share(request)
            .map_err(|_|"Partage non confirmé. Vérifiez la destination, les droits et les empreintes puis actualisez l’espace.".to_owned())
    }).await
}

#[tauri::command]
async fn unlock(app: tauri::AppHandle) -> Reply<Vec<EntryView>> {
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
        Ok(session.as_ref().ok_or(LOCKED)?.views())
    })
    .await
}

#[tauri::command]
async fn lock(app: tauri::AppHandle) -> Reply<()> {
    run(move || {
        let web = app.state::<web_session::Full>();
        web.revoke();
        let _gate = web.gate.lock().map_err(|_| FAILURE)?;
        web.finish(&app);
        let playback = app.state::<Playback>();
        let mut current = playback.lock().map_err(|_| FAILURE)?;
        *current = None;
        let companion = app.state::<Companion>();
        let mut server = companion.lock().map_err(|_| FAILURE)?;
        *server = None;
        cast::clear(&app.state::<cast::Casting>());
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        *session = None;
        app.state::<metadata::Metadata>()
            .lock()
            .map_err(|_| FAILURE)?
            .clear();
        providers::clear();
        settings::clear();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn list(app: tauri::AppHandle) -> Reply<Vec<EntryView>> {
    run(move || {
        Ok(app
            .state::<Session>()
            .lock()
            .map_err(|_| FAILURE)?
            .as_ref()
            .ok_or(LOCKED)?
            .views())
    })
    .await
}

#[tauri::command]
async fn mkdir(app: tauri::AppHandle, parent: String, name: String) -> Reply<Vec<EntryView>> {
    run(move || {
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        drive
            .mkdir(&parent, &name)
            .map_err(|_| "Création impossible. Vérifiez le nom et le dossier.")?;
        Ok(drive.views())
    })
    .await
}

fn validate_destination(destination: Option<&str>) -> Reply<()> {
    match destination {
        Some(id) => {
            destinations::config(id).map_err(|_| "Destination S3 indisponible")?;
        }
        None if !destinations::list()
            .map_err(|_| "Configuration S3 invalide")?
            .is_empty() =>
        {
            return Err("Choisissez une destination S3".into());
        }
        None => (),
    }
    Ok(())
}

#[tauri::command]
async fn import_file(
    app: tauri::AppHandle,
    parent: String,
    destination: Option<String>,
) -> Reply<drive::ImportReport> {
    run(move || {
        let state = app.state::<Session>();
        if state.lock().map_err(|_| FAILURE)?.is_none() {
            return Err(LOCKED.into());
        }
        validate_destination(destination.as_deref())?;
        let paths = picker::select(&app)?;
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        if !paths.is_empty() {
            validate_destination(destination.as_deref())?;
        }
        drive
            .import_batch(&parent, &paths, destination.as_deref())
            .map_err(|_| {
                "Import impossible. Vérifiez le dossier, la destination et les droits de lecture."
                    .into()
            })
    })
    .await
}

#[tauri::command]
async fn retry_import(app: tauri::AppHandle, id: String) -> Reply<Vec<EntryView>> {
    run(move || {
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        drive
            .retry_import(&id)
            .map_err(|_| "Nouvel envoi impossible. Vérifiez la destination et la connexion.")?;
        Ok(drive.views())
    })
    .await
}

#[tauri::command]
async fn export_file(app: tauri::AppHandle, id: String, remote: bool) -> Reply<bool> {
    run(move || {
        let state = app.state::<Session>();
        if state.lock().map_err(|_| FAILURE)?.is_none() {
            return Err(LOCKED.into());
        }
        let result = Command::new("/usr/bin/zenity")
            .args(["--file-selection", "--save", "--title=Exporter un fichier"])
            .output()
            .map_err(|_| "Sélecteur de fichiers indisponible")?;
        let session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_ref().ok_or(LOCKED)?;
        if result.status.code() == Some(1) {
            return Ok(false);
        }
        if !result.status.success() {
            return Err("Échec du sélecteur de fichiers".into());
        }
        let raw = String::from_utf8(result.stdout).map_err(|_| "Nom de fichier incompatible")?;
        let target = PathBuf::from(raw.strip_suffix('\n').ok_or(FAILURE)?);
        drive.export(&id, remote, &target).map_err(
            |_| "Export impossible. Vérifiez la source et choisissez un nouveau fichier.",
        )?;
        Ok(true)
    })
    .await
}

#[tauri::command]
async fn connect_s3(app: tauri::AppHandle, file: bool) -> Reply<Option<String>> {
    run(move || settings::connect(&app, file)).await
}

#[tauri::command]
async fn disconnect_s3(app: tauri::AppHandle, id: String) -> Reply<()> {
    run(move || {
        let playback = app.state::<Playback>();
        let mut current = playback.lock().map_err(|_| FAILURE)?;
        let companion = app.state::<Companion>();
        let mut server = companion.lock().map_err(|_| FAILURE)?;
        {
            let state = app.state::<Session>();
            let session = state.lock().map_err(|_| FAILURE)?;
            session.as_ref().ok_or(LOCKED)?;
            destinations::disconnect(&id).map_err(|_| "Déconnexion impossible")?;
        }
        web_close(app.clone())?;
        *current = None;
        *server = None;
        cast::clear(&app.state::<cast::Casting>());
        Ok(())
    })
    .await
}

#[tauri::command]
async fn s3_destinations(app: tauri::AppHandle) -> Reply<Vec<destinations::Destination>> {
    run(move || {
        let state = app.state::<Session>();
        let session = state.lock().map_err(|_| FAILURE)?;
        session.as_ref().ok_or(LOCKED)?;
        destinations::list().map_err(|_| "Configuration S3 invalide".to_string())
    })
    .await
}

#[tauri::command]
async fn copy_s3(app: tauri::AppHandle, id: String, destination: String) -> Reply<Vec<EntryView>> {
    run(move || {
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        drive
            .copy_s3(&id, &destination)
            .map_err(|_| "Copie S3 impossible")?;
        Ok(drive.views())
    })
    .await
}

const PREVIEW_LIMIT: u64 = 8 * 1024 * 1024;

fn media_type(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "wav" => Some("audio/wav"),
        "mp3" => Some("audio/mpeg"),
        "ogg" | "oga" | "opus" => Some("audio/ogg"),
        "flac" => Some("audio/flac"),
        "m4a" => Some("audio/mp4"),
        "aac" => Some("audio/aac"),
        "mkv" => Some("video/x-matroska"),
        "webm" => Some("video/webm"),
        "mp4" | "m4v" => Some("video/mp4"),
        "ogv" => Some("video/ogg"),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Preview {
    Media,
    Image,
    Text,
    Office,
    Pdf,
}

fn allowed(name: &str, size: u64, pdf: bool) -> Option<Preview> {
    let (kind, max) = match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" => (Preview::Image, 16 << 20),
        "txt" | "md" | "csv" | "log" | "json" => (Preview::Text, 2 << 20),
        "docx" | "pptx" | "xlsx" | "odt" | "ods" | "odp" => (Preview::Office, 16 << 20),
        "pdf" => (Preview::Pdf, 16 << 20),
        _ if media_type(name).is_some() => (Preview::Media, PREVIEW_LIMIT),
        _ => return None,
    };
    (size <= max && (size > 0 || kind == Preview::Text) && (kind == Preview::Pdf) == pdf)
        .then_some(kind)
}

fn shared_format(name: &str, size: u64) -> Option<Preview> {
    if media_type(name).is_some() {
        return (1..=50_u64 << 30).contains(&size).then_some(Preview::Media);
    }
    allowed(name, size, false)
        .or_else(|| allowed(name, size, true))
        .filter(|kind| matches!(kind, Preview::Image | Preview::Text | Preview::Pdf))
}

fn shared_preview(name: &str, page: u32, size: u64, reader: impl std::io::Read) -> Reply<Vec<u8>> {
    use std::io::Read;
    let kind = shared_format(name, size).ok_or("Format partagé incompatible")?;
    if kind == Preview::Media || (kind == Preview::Pdf) != (page > 0) {
        return Err("Aperçu incompatible".into());
    }
    let mut bytes = Vec::with_capacity(size as usize + 1);
    reader
        .take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| FAILURE)?;
    if bytes.len() as u64 != size {
        return Err(FAILURE.into());
    }
    match kind {
        Preview::Pdf => pdf::render(bytes, page).map_err(|_| "Rendu PDF impossible".into()),
        Preview::Text if std::str::from_utf8(&bytes).is_err() => Err("Texte UTF-8 invalide".into()),
        _ => Ok(bytes),
    }
}

#[tauri::command]
async fn preview_shared(
    app: tauri::AppHandle,
    id: String,
    name: String,
    page: u32,
) -> Reply<tauri::ipc::Response> {
    run(move || {
        let state = app.state::<Session>();
        let mut session = state.lock().map_err(|_| FAILURE)?;
        let drive = session.as_mut().ok_or(LOCKED)?;
        let (size, reader) = drive
            .shared_reader(&id, &name)
            .map_err(|_| "Lecture partagée impossible")?;
        shared_preview(&name, page, size, reader).map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn open_shared(app: tauri::AppHandle, id: String, name: String) -> Reply<String> {
    run(move || {
        let playback = app.state::<Playback>();
        let mut current = playback.lock().map_err(|_| FAILURE)?;
        *current = None;
        let (bridge, url) =
            bridge::Bridge::open_shared(app.state::<Session>().inner().clone(), &id, &name)?;
        *current = Some(bridge);
        Ok(url)
    })
    .await
}

fn preview(state: &Session, id: &str, remote: bool) -> Reply<Vec<u8>> {
    read_preview(state, id, remote, false)
}

fn read_preview(state: &Session, id: &str, remote: bool, pdf: bool) -> Reply<Vec<u8>> {
    let session = state.lock().map_err(|_| FAILURE)?;
    let drive = session.as_ref().ok_or(LOCKED)?;
    let entry = drive
        .list()
        .into_iter()
        .find(|e| !e.folder && e.id == id)
        .ok_or("Fichier introuvable")?;
    let kind = allowed(&entry.name, entry.size, pdf)
        .ok_or("Format ou taille incompatible avec l’aperçu")?;
    if remote && !entry.copied {
        return Err("Copie S3 indisponible".into());
    }
    let bytes = if entry.copied {
        if entry.size <= PREVIEW_LIMIT {
            drive
                .remote_range(id, 0, entry.size as usize)
                .map_err(|_| "Lecture S3 impossible")?
        } else {
            use std::io::Read;
            let reader = drive
                .remote_reader(id)
                .map_err(|_| "Lecture S3 impossible")?;
            let mut data = Vec::with_capacity(entry.size as usize + 1);
            reader
                .take(entry.size + 1)
                .read_to_end(&mut data)
                .map_err(|_| "Lecture S3 impossible")?;
            data
        }
    } else {
        let mut data = drive
            .range(id, 0, entry.size.min(PREVIEW_LIMIT) as usize)
            .map_err(|_| FAILURE)?;
        if entry.size > PREVIEW_LIMIT {
            data.extend(
                drive
                    .range(id, PREVIEW_LIMIT, (entry.size - PREVIEW_LIMIT) as usize)
                    .map_err(|_| FAILURE)?,
            );
        }
        data
    };
    if bytes.len() as u64 != entry.size {
        return Err(FAILURE.into());
    }
    if kind == Preview::Office {
        let format = entry
            .name
            .rsplit_once('.')
            .ok_or(FAILURE)?
            .1
            .to_ascii_lowercase();
        return pdf::office(bytes, &format).map_err(|_| "Document illisible ou protégé".into());
    }
    if kind == Preview::Text && std::str::from_utf8(&bytes).is_err() {
        return Err("Texte UTF-8 invalide".into());
    }
    Ok(bytes)
}

#[tauri::command]
async fn pdf_page(
    app: tauri::AppHandle,
    id: String,
    remote: bool,
    page: u32,
) -> Reply<tauri::ipc::Response> {
    run(move || {
        let bytes = read_preview(&app.state::<Session>(), &id, remote, true)?;
        let rendered = pdf::render(bytes, page).map_err(|_| "Rendu PDF impossible")?;
        if app
            .state::<Session>()
            .lock()
            .map_err(|_| FAILURE)?
            .is_none()
        {
            return Err(LOCKED.into());
        }
        Ok(tauri::ipc::Response::new(rendered))
    })
    .await
}

#[tauri::command]
async fn audio_track(app: tauri::AppHandle, id: String, index: u32) -> Reply<tauri::ipc::Response> {
    run(move || {
        tracks::audio(&app.state::<Session>(), &id, index, false).map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn subtitle_track(
    app: tauri::AppHandle,
    id: String,
    index: Option<u32>,
    external: Option<String>,
) -> Reply<tauri::ipc::Response> {
    run(move || {
        let session = app.state::<Session>();
        let bytes = match (index, external) {
            (Some(i), None) => subtitles::normalize(&tracks::subtitle(&session, &id, i, false)?)?,
            (None, Some(file)) => subtitles::external(&session, &file, false)?,
            _ => return Err("Choix de piste invalide.".into()),
        };
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}

#[tauri::command]
async fn track_window(
    app: tauri::AppHandle,
    id: String,
    index: u32,
    start: u32,
    subtitle: bool,
) -> Reply<tauri::ipc::Response> {
    run(move || {
        window::read(&app.state::<Session>(), id, index, start, subtitle, false)
            .map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn preview_video(
    app: tauri::AppHandle,
    id: String,
    remote: bool,
) -> Reply<tauri::ipc::Response> {
    run(move || preview(&app.state::<Session>(), &id, remote).map(tauri::ipc::Response::new)).await
}

#[tauri::command]
async fn open_video(app: tauri::AppHandle, id: String, remote: bool) -> Reply<String> {
    run(move || {
        let playback = app.state::<Playback>();
        let mut current = playback.lock().map_err(|_| FAILURE)?;
        *current = None;
        let session = app.state::<Session>().inner().clone();
        let (bridge, url) = if remote {
            bridge::Bridge::open_remote(session, id)?
        } else {
            bridge::Bridge::open(session, id)?
        };
        *current = Some(bridge);
        Ok(url)
    })
    .await
}

#[tauri::command]
async fn close_video(app: tauri::AppHandle) -> Reply<()> {
    run(move || {
        *app.state::<Playback>().lock().map_err(|_| FAILURE)? = None;
        Ok(())
    })
    .await
}

#[tauri::command]
async fn start_companion(app: tauri::AppHandle) -> Reply<String> {
    run(move || {
        let state = app.state::<Companion>();
        let mut current = state.lock().map_err(|_| FAILURE)?;
        *current = None;
        let session = app.state::<Session>().inner().clone();
        if session.lock().map_err(|_| FAILURE)?.is_none() {
            return Err(LOCKED.into());
        }
        let (server, url) =
            companion::Server::start(session, app.path().app_config_dir().map_err(|_| FAILURE)?)
                .map_err(|_| FAILURE)?;
        *current = Some(server);
        Ok(url)
    })
    .await
}

#[tauri::command]
fn companion_active(state: tauri::State<'_, Companion>) -> Reply<bool> {
    let current = state.try_lock().map_err(|_| FAILURE)?;
    Ok(current.as_ref().is_some_and(companion::Server::active))
}

#[tauri::command]
async fn stop_companion(app: tauri::AppHandle) -> Reply<()> {
    run(move || {
        *app.state::<Companion>().lock().map_err(|_| FAILURE)? = None;
        Ok(())
    })
    .await
}

fn local_player(label: &str, url: &str) -> bool {
    cfg!(target_os = "linux")
        && label == "main"
        && matches!(url, "tauri://localhost/" | "tauri://localhost/index.html")
}

#[tauri::command]
async fn player_fullscreen(window: tauri::WebviewWindow, enabled: bool) -> Reply<()> {
    let url = window.url().map_err(|_| FAILURE)?;
    if !local_player(window.label(), url.as_str()) {
        return Err(FAILURE.into());
    }
    window.set_fullscreen(enabled).map_err(|_| FAILURE.into())
}

#[test]
fn fullscreen_is_local_only() {
    for url in ["tauri://localhost/", "tauri://localhost/index.html"] {
        assert_eq!(local_player("main", url), cfg!(target_os = "linux"));
        assert!(!local_player("other", url));
    }
    for url in [
        "https://localhost/",
        "http://127.0.0.1:1420/",
        "tauri://localhost.evil/",
        "tauri://localhost/portable/",
        "tauri://localhost/#link",
    ] {
        assert!(!local_player("main", url));
    }
}

#[tauri::command]
async fn open_portable(app: tauri::AppHandle) -> Reply<()> {
    run(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(portable_window::open());
        })
        .map_err(|_| FAILURE)?;
        rx.recv().map_err(|_| FAILURE)?
    })
    .await
}

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if launch::drive(&args) {
        if portable_window::standalone(args.last().is_some_and(|s| s == "guuu://open")).is_err() {
            eprintln!("Ouverture de GUUU impossible.");
            std::process::exit(1);
        }
        return;
    }
    if !args.is_empty() {
        if let Err(message) = cli::dispatch(args.into_iter()) {
            eprintln!("{message}");
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "linux")]
            {
                use webkit2gtk::{SettingsExt, WebViewExt};
                let main = app.get_webview_window("main").ok_or(FAILURE)?;
                main.with_webview(|webview| {
                    if let Some(settings) = WebViewExt::settings(&webview.inner()) {
                        settings.set_enable_fullscreen(false);
                    }
                })?;
            }
            Ok(())
        })
        .manage(Session::default())
        .manage(web_session::Full::default())
        .manage(metadata::Metadata::default())
        .manage(Playback::default())
        .manage(cast::Casting::default())
        .manage(Companion::default())
        .invoke_handler(tauri::generate_handler![
            open_portable,
            player_fullscreen,
            background::background_start,
            background::background_control,
            background::background_status,
            metadata::probe_metadata,
            metadata::search_metadata,
            metadata::attach_metadata,
            cast::cast_discover,
            cast::cast_start,
            cast::cast_control,
            cast::cast_status,
            web_session::web_active,
            web_session::start_web,
            web_session::stop_web,
            start_companion,
            stop_companion,
            companion_active,
            unlock,
            share,
            list,
            lock,
            mkdir,
            import_file,
            retry_import,
            export_file,
            connect_s3,
            disconnect_s3,
            s3_destinations,
            copy_s3,
            audio_track,
            subtitle_track,
            track_window,
            preview_video,
            pdf_page,
            open_video,
            open_shared,
            preview_shared,
            close_video
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<web_session::Full>().revoke();
                settings::clear();
                let casting = window.state::<cast::Casting>().inner().clone();
                std::thread::spawn(move || cast::clear(&casting));
                if let Ok(mut current) = window.state::<Playback>().lock() {
                    *current = None;
                }
                if let Ok(mut server) = window.state::<Companion>().lock() {
                    *server = None;
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Démarrage de GUUU impossible");
}

#[test]
fn locked_preview_and_media() {
    let session = Session::default();
    let id = "e".repeat(64);
    assert_eq!(preview(&session, &id, false).unwrap_err(), LOCKED);
    assert_eq!(preview(&session, &id, true).unwrap_err(), LOCKED);
    assert!(
        matches!(bridge::Bridge::open_remote(session.clone(),id.clone()),Err(message) if message==LOCKED)
    );
    assert!(matches!(bridge::Bridge::open(session,id),Err(message) if message==LOCKED));
}

#[test]
fn video_allowlist() {
    assert_eq!(media_type("exemple.MP4"), Some("video/mp4"));
    assert_eq!(media_type("exemple.mp4.html"), None);
    assert_eq!(media_type("webm"), None);
}

#[test]
fn preview_limits_and_separation() {
    for name in [
        "x.wav", "x.mp3", "x.ogg", "x.oga", "x.opus", "x.flac", "x.m4a", "x.aac", "x.WEBM",
    ] {
        assert!(allowed(name, 8 << 20, false) == Some(Preview::Media));
        assert!(allowed(name, (8 << 20) + 1, false).is_none());
    }
    for name in ["x.svg", "x.HTML", "x.txt.html", "x.pdf"] {
        assert!(allowed(name, 10, false).is_none());
    }
    for name in ["x.docx", "x.PPTX", "x.xlsx", "x.odt", "x.ods", "x.odp"] {
        assert!(allowed(name, 16 << 20, false) == Some(Preview::Office));
        assert!(allowed(name, (16 << 20) + 1, false).is_none());
        assert!(allowed(name, 1, true).is_none());
    }
    assert!(allowed("x.PDF", 16 << 20, true) == Some(Preview::Pdf));
    assert!(allowed("x.txt", 1, true).is_none());
    assert!(allowed("x.JPG", 16 << 20, false) == Some(Preview::Image));
    assert!(allowed("x.png", (16 << 20) + 1, false).is_none());
    assert!(allowed("x.md", 2 << 20, false) == Some(Preview::Text));
    assert!(allowed("x.csv", (2 << 20) + 1, false).is_none());
}

#[test]
fn shared_formats_and_eof() {
    assert!(shared_format("x.mp4", 50_u64 << 30) == Some(Preview::Media));
    assert!(shared_format("x.wav", (50_u64 << 30) + 1).is_none());
    assert!(shared_format("x.docx", 2).is_none());
    assert!(shared_format("x.pdf", 16 << 20) == Some(Preview::Pdf));
    assert!(shared_format("x.png", (16 << 20) + 1).is_none());
    assert!(shared_format("x.txt", (2 << 20) + 1).is_none());
    assert_eq!(shared_preview("x.txt", 0, 2, &b"ok"[..]).unwrap(), b"ok");
    for (name, page, len) in [
        ("x.txt", 0, 1),
        ("x.txt", 0, 3),
        ("x.txt", 1, 2),
        ("x.pdf", 0, 2),
        ("x.mp3", 0, 2),
    ] {
        assert!(shared_preview(name, page, len, &b"ok"[..]).is_err());
    }
    assert!(shared_preview("x.md", 0, 1, &[255][..]).is_err());
}
