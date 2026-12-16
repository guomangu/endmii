//! Seul Rust associe la sélection publique aux paramètres réseau du récepteur.
use crate::{FAILURE, LOCKED, Reply, Session, bridge::Bridge};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    io::{Read, Seek},
    net::Ipv4Addr,
    path::PathBuf,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

const FAILED: &str =
    "Diffusion impossible. Vérifiez le récepteur, sa compatibilité et le réseau privé.";
fn duration(minutes: Option<u16>) -> Reply<Duration> {
    match minutes.unwrap_or(30) {
        30 => Ok(Duration::from_secs(1800)),
        180 => Ok(Duration::from_secs(10800)),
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
    bridge: Bridge,
    target: Value,
    started: Instant,
    limit: Duration,
}

#[derive(Default)]
pub struct Cast {
    devices: Vec<Device>,
    discovered: Option<Instant>,
    playing: Option<Stream>,
}
pub type Casting = Mutex<Cast>;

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

impl Cast {
    fn stop(&mut self) -> Reply<()> {
        if let Some(Stream {
            bridge,
            target,
            started,
            limit,
        }) = self.playing.take()
        {
            drop(bridge);
            if started.elapsed() < limit {
                send(json!({"action":"stop","device":target,"value":0}))
                    .map_err(|_| "Accès coupé. Arrêt du récepteur non confirmé.")?;
            }
        }
        Ok(())
    }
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
pub async fn cast_discover(app: tauri::AppHandle) -> Reply<Vec<Choice>> {
    crate::run(move || {
        let state = app.state::<Casting>();
        let mut cast = state.lock().map_err(|_| FAILURE)?;
        unlocked(&app.state::<Session>())?;
        cast.devices.clear();
        cast.discovered = None;
        let mut found = invoke(json!({"action":"discover"})).map_err(
            |_| "Découverte indisponible. Vérifiez GUUU_CAST_PYTHON et les dépendances.",
        )?;
        let devices = found.as_array_mut().ok_or(FAILED)?;
        cast.devices = devices.drain(..).filter_map(parse).take(64).collect();
        cast.discovered = Some(Instant::now());
        Ok(cast.devices.iter().map(|d| d.public.clone()).collect())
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
        let started = Instant::now();
        let (bridge, url, mime) = Bridge::cast(
            session,
            &id,
            page,
            address,
            target["protocol"] == "Cast",
            limit,
        )?;
        send(json!({"action":"start","device":target,"url":url,"mime":mime}))?;
        cast.playing = Some(Stream {
            bridge,
            target,
            started,
            limit,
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
        let value = control(&action, value)?;
        let stream = cast.playing.as_ref().ok_or("Aucune diffusion active.")?;
        if stream.started.elapsed() >= stream.limit {
            cast.playing = None;
            return Err("Diffusion expirée.".into());
        }
        send(json!({"action":action,"value":value,"device":stream.target}))
    })
    .await
}

#[test]
fn cast_private_receiver_only() {
    assert_eq!(duration(None).unwrap().as_secs(), 1800);
    assert_eq!(duration(Some(180)).unwrap().as_secs(), 10800);
    assert!(duration(Some(181)).is_err());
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
