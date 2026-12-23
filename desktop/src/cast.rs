//! Seul Rust associe la sélection publique aux paramètres réseau du récepteur.
use crate::{
    FAILURE, LOCKED, Reply, Session,
    bridge::{Bridge, Deadline},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    io::{Read, Seek},
    net::Ipv4Addr,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};
use tauri::Manager;

const FAILED: &str =
    "Diffusion impossible. Vérifiez le récepteur, sa compatibilité et le réseau privé.";
#[cfg(test)]
fn duration(minutes: Option<u16>) -> Reply<Duration> {
    match minutes.unwrap_or(30) {
        30 => Ok(Duration::from_secs(1800)),
        180 => Ok(Duration::from_secs(10800)),
        720 => Ok(Duration::from_secs(43200)),
        _ => Err("Durée non autorisée.".into()),
    }
}
const MAX: u64 = 128 * 1024;

#[derive(Clone, Serialize)]
pub struct Choice {
    id: String,
    name: String,
    protocol: String,
}

struct Device {
    public: Choice,
    address: Ipv4Addr,
    private: Value,
}
struct Stream {
    target: Value,
    deadline: Deadline,
    #[cfg(test)]
    generation: Arc<()>,
    paused: bool,
    player: crate::mpris::Player,
    _keep_timer: mpsc::SyncSender<String>,
    inhibitor: Option<std::process::ChildStdin>,
    bridge: Bridge,
}

