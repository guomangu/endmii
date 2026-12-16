//! Lecture locale bornée. Aucun chemin de média n’est transmis au processus.
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{MemfdFlags, memfd_create};
use serde_json::Value;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const FIRST: u64 = 16 << 20;
const LAST: u64 = 8 << 20;
const OUTPUT: u64 = 256 << 10;

fn memfd() -> Result<File> {
    Ok(File::from(memfd_create("guuu-probe", MemfdFlags::CLOEXEC)?))
}

fn normalize(mut document: Value) -> Result<Value> {
    let streams = document["streams"].as_array().context("Pistes absentes")?;
    ensure!(!streams.is_empty(), "Aucune piste");
    let quality = streams
        .iter()
        .filter(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
        .filter_map(|s| Some(s["height"].as_u64()?.min(s["width"].as_u64()?)))
        .max()
        .map(|pixels| match pixels {
            4320.. => "8K".to_owned(),
            2160.. => "4K".to_owned(),
            n => format!("{n}p"),
        });
    if let Some(quality) = quality {
        document["quality"] = quality.into();
    }
    document["format"]
        .as_object_mut()
        .context("Format absent")?
        .remove("filename");
    Ok(document)
}

pub fn extract(mut reader: impl Read + Seek, size: u64) -> Result<Value> {
    ensure!(size > 0 && size <= i64::MAX as u64, "Taille incorrecte");
    let mut input = memfd()?;
    let first = FIRST.min(size);
    ensure!(
        io::copy(&mut reader.by_ref().take(first), &mut input)? == first,
        "Début du média incomplet"
    );
    if size > first {
        let tail = (size - first).min(LAST);
        reader.seek(SeekFrom::End(-(tail as i64)))?;
        input.seek(SeekFrom::Start(size - tail))?;
        ensure!(
            io::copy(&mut reader.take(tail + 1), &mut input)? == tail,
            "Fin du média incorrecte"
        );
    }
    input.rewind()?;
    let mut output = memfd()?;
    let mut child = Command::new("/usr/bin/prlimit")
        .env_clear()
        .args(["--core=0", "--cpu=6", "--as=536870912"])
        .arg(format!("--fsize={OUTPUT}"))
        .args([
            "--",
            "/usr/bin/ffprobe",
            "-v",
            "error",
            "-protocol_whitelist",
            "fd",
            "-format_whitelist",
            "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,wav,flac,mp3,aac",
            "-show_streams",
            "-show_format",
            "-show_chapters",
            "-of",
            "json",
            "-fd",
            "0",
            "-i",
            "fd:",
        ])
        .stdin(input)
        .stdout(output.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ensure!(status.success(), "Analyse impossible");
                break;
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                bail!("Analyse interrompue")
            }
        }
    }
    ensure!(
        output.metadata()?.len() < OUTPUT,
        "Analyse trop volumineuse"
    );
    output.rewind()?;
    normalize(serde_json::from_reader(io::BufReader::new(output))?)
}

#[test]
fn keep_all_tracks_and_chapters() -> Result<()> {
    let data = normalize(serde_json::json!({
        "format":{"filename":"fd:","duration":"22.02","tags":{"artist":"A"}},
        "streams":[{"codec_type":"video","width":1080,"height":1920},
        {"codec_type":"video","width":4000,"height":4000,"disposition":{"attached_pic":1}},
        {"codec_type":"audio","tags":{"language":"fra"}}],
        "chapters":[{"id":1},{"id":2}]
    }))?;
    assert_eq!(data["quality"], "1080p");
    assert_eq!(data["streams"][2]["tags"]["language"], "fra");
    assert_eq!(data["chapters"][1]["id"], 2);
    assert!(data["format"].get("filename").is_none());
    Ok(())
}
