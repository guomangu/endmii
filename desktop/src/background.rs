//! Transfert local autonome. Le processus enfant hérite du verrou flock, jamais
//! d’un jeton sur sa ligne de commande. Les commandes HTTP ne passent pas ici.
use crate::{Reply, run};
use anyhow::{Result, ensure};
use rustix::{
    fs::OFlags,
    io::{FdFlags, fcntl_setfd},
    process::{geteuid, setsid},
};
use serde::{Deserialize, Serialize};
use std::{
    env,
    fs::{self, DirBuilder, File, OpenOptions, TryLockError},
    io::{Read, Write},
    os::unix::{
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
};
use tempfile::NamedTempFile;
use zeroize::{Zeroize, Zeroizing};

const BUNDLE: &[u8] = include_bytes!("../../target/transfer/runner.cjs");
const LOCAL: &str = "Transfert indisponible. Vérifiez le dossier privé de la session Linux.";
const FAILED: &str = "Échec du transfert. Vérifiez le compte, le dossier et la connexion.";
const START: &str = "Connexion au coffre…";
const LOST: &str = "Transfert interrompu. Relancez le même lot pour reprendre.";
const BUSY: &str = "Un transfert est déjà en cours.";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    mode: String,
    url: String,
    region: String,
    username: String,
    access_key: String,
    secret_key: String,
    password: String,
}
impl Drop for Request {
    fn drop(&mut self) {
        self.access_key.zeroize();
        self.secret_key.zeroize();
        self.password.zeroize();
        self.username.zeroize();
    }
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Status {
    state: String,
    mode: String,
    done: u64,
    total: u64,
    message: String,
}
impl Status {
    fn valid(&self) -> bool {
        matches!(self.mode.as_str(), "import" | "export")
            && matches!(
                self.state.as_str(),
                "running" | "paused" | "complete" | "cancelled" | "failed"
            )
            && self.done <= self.total
            && self.total < (1 << 53)
            && matches!(
                self.message.as_str(),
                START
                    | FAILED
                    | LOST
                    | "Transfert en cours."
                    | "Transfert en pause."
                    | "Transfert terminé."
                    | "Transfert annulé."
            )
    }
    fn active(&self) -> bool {
        matches!(self.state.as_str(), "running" | "paused")
    }
}

fn private_dir(base: &Path, create: bool) -> Result<PathBuf> {
    ensure!(base.is_absolute());
    if create {
        DirBuilder::new().recursive(true).mode(0o700).create(base)?;
    }
    ensure!(base.canonicalize()? == base);
    let meta = fs::symlink_metadata(base)?;
    ensure!(meta.is_dir() && meta.uid() == geteuid().as_raw() && meta.mode() & 0o022 == 0);
    let path = base.join("guuu-transfer");
    match DirBuilder::new().mode(0o700).create(&path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    let m = fs::symlink_metadata(&path)?;
    ensure!(m.is_dir() && m.uid() == geteuid().as_raw() && m.mode() & 0o777 == 0o700);
    Ok(path)
}

fn storage() -> Result<PathBuf> {
    let state = env::var_os("XDG_STATE_HOME")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state")))
        .ok_or_else(|| anyhow::anyhow!(LOCAL))?;
    private_dir(&state, true)
}

fn secure(path: &Path, create: bool) -> std::io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(create)
        .create(create)
        .mode(0o600)
        .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
        .open(path)?;
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.uid() != geteuid().as_raw() || m.mode() & 0o077 != 0 {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

fn publish(root: &Path, name: &str, bytes: &[u8]) -> Result<()> {
    let path = root.join(name);
    if path.is_symlink() || path.try_exists()? {
        secure(&path, false)?;
    }
    let mut tmp = NamedTempFile::new_in(root)?;
    tmp.write_all(bytes)?;
    tmp.persist(path)?;
    Ok(())
}

// gate sérialise les courtes opérations de plusieurs fenêtres. lock suit la vie
// du moteur. Aucune hypothèse de délai, de PID réutilisable ou de signal.
struct Gate {
    root: PathBuf,
    _gate: File,
    lock: File,
    available: bool,
}
impl Gate {
    fn enter() -> Result<Self> {
        let root = private_dir(
            Path::new(&env::var_os("XDG_RUNTIME_DIR").ok_or_else(|| anyhow::anyhow!(LOCAL))?),
            false,
        )?;
        Self::at(root)
    }
    fn at(root: PathBuf) -> Result<Self> {
        let gate = secure(&root.join("gate"), true)?;
        gate.lock()?;
        let lock = secure(&root.join("lock"), true)?;
        let available = match lock.try_lock() {
            Ok(()) => true,
            Err(TryLockError::WouldBlock) => false,
            Err(TryLockError::Error(e)) => return Err(e.into()),
        };
        Ok(Self {
            root,
            _gate: gate,
            lock,
            available,
        })
    }
    fn status(&self) -> Result<Status> {
        let file = match secure(&self.root.join("status.json"), false) {
            Ok(file) => file,
            Err(e) if self.available && e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Status {
                    state: "idle".into(),
                    ..Default::default()
                });
            }
            Err(e) => return Err(e.into()),
        };
        ensure!(file.metadata()?.len() <= 2048);
        let mut status: Status = serde_json::from_reader(file.take(2048))?;
        ensure!(status.valid());
        if self.available && status.active() {
            status.state = "failed".into();
            status.message = LOST.into();
        }
        Ok(status)
    }
    fn control(&self, action: &str) -> Result<Status> {
        ensure!(matches!(action, "pause" | "resume" | "cancel"));
        let status = self.status()?;
        if !self.available && status.active() {
            let mut last = String::new();
            match secure(&self.root.join("command"), false) {
                Ok(f) => {
                    f.take(16).read_to_string(&mut last)?;
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
            if last != "cancel" {
                publish(&self.root, "command", action.as_bytes())?;
            }
        }
        Ok(status)
    }
}

fn node() -> Command {
    let mut cmd = Command::new("/usr/bin/node");
    cmd.env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("LANG", "C.UTF-8")
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cmd
}

fn spawn(gate: &Gate, input: &[u8]) -> Result<Child> {
    ensure!(gate.available);
    let mut cmd = node();
    cmd.arg(gate.root.join("runner.cjs")).stdin(Stdio::piped());
    // Isoler le moteur du terminal. Après fork, uniquement des appels système
    // async-signal-safe. Le descripteur garde son numéro, sans écraser un fd de Node.
    let lock = gate.lock.try_clone()?;
    unsafe {
        cmd.pre_exec(move || {
            setsid()?;
            fcntl_setfd(&lock, FdFlags::empty())?;
            Ok(())
        });
    }
    let mut child = cmd.spawn()?;
    let result = child.stdin.take().expect("stdin pipe").write_all(input);
    if let Err(e) = result {
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        return Err(e.into());
    }
    Ok(child)
}

#[derive(Serialize)]
struct Payload<'a> {
    request: &'a Request,
    directory: &'a Path,
    runtime: &'a Path,
    storage: &'a Path,
}
fn launch(gate: Gate, request: &Request, directory: &Path) -> Result<Status> {
    ensure!(
        gate.available
            && directory.is_absolute()
            && directory.is_dir()
            && directory.canonicalize()? == directory
    );
    let storage = storage()?;
    let input = Zeroizing::new(serde_json::to_vec(&Payload {
        request,
        directory,
        runtime: &gate.root,
        storage: &storage,
    })?);
    publish(&gate.root, "runner.cjs", BUNDLE)?;
    let command = gate.root.join("command");
    if command.is_symlink() || command.try_exists()? {
        secure(&command, false)?;
        fs::remove_file(command)?;
    }
    let status = Status {
        state: "running".into(),
        mode: request.mode.clone(),
        message: START.into(),
        ..Default::default()
    };
    publish(&gate.root, "status.json", &serde_json::to_vec(&status)?)?;
    let mut child = spawn(&gate, &input)?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(status)
}

fn start(request: Request) -> Reply<Status> {
    if !matches!(request.mode.as_str(), "import" | "export")
        || [
            &request.url,
            &request.region,
            &request.username,
            &request.access_key,
            &request.secret_key,
            &request.password,
        ]
        .iter()
        .any(|v| v.len() > 16384)
    {
        return Err("Paramètres de transfert invalides.".into());
    }
    if !Gate::enter().map_err(|_| LOCAL)?.available {
        return Err(BUSY.into());
    }
    let version = node()
        .arg("--version")
        .stdout(Stdio::piped())
        .output()
        .ok()
        .and_then(|v| String::from_utf8(v.stdout).ok())
        .and_then(|s| s.strip_prefix('v')?.split('.').next()?.parse::<u32>().ok());
    if version.is_none_or(|v| v < 22) {
        return Err("Installez Node.js 22 ou ultérieur dans /usr/bin/node.".into());
    }
    let title = if request.mode == "import" {
        "Importer ce dossier dans GUUU"
    } else {
        "Exporter GUUU vers ce dossier"
    };
    let selected = Command::new("/usr/bin/zenity")
        .args(["--file-selection", "--directory", "--title", title])
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Sélecteur de dossier indisponible.")?;
    let gate = Gate::enter().map_err(|_| LOCAL)?;
    if selected.status.code() == Some(1) {
        return gate.status().map_err(|_| LOCAL.into());
    }
    if !selected.status.success() {
        return Err("Sélection impossible.".into());
    }
    if !gate.available {
        return Err(BUSY.into());
    }
    let path = std::str::from_utf8(&selected.stdout)
        .ok()
        .and_then(|v| v.strip_suffix('\n'))
        .filter(|s| !s.chars().any(char::is_control))
        .ok_or("Dossier invalide.")?;
    launch(gate, &request, Path::new(path))
        .map_err(|_| "Démarrage impossible. Vérifiez le dossier choisi et la session Linux.".into())
}

#[tauri::command]
pub(crate) async fn background_start(request: Request) -> Reply<Status> {
    run(move || start(request)).await
}
#[tauri::command]
pub(crate) async fn background_status() -> Reply<Status> {
    run(|| {
        Gate::enter()
            .and_then(|gate| gate.status())
            .map_err(|_| LOCAL.into())
    })
    .await
}
#[tauri::command]
pub(crate) async fn background_control(action: String) -> Reply<Status> {
    run(move || {
        Gate::enter()
            .and_then(|gate| gate.control(&action))
            .map_err(|_| LOCAL.into())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    #[test]
    fn private_state_refuses_links_and_untrusted_status() -> Result<()> {
        let home = tempfile::tempdir()?;
        let root = private_dir(home.path(), false)?;
        symlink("/dev/null", root.join("lock"))?;
        assert!(Gate::at(root.clone()).is_err());
        fs::remove_file(root.join("lock"))?;
        let gate = Gate::at(root.clone())?;
        assert_eq!(gate.status()?.state, "idle");
        publish(
            &root,
            "status.json",
            br#"{"state":"running","mode":"import","done":0,"total":1,"message":"unknown"}"#,
        )?;
        assert!(gate.status().is_err());
        assert!(gate.control("arbitrary").is_err());
        Ok(())
    }

    #[test]
    fn child_owns_lock_and_disappearance_allows_restart() -> Result<()> {
        if !Path::new("/usr/bin/node").exists() {
            return Ok(());
        }
        let home = tempfile::tempdir()?;
        let root = private_dir(home.path(), false)?;
        let gate = Gate::at(root.clone())?;
        publish(&root,"runner.cjs",br#"
            const fs = require('node:fs')
            const input = fs.readFileSync(0,'utf8')
            if(input!=='sample' || process.argv.includes(input) || process.env.NODE_OPTIONS || process.env.HOME) process.exit(1)
            const cmd = __dirname + '/command'
            fs.writeFileSync(__dirname + "/ready","ok")
            const expire = Date.now()+5000
            const timer = setInterval(()=>{
                if(Date.now()>expire)process.exit(2)
                if(fs.existsSync(cmd)&&fs.readFileSync(cmd,'utf8')==='cancel') clearInterval(timer)
            },10)
        "#)?;
        let state = Status {
            state: "running".into(),
            mode: "import".into(),
            message: START.into(),
            ..Default::default()
        };
        publish(&root, "status.json", &serde_json::to_vec(&state)?)?;
        let mut child = spawn(&gate, b"sample")?;
        drop(gate);
        for _ in 0..200 {
            if root.join("ready").exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(root.join("ready").exists());
        let gate = Gate::at(root.clone())?;
        assert!(!gate.available);
        assert_eq!(gate.control("pause")?.state, "running");
        gate.control("cancel")?;
        gate.control("resume")?;
        drop(gate);
        assert!(child.wait()?.success());
        let next = Gate::at(root)?;
        assert!(next.available);
        assert_eq!(next.status()?.state, "failed");
        Ok(())
    }
}