type SendFrame = (String, mpsc::SyncSender<()>);
struct Secure {
    id: String,
    tx: Option<mpsc::SyncSender<SendFrame>>,
    child: std::process::Child,
}
impl Drop for Secure {
    fn drop(&mut self) {
        self.tx.take();
        // Closing stdin asks the controller to quit the TV application.
        for _ in 0..20 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn app_id() -> Option<String> {
    let source = std::env::var("GUUU_CAST_APP_ID")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/guuu/cast-app-id").ok())?;
    let id = source.trim();
    (id.len() == 8
        && id.bytes().all(|c| c.is_ascii_hexdigit())
        && !id.eq_ignore_ascii_case("CC1AD845"))
    .then(|| id.to_ascii_uppercase())
}

fn secure(
    state: &Casting,
    op: &str,
    payload: &Value,
    deliver: impl Fn(String, Value) + Send + 'static,
) -> Reply<Value> {
    use std::io::{BufRead, BufReader, Write};
    let id = payload["id"].as_str().ok_or(FAILED)?;
    if id.len() != 36
        || !id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
    {
        return Err(FAILED.into());
    }
    let mut cast = state.lock().map_err(|_| FAILURE)?;
    if op == "secure-close" {
        if cast.secure.as_ref().is_some_and(|s| s.id == id) {
            cast.secure = None;
        }
        return Ok(json!(true));
    }
    if op == "secure-send" {
        let session = cast.secure.as_ref().filter(|s| s.id == id).ok_or(FAILED)?;
        let msg = &payload["message"];
        if msg["id"] != id || !matches!(msg["type"].as_str(), Some("hello" | "packet")) {
            return Err(FAILED.into());
        }
        let line = msg.to_string();
        if line.len() > 60000 {
            return Err(FAILED.into());
        }
        let (ack, done) = mpsc::sync_channel(1);
        session
            .tx
            .as_ref()
            .ok_or(FAILED)?
            .try_send((line, ack))
            .map_err(|_| FAILED)?;
        done.recv_timeout(Duration::from_secs(5))
            .map_err(|_| FAILED)?;
        return Ok(json!(true));
    }
    let app = app_id().ok_or(
        "Configurez GUUU_CAST_APP_ID ou /etc/guuu/cast-app-id pour la diffusion sécurisée.",
    )?;
    let route = payload["route"].as_str().ok_or(FAILED)?;
    if cast
        .discovered
        .is_none_or(|t| t.elapsed() > Duration::from_secs(180))
    {
        return Err(FAILED.into());
    }
    let device = cast
        .devices
        .iter()
        .find(|d| d.public.id == route && d.public.protocol == "Cast" && d.address.is_private())
        .ok_or(FAILED)?
        .private
        .clone();
    cast.secure = None;
    let python = resolve_python().ok_or(FAILED)?;
    let mut child = Command::new(python)
        .env_clear()
        .args(["-I", "-B", "-u", "-c", include_str!("cast_secure.py")])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAILED)?;
    let mut input = child.stdin.take().ok_or(FAILED)?;
    let mut output = BufReader::new(child.stdout.take().ok_or(FAILED)?);
    let (tx, rx) = mpsc::sync_channel::<SendFrame>(1);
    let session = Secure {
        id: id.to_owned(),
        tx: Some(tx),
        child,
    };
    writeln!(input, "{}", json!({"id":id,"device":device,"appId":app})).map_err(|_| FAILED)?;
    let (ready, wait) = mpsc::sync_channel(1);
    let sid = id.to_owned();
    std::thread::spawn(move || {
        let mut first = true;
        loop {
            let mut line = String::new();
            if !matches!(
                output.by_ref().take(60001).read_line(&mut line),
                Ok(1..=60000)
            ) || !line.ends_with('\n')
            {
                break;
            }
            let Ok(msg) = serde_json::from_str::<Value>(&line) else {
                break;
            };
            if first {
                if msg["ready"] != true || ready.send(()).is_err() {
                    break;
                }
                first = false;
            } else if msg["id"] == sid && msg["type"].is_string() {
                deliver(sid.clone(), msg);
            }
        }
        if !first {
            deliver(sid.clone(), json!({"id":sid,"type":"error"}));
        }
    });
    wait.recv_timeout(Duration::from_secs(20))
        .map_err(|_| FAILED)?;
    std::thread::spawn(move || {
        for (line, ack) in rx {
            if writeln!(input, "{line}").is_err() || ack.send(()).is_err() {
                break;
            }
        }
    });
    cast.secure = Some(session);
    Ok(json!(true))
}

#[derive(Default)]
pub struct Cast {
    secure: Option<Secure>,
    devices: Vec<Device>,
    discovered: Option<Instant>,
    playing: Option<Stream>,
    expired: bool,
}
pub type Casting = Arc<Mutex<Cast>>;

fn resolve_python() -> Option<PathBuf> {
    if let Some(env_py) = std::env::var_os("GUUU_CAST_PYTHON") {
        let p = PathBuf::from(env_py);
        if p.is_absolute() && p.is_file() {
            return Some(p);
        }
    }
    for candidate in ["/usr/lib/guuu/venv/bin/python3", "/usr/bin/python3"] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn invoke(input: Value) -> anyhow::Result<Value> {
    use rustix::fs::{MemfdFlags, memfd_create};
    use std::fs::File;
    let python = resolve_python().ok_or_else(|| anyhow::anyhow!("Assistant Python absent"))?;
    let mut request = File::from(memfd_create("request", MemfdFlags::CLOEXEC)?);
    let mut response = File::from(memfd_create("response", MemfdFlags::CLOEXEC)?);
    serde_json::to_writer(&request, &input)?;
    anyhow::ensure!(request.metadata()?.len() <= MAX);
    request.rewind()?;
    let prlimit = PathBuf::from("/usr/bin/prlimit");
    let mut cmd = if prlimit.is_file() {
        let mut c = Command::new(prlimit);
        c.args(["--core=0", "--fsize=131072", "--"]).arg(&python);
        c
    } else {
        Command::new(&python)
    };
    let mut child = cmd
        .env_clear()
        .args(["-I", "-B", "-c", include_str!("cast.py")])
        .stdin(request)
        .stdout(response.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            anyhow::ensure!(status.success());
            break;
        }
        if start.elapsed() > Duration::from_secs(25) {
            let _ = child.kill();
            let _ = child.wait();
            anyhow::bail!("Délai dépassé");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    response.rewind()?;
    Ok(serde_json::from_reader(response.take(MAX))?)
}

fn parse(device: Value) -> Option<Device> {
    let address: Ipv4Addr = device.get("ip")?.as_str()?.parse().ok()?;
    let protocol = device.get("protocol")?.as_str()?;
    let name = device.get("name")?.as_str()?.trim();
    if !address.is_private()
        || !matches!(protocol, "Cast" | "DLNA" | "AirPlay")
        || name.is_empty()
        || name.len() > 192
        || name.contains("://")
        || name.contains(['/', '\\'])
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return None;
    }
    let mut id = [0; 16];
    getrandom::fill(&mut id).ok()?;
    Some(Device {
        public: Choice {
            id: hex::encode(id),
            name: name.into(),
            protocol: protocol.into(),
        },
        address,
        private: device,
    })
}

fn send(command: Value) -> Reply<()> {
    match invoke(command) {
        Ok(Value::Bool(true)) => Ok(()),
        _ => Err(FAILED.into()),
    }
}

#[derive(Serialize)]
pub struct Status {
    state: &'static str,
    system: bool,
}

// Le tube fermé à la pause ou au retrait libère l’inhibition. Un refus de
// logind ne doit ni couper la lecture ni afficher le nom du fichier.
fn inhibit() -> Option<std::process::ChildStdin> {
    if cfg!(test) {
        return None;
    }
    let mut child = Command::new("/usr/bin/systemd-inhibit")
        .env_clear()
        .args([
            "--what=sleep",
            "--mode=block",
            "--who=GUUU",
            "--why=Diffusion active",
            "/usr/bin/cat",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let input = child.stdin.take();
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    input
}

impl Cast {
    fn expire(&mut self) {
        if self.playing.as_ref().is_some_and(|s| s.deadline.expired()) {
            self.expired = true;
            self.playing = None;
        }
    }
    fn status(&mut self) -> Status {
        self.expire();
        match self.playing.as_ref() {
            Some(s) => Status {
                state: if s.paused { "paused" } else { "playing" },
                system: s.player.available(),
            },
            None => Status {
                state: if self.expired { "expired" } else { "stopped" },
                system: false,
            },
        }
    }
    fn stop(&mut self) -> Reply<()> {
        self.expire();
        self.expired = false;
        self.secure = None;
        if let Some(stream) = self.playing.take() {
            let Stream {
                target,
                deadline,
                bridge,
                player,
                inhibitor,
                ..
            } = stream;
            drop(player);
            drop(inhibitor);
            drop(bridge);
            if !deadline.expired() {
                send(json!({"action":"stop","device":target,"value":0}))
                    .map_err(|_| "Accès coupé. Arrêt du récepteur non confirmé.")?;
            }
        }
        Ok(())
    }
    fn apply(
        &mut self,
        action: &str,
        value: f64,
        dispatch: impl FnOnce(Value) -> Reply<()>,
    ) -> Reply<()> {
        self.expire();
        if self.expired {
            return Err("Diffusion expirée.".into());
        }
        let stream = self.playing.as_mut().ok_or("Aucune diffusion active.")?;
        let value = control(action, value)?;
        dispatch(json!({"action":action,"value":value,"device":stream.target}))?;
        if matches!(action, "pause" | "play") && stream.paused != (action == "pause") {
            stream.paused = action == "pause";
            stream.player.set_paused(stream.paused);
            stream.inhibitor = if stream.paused { None } else { inhibit() };
        }
        self.expire();
        Ok(())
    }
    #[cfg(test)]
    fn system(&mut self, generation: &Arc<()>, action: &str) {
        self.expire();
        let Some(stream) = self.playing.as_ref() else {
            return;
        };
        if !Arc::ptr_eq(generation, &stream.generation) {
            return;
        }
        let name = match action {
            "toggle" if stream.paused => "play",
            "toggle" => "pause",
            "play" | "pause" => action,
            "stop" => {
                let _ = self.stop();
                return;
            }
            _ => return,
        };
        let _ = self.apply(name, 0., send);
    }
}

// Le callback D-Bus n’attend jamais le réseau ni le mutex du récepteur.
// Le dernier émetteur est détruit avec le flux, même sans bus de session.
#[cfg(test)]
fn controls(
    state: &Casting,
    deadline: Deadline,
    generation: Arc<()>,
) -> Reply<mpsc::SyncSender<String>> {
    let (tx, rx) = mpsc::sync_channel::<String>(8);
    let weak = Arc::downgrade(state);
    std::thread::Builder::new()
        .spawn(move || {
            loop {
                let result = rx.recv_timeout(deadline.wait());
                let Some(state) = weak.upgrade() else { break };
                let Ok(mut cast) = state.lock() else { break };
                if cast
                    .playing
                    .as_ref()
                    .is_none_or(|s| !Arc::ptr_eq(&s.generation, &generation))
                {
                    break;
                }
                match result {
                    Ok(name) => cast.system(&generation, &name),
                    Err(mpsc::RecvTimeoutError::Timeout) if !deadline.expired() => continue,
                    Err(_) => {
                        cast.expire();
                        break;
                    }
                }
            }
        })
        .map_err(|_| FAILURE)?;
    Ok(tx)
}

pub fn clear(state: &Casting) {
    if let Ok(mut cast) = state.lock() {
        cast.devices.clear();
        cast.discovered = None;
        let _ = cast.stop();
    }
}

fn unlocked(session: &Session) -> Reply<()> {
    if session.lock().map_err(|_| FAILURE)?.is_none() {
        return Err(LOCKED.into());
    }
    Ok(())
}

pub fn discover_batch(cast: &mut Cast, seconds: u8) -> Reply<Value> {
    if !matches!(seconds, 2 | 3 | 5) {
        return Err(FAILED.into());
    }
    let mut found = invoke(json!({"action":"discover","seconds":seconds,"secureOnly":true}))
        .map_err(
            |_| "Découverte indisponible. Vérifiez Python et les bibliothèques de diffusion.",
        )?;
    let devices = found["devices"].as_array_mut().ok_or(FAILED)?;
    cast.devices = devices.drain(..).filter_map(parse).take(64).collect();
    cast.discovered = Some(Instant::now());
    let mut states = json!({});
    for key in ["Cast", "DLNA", "AirPlay"] {
        let state = found["states"][key].as_str().ok_or(FAILED)?;
        if !matches!(
            state,
            "ok" | "network" | "missing" | "timeout" | "incompatible" | "failed" | "unavailable"
        ) {
            return Err(FAILED.into());
        }
        states[key] = json!(state);
    }
    Ok(
        json!({"devices": cast.devices.iter().map(|d| &d.public).collect::<Vec<_>>(), "states": states}),
    )
}

#[tauri::command]
pub async fn cast_discover(app: tauri::AppHandle, seconds: Option<u8>) -> Reply<Value> {
    crate::run(move || {
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        unlocked(&app.state::<Session>())?;
        cast.devices.clear();
        cast.discovered = None;
        discover_batch(&mut cast, seconds.unwrap_or(3))
    })
    .await
}

/// Attach the native Cast discovery & control bridge to the portable Drive WebKitGTK window.
/// Scoped strictly to the top frame and exact launch origin via a per-window capability token.
pub fn attach(view: &webkit2gtk::WebView, root: &str) {
    use gtk::{gio, glib, prelude::*};
    use javascriptcore::ValueExt;
    use webkit2gtk::{
        UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime,
        WebViewExt,
    };

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct BridgeReq {
        cap: String,
        id: String,
        op: String,
        #[serde(default)]
        payload: Value,
    }

    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut bytes = [0; 32];
    if getrandom::fill(&mut bytes).is_err() {
        return;
    }
    let cap = hex::encode(bytes);
    let source = include_str!("cast_bridge.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let expected = root.to_owned();
    let weak = view.downgrade();
    let state: Casting = Arc::new(Mutex::new(self::Cast::default()));

    let closed = state.clone();
    view.connect_destroy(move |_| {
        let closed = closed.clone();
        std::thread::spawn(move || clear(&closed));
    });
    manager.connect_script_message_received(Some("guuuCast"), move |_, message| {
        let Some(view) = weak.upgrade() else { return };
        if view.uri().as_deref() != Some(expected.as_str()) {
            return;
        }
        let Some(value) = message.js_value().filter(|v| v.is_string()) else {
            return;
        };
        let raw = value.to_str();
        if raw.len() > 65536 {
            return;
        }
        let Ok(req) = serde_json::from_str::<BridgeReq>(&raw) else {
            return;
        };
        if req.cap != cap
            || req.id.len() != 32
            || !req
                .id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return;
        }
        let id = req.id;
        let op = req.op;
        let payload = req.payload;
        let target = glib::SendWeakRef::from(view.downgrade());
        let origin = expected.clone();
        let deliver = move |session: String, message: Value| {
            let script = format!("window.guuuSecureMessage?.('{session}',{message});");
            let target = target.clone();
            let origin = origin.clone();
            glib::MainContext::default().spawn(async move {
                if let Some(view) = target.upgrade()
                    && view.uri().as_deref() == Some(origin.as_str())
                {
                    view.evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| {});
                }
            });
        };
        let state = state.clone();
        let weak = view.downgrade();
        let expected = expected.clone();
        glib::MainContext::default().spawn_local(async move {
            let reply = gio::spawn_blocking(move || match op.as_str() {
                "capabilities" => {
                    let has_py = resolve_python().is_some();
                    json!({
                        "value": {
                            "embedded": true,
                            "python": has_py,
                            "protocols": {
                                "cast": if has_py && app_id().is_some() { "ready" } else { "missing" },
                                "dlna": "unavailable",
                                "airplay": "unavailable"
                            }
                        }
                    })
                }
                "discover" => {
                    let seconds = payload
                        .get("seconds")
                        .and_then(|v| v.as_u64())
                        .and_then(|n| u8::try_from(n).ok())
                        .unwrap_or(3);
                    let mut cast = match state.lock() {
                        Ok(g) => g,
                        Err(_) => return json!({"error": "failed", "message": FAILURE}),
                    };
                    match discover_batch(&mut cast, seconds) {
                        Ok(val) => json!({"value": val}),
                        Err(msg) => json!({"error": "discover-failed", "message": msg}),
                    }
                }
                "secure-open" | "secure-send" | "secure-close" => {
                    match secure(&state, &op, &payload, deliver) {
                        Ok(value) => json!({"value":value}),
                        Err(msg) => json!({"error":"secure-failed","message":msg}),
                    }
                }
                "stop" => {
                    if let Ok(mut cast) = state.lock() {
                        let _ = cast.stop();
                    }
                    json!({"value": true})
                }
                _ => json!({"error": "unsupported", "message": "Action Cast non reconnue."}),
            })
            .await
            .unwrap_or_else(|_| json!({"error": "failed", "message": FAILURE}));

            if let Some(view) = weak.upgrade()
                && view.uri().as_deref() == Some(expected.as_str())
            {
                let script = format!("window.guuuCastReturn?.('{id}',{reply});");
                view.evaluate_javascript(&script, None, None, gio::Cancellable::NONE, |_| {});
            }
        });
    });
    if manager.register_script_message_handler("guuuCast") {
        manager.add_script(&UserScript::new(
            &source,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        ));
    }
}

#[tauri::command]
pub async fn cast_start(
    app: tauri::AppHandle,
    id: String,
    device: String,
    page: u32,
    consent: bool,
    minutes: Option<u16>,
) -> Reply<()> {
    let _ = (app, id, device, page, consent, minutes);
    Err("Diffusion en clair désactivée. Utilisez le Drive sécurisé.".into())
}

fn control(action: &str, value: f64) -> Reply<f64> {
    match action {
        "play" | "pause" => Ok(0.0),
        "volume" if (0.0..=100.0).contains(&value) => Ok(value / 100.0),
        "seek" if (0.0..=604800.0).contains(&value) => Ok(value),
        _ => Err("Commande invalide.".into()),
    }
}

#[tauri::command]
pub async fn cast_control(app: tauri::AppHandle, action: String, value: f64) -> Reply<()> {
    crate::run(move || {
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        if action == "stop" {
            return cast.stop();
        }
        unlocked(&app.state::<Session>())?;
        cast.apply(&action, value, send)
    })
    .await
}

#[tauri::command]
pub async fn cast_status(app: tauri::AppHandle) -> Reply<Status> {
    crate::run(move || {
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        Ok(cast.status())
    })
    .await
}

#[test]
fn cast_private_receiver_only() {
    assert_eq!(duration(None).unwrap().as_secs(), 1800);
    assert_eq!(duration(Some(180)).unwrap().as_secs(), 10800);
    assert_eq!(duration(Some(720)).unwrap().as_secs(), 43200);
    for invalid in [0, 1, 29, 31, 179, 181, 719, 721, u16::MAX] {
        assert!(duration(Some(invalid)).is_err());
    }
    let mut info = json!({"name":"Salon","protocol":"DLNA","ip":"192.168.11.5","private":"hidden"});
    let choice = parse(info.clone()).unwrap().public;
    let serialized = serde_json::to_string(&choice).unwrap();
    assert!(!serialized.contains("hidden") && !serialized.contains("192."));
    for host in [
        "127.0.0.1",
        "169.254.1.1",
        "203.0.113.1",
        "::1",
        "224.0.0.1",
    ] {
        info["ip"] = host.into();
        assert!(parse(info.clone()).is_none());
    }
    assert_eq!(control("volume", 50.).unwrap(), 0.5);
    assert!(control("volume", 101.).is_err());
    assert!(control("seek", -1.).is_err());
    assert!(control("start", 0.).is_err());
}

#[test]
fn cast_commands_follow_only_the_current_stream() {
    let deadline = Deadline::new(Duration::from_secs(30));
    let state = Casting::default();
    let mut cast = state.lock().unwrap();
    let token = Arc::new(());
    cast.playing = Some(Stream {
        target: json!({"private":"secret"}),
        generation: token.clone(),
        deadline,
        paused: false,
        player: crate::mpris::Player::start(|_| {}),
        _keep_timer: controls(&state, deadline, token).unwrap(),
        inhibitor: None,
        bridge: Bridge::fake_cast(deadline),
    });
    let public = serde_json::to_value(cast.status()).unwrap();
    assert_eq!(public, json!({"state":"playing","system":false}));
    cast.system(&Arc::new(()), "stop");
    assert_eq!(cast.status().state, "playing");
    cast.apply("pause", 0., |args| {
        assert_eq!(args["action"], "pause");
        Ok(())
    })
    .unwrap();
    assert_eq!(cast.status().state, "paused");
    assert!(cast.apply("play", 0., |_| Err("refus".into())).is_err());
    assert_eq!(cast.status().state, "paused");
    cast.apply("play", 0., |_| Ok(())).unwrap();
    assert_eq!(cast.status().state, "playing");
    cast.playing.as_mut().unwrap().deadline = Deadline::new(Duration::ZERO);
    assert_eq!(cast.status().state, "expired");
    assert!(!cast.status().system);
    cast.stop().unwrap();
    assert_eq!(cast.status().state, "stopped");
}

#[test]
fn cast_refuses_unpaired_or_stale_session() {
    let state = Casting::default();
    let p = json!({"id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","route":"tv"});
    assert!(secure(&state, "secure-open", &p, |_, _| {}).is_err());
    assert!(secure(&state, "secure-send", &p, |_, _| {}).is_err());
}
