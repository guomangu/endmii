//! Vérification par page du flux chiffré, avant déchiffrement.
use sha2::{Digest, Sha256};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom};
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

pub const PAGE_SIZE: usize = 1 << 20;
const CACHE_PAGES: usize = 32;
const PAGE: u64 = PAGE_SIZE as u64;

/// Empreintes issues d'une source de confiance, 32 octets par page.
#[derive(Clone)]
pub struct Manifest {
    len: u64,
    hashes: Arc<Vec<[u8; 32]>>,
}

impl serde::Serialize for Manifest {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        (self.len, self.hashes.as_slice()).serialize(serializer)
    }
}

impl<'de> serde::Deserialize<'de> for Manifest {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let (len, hashes) = <(u64, Vec<[u8; 32]>)>::deserialize(deserializer)?;
        if len.div_ceil(PAGE) != hashes.len() as u64 {
            return Err(serde::de::Error::custom("Nombre de pages incohérent"));
        }
        Ok(Self {
            len,
            hashes: Arc::new(hashes),
        })
    }
}

impl Manifest {
    pub(crate) fn fingerprint(&self) -> [u8; 32] {
        let mut digest = Sha256::new();
        digest.update(b"guuu/pages/v1");
        digest.update(self.len.to_be_bytes());
        for hash in self.hashes.iter() {
            digest.update(hash)
        }
        digest.finalize().into()
    }

    pub(crate) fn matches_pages(&self, start: u64, bytes: &[u8]) -> bool {
        start.is_multiple_of(PAGE)
            && bytes.chunks(PAGE_SIZE).enumerate().all(|(i, chunk)| {
                self.hashes.get((start / PAGE) as usize + i)
                    == Some(&<[u8; 32]>::from(Sha256::digest(chunk)))
            })
    }

    pub(crate) fn length(&self) -> u64 {
        self.len
    }

    /// Consomme le flux à partir de sa position courante.
    pub fn scan(source: &mut impl Read) -> io::Result<Self> {
        let mut buf = vec![0; PAGE_SIZE];
        let mut hashes = Vec::new();
        let mut len = 0u64;
        loop {
            let mut used = 0;
            while used < PAGE_SIZE {
                match source.read(&mut buf[used..]) {
                    Ok(0) => break,
                    Ok(n) => used += n,
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(e) => return Err(e),
                }
            }
            if used == 0 {
                break;
            }
            len = len
                .checked_add(used as u64)
                .ok_or_else(|| io::Error::other("flux trop long"))?;
            hashes.push(Sha256::digest(&buf[..used]).into());
            if used < PAGE_SIZE {
                break;
            }
        }
        Ok(Self {
            len,
            hashes: Arc::new(hashes),
        })
    }
}

/// Curseur indépendant avec un cache LRU de 32 pages validées au maximum.
pub struct Verified<R: Read + Seek> {
    source: R,
    manifest: Manifest,
    pos: u64,
    cache: Vec<(u64, Vec<u8>)>,
    loads: Arc<AtomicU64>,
    bytes: Arc<AtomicU64>,
}

impl<R: Read + Seek> Verified<R> {
    pub fn new(source: R, manifest: Manifest) -> Self {
        Self {
            source,
            manifest,
            pos: 0,
            cache: Vec::with_capacity(CACHE_PAGES),
            loads: Arc::default(),
            bytes: Arc::default(),
        }
    }

    /// Nombre de chargements validés depuis la source, hors accès au cache.
    pub fn load_counter(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.loads)
    }

    pub fn counter(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.bytes)
    }
    pub fn bytes_read(&self) -> u64 {
        self.bytes.load(Ordering::Relaxed)
    }

    fn check_length(&mut self) -> io::Result<()> {
        if self.source.seek(SeekFrom::End(0))? != self.manifest.len {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "longueur chiffrée incorrecte",
            ));
        }
        Ok(())
    }

    fn load(&mut self, page: u64) -> io::Result<()> {
        // La dernière entrée est la plus récente. Seuls les descripteurs bougent.
        if let Some(i) = self.cache.iter().rposition(|(id, _)| *id == page) {
            self.cache[i..].rotate_left(1);
            return Ok(());
        }
        self.check_length()?;
        let start = page * PAGE;
        self.source.seek(SeekFrom::Start(start))?;
        let mut buf = if self.cache.len() == CACHE_PAGES {
            self.cache.remove(0).1
        } else {
            Vec::with_capacity(PAGE_SIZE)
        };
        buf.resize((self.manifest.len - start).min(PAGE) as usize, 0);
        let mut done = 0;
        while done < buf.len() {
            match self.source.read(&mut buf[done..]) {
                Ok(0) => return Err(io::Error::new(ErrorKind::UnexpectedEof, "page tronquée")),
                Ok(n) => {
                    self.bytes.fetch_add(n as u64, Ordering::Relaxed);
                    done += n;
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
        let hash: [u8; 32] = Sha256::digest(&buf).into();
        if hash != self.manifest.hashes[page as usize] {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                "page chiffrée invalide",
            ));
        }
        self.cache.push((page, buf));
        self.loads.fetch_add(1, Ordering::Relaxed);
        Ok(())
    }
}

impl<R: Read + Seek> Read for Verified<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }
        if self.pos >= self.manifest.len {
            self.check_length()?;
            return Ok(0);
        }
        self.load(self.pos / PAGE)?;
        let offset = (self.pos % PAGE) as usize;
        let buf = &self.cache.last().expect("page validée").1;
        let n = out.len().min(buf.len() - offset);
        out[..n].copy_from_slice(&buf[offset..offset + n]);
        self.pos += n as u64;
        Ok(n)
    }
}

impl<R: Read + Seek> Seek for Verified<R> {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.pos = match from {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => self.pos.checked_add_signed(n),
            SeekFrom::End(n) => self.manifest.len.checked_add_signed(n),
        }
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "position hors limites"))?;
        Ok(self.pos)
    }
}
