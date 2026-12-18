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
    generation: Arc<()>,
    paused: bool,
    player: crate::mpris::Player,
    _keep_timer: mpsc::SyncSender<String>,
    inhibitor: Option<std::process::ChildStdin>,
    bridge: Bridge,
}

#[derive(Default)]
pub struct Cast {
    devices: Vec<Device>,
    discovered: Option<Instant>,
    playing: Option<Stream>,
    expired: bool,
}
pub type Casting = Arc<Mutex<Cast>>;

fn invoke(input: Value) -> anyhow::Result<Value> {
    use rustix::fs::{MemfdFlags, memfd_create};
    use std::fs::File;
    let python = PathBuf::from(
        std::env::var_os("GUUU_CAST_PYTHON").ok_or_else(|| anyhow::anyhow!("Assistant absent"))?,
    );
    anyhow::ensure!(python.is_absolute() && python.is_file());
    let mut request = File::from(memfd_create("request", MemfdFlags::CLOEXEC)?);
    let mut response = File::from(memfd_create("response", MemfdFlags::CLOEXEC)?);
    serde_json::to_writer(&request, &input)?;
    anyhow::ensure!(request.metadata()?.len() <= MAX);
    request.rewind()?;
    let mut child = Command::new("/usr/bin/prlimit")
        .env_clear()
        .args(["--core=0", "--fsize=131072", "--"])
        .arg(&python)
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

#[tauri::command]
pub async fn cast_discover(app: tauri::AppHandle, seconds: Option<u8>) -> Reply<Value> {
    crate::run(move || {
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        unlocked(&app.state::<Session>())?;
        cast.devices.clear();
        cast.discovered = None;
        let seconds = seconds.unwrap_or(3);
        if !matches!(seconds, 2 | 3 | 5) {
            return Err(FAILED.into());
        }
        let mut found = invoke(json!({"action":"discover","seconds":seconds})).map_err(
            |_| "Découverte indisponible. Vérifiez GUUU_CAST_PYTHON et les dépendances.",
        )?;
        let devices = found["devices"].as_array_mut().ok_or(FAILED)?;
        cast.devices = devices.drain(..).filter_map(parse).take(64).collect();
        cast.discovered = Some(Instant::now());
        let mut states = json!({});
        for key in ["Cast", "DLNA", "AirPlay"] {
            let state = found["states"][key].as_str().ok_or(FAILED)?;
            if !matches!(state, "ok" | "network" | "missing" | "timeout" | "incompatible" | "failed") {
                return Err(FAILED.into());
            }
            states[key] = json!(state);
        }
        Ok(json!({"devices": cast.devices.iter().map(|d| &d.public).collect::<Vec<_>>(), "states": states}))
    })
    .await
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
    crate::run(move || {
        let limit = duration(minutes)?;
        if !consent {
            return Err("Accord explicite requis.".into());
        }
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        let session = app.state::<Session>().inner().clone();
        unlocked(&session)?;
        if cast
            .discovered
            .is_none_or(|t| t.elapsed() > Duration::from_secs(180))
        {
            return Err("Relancez la recherche de récepteurs.".into());
        }
        let receiver = cast
            .devices
            .iter()
            .find(|d| d.public.id == device)
            .ok_or(FAILED)?;
        let target = receiver.private.clone();
        let address = receiver.address;
        cast.stop()?;
        let deadline = Deadline::new(limit);
        let (bridge, url, mime) = Bridge::cast(
            session,
            &id,
            page,
            address,
            target["protocol"] == "Cast",
            deadline,
        )?;
        let generation = Arc::new(());
        let tx = controls(state.inner(), deadline, generation.clone())?;
        if deadline.expired() {
            return Err("Diffusion expirée.".into());
        }
        send(json!({"action":"start","device":target,"url":url,"mime":mime}))?;
        let actions = tx.clone();
        let player = crate::mpris::Player::start(move |name| {
            let _ = actions.try_send(name.to_owned());
        });
        cast.playing = Some(Stream {
            bridge,
            target,
            deadline,
            paused: false,
            generation,
            player,
            _keep_timer: tx,
            inhibitor: inhibit(),
        });
        Ok(())
    })
    .await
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
