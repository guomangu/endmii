//! Envoi séquentiel du chiffré existant. Une tentative ne relit pas la source.
use anyhow::{Result, bail, ensure};
use std::fs::{File, Metadata};
use std::io::{Read, Seek};
use std::time::Duration;

pub(super) const PART: u64 = 16 * 1024 * 1024;
const MAX_PARTS: u16 = 10_000;
const ATTEMPTS: u32 = 3;

pub(super) enum Attempt {
    Accepted(String),
    Status(u16),
    Transient,
    Failed,
}

pub(super) fn validate(len: u64) -> Result<()> {
    ensure!(
        (1..=PART * u64::from(MAX_PARTS)).contains(&len),
        "Taille multipart hors limites"
    );
    Ok(())
}

fn unchanged(before: &Metadata, after: &Metadata) -> Result<()> {
    ensure!(
        before.len() == after.len() && before.modified()? == after.modified()?,
        "Source modifiée"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        ensure!(
            (before.ctime(), before.ctime_nsec()) == (after.ctime(), after.ctime_nsec()),
            "Source modifiée"
        );
    }
    Ok(())
}

pub(super) fn send(
    file: &mut File,
    len: u64,
    put: impl FnMut(u16, &[u8]) -> Attempt,
) -> Result<Vec<String>> {
    resume(file, len, Vec::new(), put, |_| Ok(()))
}

pub(super) fn resume(
    file: &mut File,
    len: u64,
    mut tags: Vec<String>,
    mut put: impl FnMut(u16, &[u8]) -> Attempt,
    mut save: impl FnMut(&[String]) -> Result<()>,
) -> Result<Vec<String>> {
    validate(len)?;
    let before = file.metadata()?;
    ensure!(
        before.is_file() && before.len() == len,
        "Source multipart incohérente"
    );

    let count = len.div_ceil(PART) as u16;
    ensure!(tags.len() <= usize::from(count), "Trop de parties validées");
    let offset = (tags.len() as u64 * PART).min(len);
    file.seek(std::io::SeekFrom::Start(offset))?;
    let mut buffer = vec![0; len.min(PART) as usize];
    let mut remaining = len - offset;
    for number in tags.len() as u16 + 1..=count {
        let bytes = &mut buffer[..remaining.min(PART) as usize];
        file.read_exact(bytes)?;
        remaining -= bytes.len() as u64;
        for attempt in 1..=ATTEMPTS {
            match put(number, bytes) {
                Attempt::Accepted(tag) => {
                    tags.push(tag);
                    save(&tags)?;
                    break;
                }
                Attempt::Transient | Attempt::Status(429 | 500..=599) => {
                    ensure!(attempt < ATTEMPTS, "Échecs multipart répétés");
                    std::thread::sleep(Duration::from_millis(100 << (attempt - 1)));
                }
                Attempt::Status(404) => bail!("Envoi multipart absent ou expiré"),
                Attempt::Failed | Attempt::Status(_) => bail!("Partie multipart refusée"),
            }
        }
        unchanged(&before, &file.metadata()?)?;
    }
    ensure!(file.read(&mut [0])? == 0, "Source allongée");
    unchanged(&before, &file.metadata()?)?;
    Ok(tags)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn size_and_last_part() -> Result<()> {
        let limit = PART * u64::from(MAX_PARTS);
        validate(limit)?;
        for invalid in [0, limit + 1, u64::MAX] {
            assert!(validate(invalid).is_err());
        }
        let mut file = tempfile::tempfile()?;
        for (len, expected) in [(PART, vec![PART]), (PART + 1, vec![PART, 1])] {
            file.set_len(len)?;
            let mut sizes = Vec::new();
            let tags = send(&mut file, len, |number, bytes| {
                sizes.push(bytes.len() as u64);
                Attempt::Accepted(number.to_string())
            })?;
            assert_eq!(sizes, expected);
            assert_eq!(
                tags,
                (1..=expected.len())
                    .map(|n| n.to_string())
                    .collect::<Vec<_>>()
            );
        }
        Ok(())
    }

    #[test]
    fn retry_only_second_part() -> Result<()> {
        let mut file = tempfile::tempfile()?;
        file.set_len(PART)?;
        file.seek(std::io::SeekFrom::Start(PART))?;
        file.write_all(b"end")?;
        let mut calls = Vec::new();
        let tags = send(&mut file, PART + 3, |number, bytes| {
            calls.push(number);
            match number {
                1 => {
                    assert_eq!(bytes.len() as u64, PART);
                    Attempt::Accepted("first".into())
                }
                2 => {
                    assert_eq!(bytes, b"end");
                    if calls.len() == 2 {
                        Attempt::Status(503)
                    } else {
                        Attempt::Accepted("last".into())
                    }
                }
                _ => panic!("partie inattendue"),
            }
        })?;
        assert_eq!(calls, [1, 2, 2]);
        assert_eq!(tags, ["first", "last"]);
        Ok(())
    }

    #[test]
    fn stable_retries() -> Result<()> {
        let mut file = tempfile::tempfile()?;
        file.write_all(b"sample")?;
        let mut calls = 0;
        let tags = send(&mut file, 6, |n, bytes| {
            assert_eq!(n, 1);
            assert_eq!(bytes, b"sample");
            calls += 1;
            match calls {
                1 => Attempt::Status(429),
                2 => Attempt::Transient,
                _ => Attempt::Accepted("opaque".into()),
            }
        })?;
        assert_eq!(tags, ["opaque"]);
        let mut retries = 0;
        assert!(
            send(&mut file, 6, |_, _| {
                retries += 1;
                Attempt::Status(503)
            })
            .is_err()
        );
        assert_eq!(retries, ATTEMPTS);
        Ok(())
    }

    #[test]
    fn refusal_and_source_change() -> Result<()> {
        let mut file = tempfile::tempfile()?;
        file.set_len(10)?;
        assert!(send(&mut file, 9, |_, _| panic!()).is_err());
        for refusal in [Attempt::Status(403), Attempt::Status(412), Attempt::Failed] {
            let mut once = Some(refusal);
            assert!(send(&mut file, 10, |_, _| once.take().unwrap()).is_err());
            assert!(once.is_none());
        }
        let other = file.try_clone()?;
        assert!(
            send(&mut file, 10, |_, _| {
                other.set_len(9).unwrap();
                Attempt::Accepted("opaque".into())
            })
            .is_err()
        );
        Ok(())
    }
}
