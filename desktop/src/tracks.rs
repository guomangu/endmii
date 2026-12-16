//! Conversion limitée à une piste identifiée dans l’index chiffré.
//! Aucun chemin de média n’est transmis à FFmpeg.
use crate::{FAILURE, LOCKED, Reply, Session, media_type};
use rustix::fs::{MemfdFlags, memfd_create};
use std::{
    fs::File,
    io::{self, Read, Seek},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

const LIMIT: u64 = 256 << 20;
const VTT_LIMIT: u64 = 2 << 20;
const FORMAT_LIST: &str = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,wav,flac,mp3,aac";
static ACTIVE: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Output {
    Webm,
    Mp4,
    Ogv,
    Audio,
    Vtt,
}

pub(crate) fn select(
    mime: &str,
    streams: &serde_json::Value,
    index: u32,
    subtitle: bool,
) -> Option<Output> {
    let streams = streams.as_array()?;
    let mut matching = streams
        .iter()
        .filter(|s| s["index"].as_u64() == Some(u64::from(index)));
    let track = matching.next()?;
    if matching.next().is_some() {
        return None;
    }
    if subtitle {
        return (track["codec_type"] == "subtitle"
            && matches!(
                track["codec_name"].as_str(),
                Some("subrip" | "ass" | "ssa" | "mov_text" | "webvtt" | "text")
            ))
        .then_some(Output::Vtt);
    }
    if track["codec_type"] != "audio" {
        return None;
    }
    match mime {
        "video/x-matroska" | "video/matroska" => {
            let video = streams.iter().find(|s| s["codec_type"] == "video")?;
            match video["codec_name"].as_str()? {
                "h264" => Some(Output::Mp4),
                "vp8" | "vp9" => Some(Output::Webm),
                _ => None,
            }
        }
        "video/webm" => Some(Output::Webm),
        "video/mp4" => Some(Output::Mp4),
        "video/ogg" => Some(Output::Ogv),
        _ if mime.starts_with("audio/") => Some(Output::Audio),
        _ => None,
    }
}

fn memory() -> io::Result<File> {
    Ok(File::from(memfd_create("guuu-track", MemfdFlags::CLOEXEC)?))
}

fn convert(reader: impl Read, size: u64, index: u32, output: Output) -> anyhow::Result<Vec<u8>> {
    use anyhow::{bail, ensure};
    ensure!((1..=LIMIT).contains(&size), "Taille invalide");
    let mut input = memory()?;
    ensure!(
        io::copy(&mut reader.take(size + 1), &mut input)? == size,
        "Flux incomplet"
    );
    input.rewind()?;
    let mut result = memory()?;
    let limit = if output == Output::Vtt {
        VTT_LIMIT
    } else {
        LIMIT
    };
    let mut cmd = Command::new("/usr/bin/prlimit");
    cmd.env_clear()
        .args(["--core=0", "--cpu=45", "--as=1073741824"])
        .arg(format!("--fsize={limit}"))
        .args([
            "--",
            "/usr/bin/ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-threads",
            "1",
            "-protocol_whitelist",
            "fd",
            "-format_whitelist",
            FORMAT_LIST,
            "-fd",
            "0",
            "-i",
            "fd:",
        ]);
    if matches!(output, Output::Webm | Output::Mp4 | Output::Ogv) {
        cmd.args(["-map", "0:v:0?", "-c:v", "copy"]);
    }
    cmd.arg("-map").arg(format!("0:{index}")).args([
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-threads",
        "1",
    ]);
    cmd.args(match output {
        Output::Webm => ["-c:a", "libopus", "-f", "webm"],
        Output::Ogv => ["-c:a", "libvorbis", "-f", "ogg"],
        Output::Audio => ["-c:a", "libopus", "-f", "ogg"],
        Output::Mp4 => ["-c:a", "aac", "-f", "mp4"],
        Output::Vtt => ["-c:s", "webvtt", "-f", "webvtt"],
    });
    let mut child = cmd
        .args(["-fd", "1", "fd:"])
        .stdin(input)
        .stdout(result.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ensure!(status.success(), "Piste non décodable");
                break;
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                bail!("Délai de conversion dépassé")
            }
        }
    }
    let len = result.metadata()?.len();
    ensure!(len > 0 && len < limit, "Sortie trop grande ou vide");
    result.rewind()?;
    let mut bytes = vec![0; len as usize];
    result.read_exact(&mut bytes)?;
    if output == Output::Vtt {
        ensure!(
            std::str::from_utf8(&bytes)?.starts_with("WEBVTT\n"),
            "Sous-titre invalide"
        );
    }
    Ok(bytes)
}

