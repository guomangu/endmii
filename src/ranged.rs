//! Curseur sur l'objet de test et validation stricte des réponses partielles.
use crate::{moto::Object, pages::PAGE_SIZE};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom};

/// Vérifie les en-têtes avant toute lecture du corps par le transport.
pub fn validate(
    status: u16,
    content_range: &str,
    content_length: &str,
    start: u64,
    size: usize,
    total: u64,
) -> io::Result<()> {
    let end = start
        .checked_add(size as u64)
        .filter(|&limit| size != 0 && limit <= total)
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "plage hors objet"))?
        - 1;
    if status != 206
        || content_range != format!("bytes {start}-{end}/{total}")
        || content_length != size.to_string()
    {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "réponse partielle incohérente",
        ));
    }
    Ok(())
}

pub struct Remote<'a> {
    object: &'a Object,
    pos: u64,
}

impl<'a> Remote<'a> {
    pub fn new(object: &'a Object) -> Self {
        Self { object, pos: 0 }
    }
}

impl Read for Remote<'_> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let remaining = self.object.len().saturating_sub(self.pos);
        let n = remaining.min(out.len().min(PAGE_SIZE) as u64) as usize;
        if n > 0 {
            self.object.get(self.pos, &mut out[..n])?;
            self.pos += n as u64;
        }
        Ok(n)
    }
}

impl Seek for Remote<'_> {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.pos = match from {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => self.pos.checked_add_signed(n),
            SeekFrom::End(n) => self.object.len().checked_add_signed(n),
        }
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "position hors limites"))?;
        Ok(self.pos)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_partial_response_only() {
        validate(206, "bytes 7-9/10", "3", 7, 3, 10).unwrap();
        for (status, range, len) in [
            (200, "bytes 7-9/10", "3"),
            (416, "bytes */10", "0"),
            (206, "bytes 6-8/10", "3"),
            (206, "bytes 7-8/10", "3"),
            (206, "bytes 7-9/11", "3"),
            (206, "bytes 7-9/*", "3"),
            (206, "bytes 7-9/10", "4"),
            (206, "bytes 7-9/10", ""),
            (206, "", "3"),
        ] {
            assert_eq!(
                validate(status, range, len, 7, 3, 10).unwrap_err().kind(),
                ErrorKind::InvalidData
            );
        }
    }

    #[test]
    fn reject_invalid_request_bounds() {
        for (start, size, total) in [(0, 0, 10), (0, 1, 0), (7, 4, 10), (u64::MAX, 1, u64::MAX)] {
            assert_eq!(
                validate(206, "", "", start, size, total)
                    .unwrap_err()
                    .kind(),
                ErrorKind::InvalidInput
            );
        }
    }
}
