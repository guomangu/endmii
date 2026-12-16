//! Extraction temporelle. La seule URL est créée par le pont Rust et passe par memfd.
use crate::{FAILURE, LOCKED, Reply, Session, bridge::Bridge};
use anyhow::{Result, ensure};
use rustix::fs::{MemfdFlags, memfd_create};
use std::{
    fs::File,
    io::{Read, Seek, Write},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

static AUDIO: Mutex<()> = Mutex::new(());
static CAPTIONS: Mutex<()> = Mutex::new(());
const SECONDS: u32 = 120;

fn interval(start: u32, subtitle: bool) -> (u32, u32) {
    if subtitle {
        (start.saturating_sub(30), SECONDS + 30)
    } else {
        (start, SECONDS)
    }
}

#[test]
fn subtitles_include_earlier_cues() {
    assert_eq!(interval(5, true), (0, 150));
    assert_eq!(interval(100, true), (70, 150));
    assert_eq!(interval(100, false), (100, 120));
}

pub(crate) fn extract(url: &str, index: u32, start: u32, subtitle: bool) -> Result<Vec<u8>> {
    ensure!(start < 604800 && index < 1024);
    let mut list = File::from(memfd_create("input", MemfdFlags::CLOEXEC)?);
    let mut output = File::from(memfd_create("output", MemfdFlags::CLOEXEC)?);
    // ffconcat n'accepte ici qu'une liste fabriquée intégralement par Rust.
    let (start, length) = interval(start, subtitle);
    let end = start + length;
    writeln!(
        list,
        "ffconcat version 1.0\nfile '{url}'\noption format_whitelist mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,wav,flac,mp3,aac\noption protocol_whitelist http,tcp\ninpoint {start}\noutpoint {end}"
    )?;
    list.rewind()?;
    let limit = if subtitle { 2 << 20 } else { 4 << 20 };
    let mut command = Command::new("/usr/bin/prlimit");
    command
        .env_clear()
        .args(["--core=0", "--cpu=30", "--as=536870912"])
        .arg(format!("--fsize={limit}"))
        .args([
            "--",
            "/usr/bin/ffmpeg",
            "-v",
            "error",
            "-nostdin",
            "-threads",
            "1",
            "-copyts",
            "-protocol_whitelist",
            "fd,http,tcp",
            "-format_whitelist",
            "concat",
            "-f",
            "concat",
            "-safe",
            "0",
            "-fd",
            "0",
            "-i",
            "fd:",
            "-map",
        ])
        .arg(format!("0:{index}"))
        .args([
            "-ss",
            "0",
            "-t",
            &length.to_string(),
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-threads",
            "1",
        ]);
    if subtitle {
        command
            .args(["-c:s", "webvtt", "-output_ts_offset"])
            .arg(start.to_string())
            .args(["-f", "webvtt"]);
    } else {
        command.args([
            "-ac", "2", "-c:a", "libopus", "-b:a", "128k", "-vbr", "off", "-f", "ogg",
        ]);
    }
    let mut child = command
        .arg("pipe:1")
        .stdin(list)
        .stdout(output.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ensure!(status.success());
                break;
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                anyhow::bail!("Délai dépassé")
            }
        }
    }
    ensure!(output.metadata()?.len() < limit);
    output.rewind()?;
    let mut bytes = Vec::new();
    output.read_to_end(&mut bytes)?;
    if subtitle {
        ensure!(bytes.starts_with(b"WEBVTT"));
        if bytes.iter().all(|c| c.is_ascii_whitespace()) || bytes.len() <= 8 {
            return Ok(b"WEBVTT\n\n".to_vec());
        }
        return crate::subtitles::normalize(&bytes).map_err(anyhow::Error::msg);
    }
    ensure!(bytes.starts_with(b"OggS") && bytes.len() > 200);
    Ok(bytes)
}

pub fn read(
    session: &Session,
    id: String,
    index: u32,
    start: u32,
    subtitle: bool,
    web: bool,
) -> Reply<Vec<u8>> {
    let _guard = if subtitle { &CAPTIONS } else { &AUDIO }
        .try_lock()
        .map_err(|_| "Extraction déjà en cours")?;
    {
        let session = session.lock().map_err(|_| FAILURE)?;
        let drive = session.as_ref().ok_or(LOCKED)?;
        let entry = drive
            .list()
            .into_iter()
            .find(|e| e.id == id && !e.folder && (!web || e.copied))
            .ok_or("Fichier indisponible")?;
        let kind = if subtitle { "subtitle" } else { "audio" };
        if !entry
            .metadata
            .get("FFprobe")
            .and_then(|v| v.get("streams"))
            .and_then(|v| v.as_array())
            .is_some_and(|streams| {
                streams
                    .iter()
                    .any(|s| s["index"] == index && s["codec_type"] == kind)
            })
        {
            return Err("Piste inconnue.".into());
        }
    }
    let (_bridge, url) = if web {
        Bridge::open_remote(session.clone(), id)?
    } else {
        Bridge::open(session.clone(), id)?
    };
    let bytes = extract(&url, index, start, subtitle)
        .map_err(|_| "Impossible de lire cette plage de piste.")?;
    if session.lock().map_err(|_| FAILURE)?.is_none() {
        return Err(LOCKED.into());
    }
    Ok(bytes)
}