fn track(session: &Session, id: &str, index: u32, web: bool, subtitle: bool) -> Reply<Vec<u8>> {
    let _active = ACTIVE
        .try_lock()
        .map_err(|_| "Une conversion est déjà en cours")?;
    let (size, reader, output) = {
        let guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_ref().ok_or(LOCKED)?;
        let entry = drive
            .list()
            .into_iter()
            .find(|e| e.id == id && !e.folder)
            .ok_or("Fichier indisponible")?;
        if !(1..=LIMIT).contains(&entry.size) {
            return Err("Sélection de piste limitée aux fichiers de 256 Mio maximum".into());
        }
        let mime = media_type(&entry.name).ok_or("Format non pris en charge")?;
        let streams = entry
            .metadata
            .get("FFprobe")
            .and_then(|v| v.get("streams"))
            .ok_or("Analyse FFprobe requise")?;
        let output = select(mime, streams, index, subtitle).ok_or("Piste non prise en charge")?;
        let (size, reader) = drive
            .track_reader(id, web)
            .map_err(|_| "Lecture impossible")?;
        (size, reader, output)
    };
    let bytes =
        convert(reader, size, index, output).map_err(|_| "Conversion de la piste impossible")?;
    if session.lock().map_err(|_| FAILURE)?.is_none() {
        return Err(LOCKED.into());
    }
    Ok(bytes)
}

pub fn audio(session: &Session, id: &str, index: u32, web: bool) -> Reply<Vec<u8>> {
    track(session, id, index, web, false)
}
pub fn subtitle(session: &Session, id: &str, index: u32, web: bool) -> Reply<Vec<u8>> {
    track(session, id, index, web, true)
}

#[test]
fn global_index_and_kind() {
    let streams = serde_json::json!([{"index":0,"codec_type":"video"},{"index":3,"codec_type":"audio"},{"index":6,"codec_type":"subtitle","codec_name":"mov_text"}]);
    assert!(select("video/mp4", &streams, 3, false) == Some(Output::Mp4));
    assert!(select("video/mp4", &streams, 6, true) == Some(Output::Vtt));
    for (codec, output) in [
        ("h264", Some(Output::Mp4)),
        ("vp9", Some(Output::Webm)),
        ("unknown", None),
    ] {
        let mut mkv = streams.clone();
        mkv[0]["codec_name"] = codec.into();
        assert!(select("video/x-matroska", &mkv, 3, false) == output);
    }
    for n in [0, 1, 6, u32::MAX] {
        assert!(select("video/mp4", &streams, n, false).is_none())
    }
    assert!(select("video/mp4", &streams, 3, true).is_none());
}

#[test]
fn synthetic_audio_to_ogg() -> anyhow::Result<()> {
    let mut wav = b"RIFF".to_vec();
    wav.extend(16036_u32.to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16_u32.to_le_bytes());
    wav.extend([1, 0, 1, 0]);
    wav.extend(8000_u32.to_le_bytes());
    wav.extend(16000_u32.to_le_bytes());
    wav.extend([2, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend(16000_u32.to_le_bytes());
    wav.resize(16044, 0);
    let bytes = convert(wav.as_slice(), wav.len() as u64, 0, Output::Audio)?;
    assert!(bytes.starts_with(b"OggS"));
    assert!(bytes.windows(8).any(|s| s == b"OpusHead"));
    assert!(convert(wav.as_slice(), 1, 0, Output::Audio).is_err());
    Ok(())
}
