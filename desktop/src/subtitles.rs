//! Sous-ensemble passif de SRT et WebVTT. Aucune règle CSS ni URL chargée.
use crate::{FAILURE, LOCKED, Reply, Session};
use std::io::Read;

const LIMIT: usize = 2 << 20;
const INVALID: &str = "Sous-titres illisibles ou hors limites";

pub fn external(session: &Session, id: &str, web: bool) -> Reply<Vec<u8>> {
    let guard = session.lock().map_err(|_| FAILURE)?;
    let drive = guard.as_ref().ok_or(LOCKED)?;
    let entry = drive
        .list()
        .into_iter()
        .find(|e| !e.folder && e.id == id)
        .ok_or(INVALID)?;
    let ext = entry.name.rsplit_once('.').ok_or(INVALID)?.1;
    if !(ext.eq_ignore_ascii_case("vtt") || ext.eq_ignore_ascii_case("srt"))
        || entry.size > LIMIT as u64
    {
        return Err(INVALID.into());
    }
    let (size, reader) = drive.track_reader(id, web).map_err(|_| INVALID)?;
    let mut bytes = Vec::with_capacity(size as usize + 1);
    reader
        .take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() as u64 != size {
        return Err(INVALID.into());
    }
    normalize(&bytes)
}

fn digits(s: &str, len: usize) -> Option<u64> {
    if s.len() != len || !s.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn timestamp(text: &str, vtt: bool) -> Option<u64> {
    let (clock, ms) = text.split_once(if vtt { '.' } else { ',' })?;
    let ms = digits(ms, 3)?;
    let mut fields = clock.rsplit(':');
    let seconds = digits(fields.next()?, 2)?;
    let minutes = digits(fields.next()?, 2)?;
    let hours = match fields.next() {
        Some(h) if (2..=6).contains(&h.len()) => digits(h, h.len())?,
        None if vtt => 0,
        _ => return None,
    };
    if seconds >= 60 || minutes >= 60 || fields.next().is_some() {
        return None;
    }
    Some(((hours * 60 + minutes) * 60 + seconds) * 1000 + ms)
}

fn display(ms: u64) -> String {
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3600000,
        ms / 60000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

pub fn normalize(bytes: &[u8]) -> Reply<Vec<u8>> {
    if bytes.len() > LIMIT {
        return Err(INVALID.into());
    }
    let raw = std::str::from_utf8(bytes).map_err(|_| INVALID)?;
    let raw = raw
        .strip_prefix('\u{feff}')
        .unwrap_or(raw)
        .replace("\r\n", "\n");
    if raw
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
    {
        return Err(INVALID.into());
    }
    let mut lines = raw.lines().map(str::trim).peekable();
    let vtt = lines
        .peek()
        .is_some_and(|s| s.split_ascii_whitespace().next() == Some("WEBVTT"));
    if vtt {
        let header = lines.next().ok_or(INVALID)?;
        if header.contains("-->") || lines.next() != Some("") {
            return Err(INVALID.into());
        }
    }
    let mut result = String::from("WEBVTT\n\n");
    let mut previous = 0;
    let mut cues = 0;
    while let Some(mut line) = lines.next() {
        if line.is_empty() {
            continue;
        }
        if vtt
            && matches!(
                line.split_ascii_whitespace().next(),
                Some("NOTE" | "STYLE" | "REGION")
            )
        {
            for skipped in lines.by_ref() {
                if skipped.is_empty() {
                    break;
                }
            }
            continue;
        }
        if !line.contains("-->") {
            if !vtt && !line.bytes().all(|c| c.is_ascii_digit()) {
                return Err(INVALID.into());
            }
            line = lines.next().ok_or(INVALID)?;
        }
        let mut parts = line.split_ascii_whitespace();
        let start = timestamp(parts.next().ok_or(INVALID)?, vtt).ok_or(INVALID)?;
        if parts.next() != Some("-->") {
            return Err(INVALID.into());
        }
        let end = timestamp(parts.next().ok_or(INVALID)?, vtt).ok_or(INVALID)?;
        if start < previous
            || end <= start
            || parts.any(|p| !vtt || !p.contains(':') || p.contains("-->"))
        {
            return Err(INVALID.into());
        }
        previous = start;
        result.push_str(&format!("{} --> {}\n", display(start), display(end)));
        let mut has_text = false;
        for text in lines.by_ref() {
            if text.is_empty() {
                break;
            }
            if text.contains("-->") {
                return Err(INVALID.into());
            }
            // Retirer les balises, y compris les attributs. Les références
            // d'entités du texte restent interprétées comme texte par WebVTT.
            let line_start = result.len();
            let mut inside = false;
            for c in text.chars() {
                match c {
                    '<' => inside = true,
                    '>' if inside => inside = false,
                    _ if !inside => {
                        result.push(c);
                        has_text |= !c.is_whitespace();
                    }
                    _ => {}
                }
            }
            if inside {
                return Err(INVALID.into());
            }
            if result[line_start..].trim().is_empty() {
                result.truncate(line_start);
            } else if result[line_start..].contains("-->") {
                return Err(INVALID.into());
            } else {
                result.push('\n');
            }
        }
        if !has_text || result.len() >= LIMIT {
            return Err(INVALID.into());
        }
        result.push('\n');
        cues += 1;
    }
    if cues == 0 {
        return Err(INVALID.into());
    }
    Ok(result.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn srt_bom_and_multiline() {
        let text = "\u{feff}1\r\n00:00:00,100 --> 00:01:02,003\r\n<i>Été</i>\r\nParis\r\n";
        assert_eq!(
            normalize(text.as_bytes()).unwrap(),
            "WEBVTT\n\n00:00:00.100 --> 00:01:02.003\nÉté\nParis\n\n".as_bytes()
        );
    }
    #[test]
    fn passive_vtt() {
        let text = "WEBVTT\n\nSTYLE\n::cue {background:url(https://example.test/)}\n\nA\n00:01.100 --> 00:02.200 line:5\n<img src='external'>Hello\n";
        assert_eq!(
            normalize(text.as_bytes()).unwrap(),
            b"WEBVTT\n\n00:00:01.100 --> 00:00:02.200\nHello\n\n"
        );
    }
    #[test]
    fn reject_invalid() {
        for text in [
            "WEBVTT\n\n",
            "bad",
            "00:00:01,000 --> 00:00:00,999\nx",
            "WEBVTT\n\n00:61.000 --> 02:00.000\nx",
            "WEBVTT\n\n00:00.000 --> 00:01.000\n",
            "00:00:00,000 --> 00:00:01,000\nhello\0world",
        ] {
            assert!(normalize(text.as_bytes()).is_err());
        }
        assert!(normalize(&[255]).is_err());
        assert!(normalize(&vec![0; LIMIT + 1]).is_err());
    }
}
