//! Session privilégiée distincte du compagnon. Les films ont leurs propres tickets.
use crate::{FAILURE, LOCKED, Reply, Session, bridge, cast, dispatch, web};
use std::{
    io,
    net::TcpStream,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::Manager;

#[derive(Default)]
pub struct Full {
    pub gate: Mutex<()>,
    server: Mutex<Option<web::Web>>,
    player: Mutex<bridge::WebPlayer>,
    casting: AtomicBool,
}

impl Full {
    fn host(&self) -> Option<String> {
        self.server
            .lock()
            .ok()?
            .as_ref()
            .filter(|s| s.active())
            .map(|s| s.host().to_string())
    }
    pub fn revoke(&self) {
        if let Ok(mut server) = self.server.lock() {
            *server = None
        }
        if let Ok(mut player) = self.player.lock() {
            player.close()
        }
    }
    pub fn finish(&self, app: &tauri::AppHandle) {
        self.revoke();
        if self.casting.swap(false, Ordering::AcqRel) {
            cast::clear(&app.state::<cast::Casting>());
        }
    }
}

#[tauri::command]
pub fn web_active(state: tauri::State<'_, Full>) -> bool {
    state.host().is_some()
}

#[tauri::command]
pub async fn start_web(app: tauri::AppHandle) -> Reply<String> {
    start(app, false).await
}

#[tauri::command]
pub async fn start_remote(app: tauri::AppHandle) -> Reply<String> {
    start(app, true).await
}

async fn start(app: tauri::AppHandle, remote: bool) -> Reply<String> {
    crate::run(move || {
        let full = app.state::<Full>();
        let _gate = full.gate.lock().map_err(|_| FAILURE)?;
        if app
            .state::<Session>()
            .lock()
            .map_err(|_| FAILURE)?
            .is_none()
        {
            return Err(LOCKED.into());
        }
        // Un changement de canal exige un arrêt depuis le bureau.
        if full
            .server
            .lock()
            .map_err(|_| FAILURE)?
            .as_ref()
            .is_some_and(|s| s.active() && s.remote() != remote)
        {
            return Err("Arrêtez la session web en cours.".into());
        }
        full.finish(&app);
        let (web, url) = if remote {
            web::Web::start_remote(app.clone())?
        } else {
            web::Web::start(app.clone())?
        };
        *full.server.lock().map_err(|_| FAILURE)? = Some(web);
        Ok(url)
    })
    .await
}

#[tauri::command]
pub async fn stop_web(app: tauri::AppHandle) -> Reply<()> {
    crate::run(move || {
        let full = app.state::<Full>();
        full.revoke();
        let _gate = full.gate.lock().map_err(|_| FAILURE)?;
        full.finish(&app);
        Ok(())
    })
    .await
}

pub fn web_expired(app: &tauri::AppHandle, host: &str) {
    let full = app.state::<Full>();
    let Ok(_gate) = full.gate.lock() else { return };
    let same = full
        .server
        .lock()
        .is_ok_and(|s| s.as_ref().is_some_and(|s| s.host() == host));
    if same {
        full.finish(app)
    }
}

pub fn web_command(
    app: tauri::AppHandle,
    host: &str,
    command: &str,
    args: serde_json::Value,
) -> Reply<(String, Vec<u8>)> {
    let state = app.state::<Full>();
    // Évite le passage d'une requête en attente à une nouvelle session du coffre.
    let _gate = state.gate.lock().map_err(|_| FAILURE)?;
    if state.host().as_deref() != Some(host) {
        return Err(LOCKED.into());
    }
    if matches!(command, "portable_index" | "portable_part") {
        if state
            .server
            .lock()
            .map_err(|_| FAILURE)?
            .as_ref()
            .is_none_or(|s| s.remote())
        {
            return Err(FAILURE.into());
        }
        let drive = app.state::<Session>();
        let locked = drive.lock().map_err(|_| FAILURE)?;
        let drive = locked.as_ref().ok_or(LOCKED)?;
        if command == "portable_index" {
            return Ok((
                "application/json".into(),
                serde_json::to_vec(&drive.list()).map_err(|_| FAILURE)?,
            ));
        }
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Part {
            id: String,
            start: u64,
            len: usize,
        }
        let Part { id, start, len } = serde_json::from_value(args).map_err(|_| FAILURE)?;
        if !(1..=4 * 1024 * 1024).contains(&len) {
            return Err(FAILURE.into());
        }
        let entry = drive
            .list()
            .into_iter()
            .find(|e| e.id == id && !e.folder)
            .ok_or(FAILURE)?;
        if start
            .checked_add(len as u64)
            .is_none_or(|end| end > entry.size)
        {
            return Err(FAILURE.into());
        }
        let bytes = if entry.copied {
            drive.remote_range(&id, start, len)
        } else {
            drive.range(&id, start, len)
        };
        return Ok((
            "application/octet-stream".into(),
            bytes.map_err(|_| FAILURE)?,
        ));
    }
    if matches!(command, "theme" | "theme_dark" | "theme_light") {
        if args != serde_json::json!({}) {
            return Err(FAILURE.into());
        }
        let dir = app.path().app_config_dir().map_err(|_| FAILURE)?;
        let file = dir.join("full-web-theme");
        let dark = if command == "theme" {
            std::fs::symlink_metadata(&file).is_ok_and(|m| m.is_file() && m.len() == 4)
                && std::fs::read(&file).is_ok_and(|d| d == b"dark")
        } else {
            use std::io::Write;
            std::fs::create_dir_all(&dir).map_err(|_| FAILURE)?;
            let mut temp = tempfile::NamedTempFile::new_in(&dir).map_err(|_| FAILURE)?;
            let dark = command == "theme_dark";
            temp.write_all(if dark { b"dark" } else { b"light" })
                .map_err(|_| FAILURE)?;
            temp.persist(file).map_err(|_| FAILURE)?;
            dark
        };
        return Ok((
            "application/json".into(),
            serde_json::to_vec(if dark { "dark" } else { "light" }).map_err(|_| FAILURE)?,
        ));
    }
    let stopping = command == "cast_control" && args["action"] == "stop";
    let result = tauri::async_runtime::block_on(dispatch::invoke(app.clone(), command, args))?;
    if command == "cast_start" {
        state.casting.store(true, Ordering::Release)
    }
    if stopping || command == "disconnect_s3" {
        state.casting.store(false, Ordering::Release)
    }
    Ok(result)
}

pub async fn web_open(
    app: tauri::AppHandle,
    id: String,
    remote: bool,
    name: Option<String>,
) -> Reply<String> {
    crate::run(move || {
        let state = app.state::<Full>();
        let host = state.host().ok_or(LOCKED)?;
        let session = app.state::<Session>().inner().clone();
        state
            .player
            .lock()
            .map_err(|_| FAILURE)?
            .open(session, id, remote, name, host)
    })
    .await
}
pub fn web_close(app: tauri::AppHandle) -> Reply<()> {
    app.state::<Full>()
        .player
        .lock()
        .map_err(|_| FAILURE)?
        .close();
    Ok(())
}
pub fn web_media(
    app: &tauri::AppHandle,
    client: TcpStream,
    raw: &[u8],
    host: &str,
) -> io::Result<()> {
    let state = app.state::<Full>();
    if state.host().as_deref() != Some(host) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    bridge::serve_web(&state.player, client, raw, host)
}
