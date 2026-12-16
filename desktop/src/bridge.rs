//! Une ressource éphémère par lecture. Aucun chemin local dans la requête.
use crate::{FAILURE, LOCKED, Reply, Session, media_type, protocol};
use std::{
    io::{self, Read, Seek, SeekFrom, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub(crate) trait MediaReader: Read + Seek + Send {}
impl<T: Read + Seek + Send> MediaReader for T {}

enum Source {
    Local(Session, String),
    Remote(Mutex<Box<dyn MediaReader>>),
}

pub(crate) fn remote_block(
    reader: &mut dyn MediaReader,
    offset: u64,
    len: usize,
) -> io::Result<Vec<u8>> {
    let pos = offset.checked_add(64).ok_or(io::ErrorKind::InvalidInput)?;
    reader.seek(SeekFrom::Start(pos))?;
    let mut block = vec![0; len];
    reader.read_exact(&mut block)?;
    Ok(block)
}

struct Stream {
    source: Source,
    mime: &'static str,
    total: u64,
    host: String,
    path: String,
    stopped: AtomicBool,
}

pub struct Bridge {
    video: Arc<Stream>,
    workers: Vec<JoinHandle<()>>,
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.video.stopped.store(true, Ordering::Release);
        for worker in self.workers.drain(..) {
            worker.thread().unpark();
            let _ = worker.join();
        }
    }
}

impl Bridge {
    pub fn open(session: Session, id: String) -> Reply<(Self, String)> {
        Self::start(session, id, false)
    }

    pub fn open_remote(session: Session, id: String) -> Reply<(Self, String)> {
        Self::start(session, id, true)
    }

    pub fn open_shared(session: Session, id: &str, name: &str) -> Reply<(Self, String)> {
        let mime = media_type(name).ok_or("Format incompatible")?;
        let mut guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_mut().ok_or(LOCKED)?;
        let (size, reader) = drive
            .shared_reader(id, name)
            .map_err(|_| "Lecture partagée impossible")?;
        if crate::shared_format(name, size) != Some(crate::Preview::Media) {
            return Err("Taille de média invalide".into());
        }
        let source = Source::Remote(Mutex::new(Box::new(reader)));
        Self::listen(source, mime, size).map_err(|_| FAILURE.into())
    }

    fn start(session: Session, id: String, remote: bool) -> Reply<(Self, String)> {
        let guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_ref().ok_or(LOCKED)?;
        let entry = drive
            .list()
            .into_iter()
            .find(|e| !e.folder && e.id == id && e.size > 0)
            .ok_or("Média introuvable")?;
        let mime = media_type(&entry.name).ok_or("Média incompatible")?;
        let source = if remote || entry.copied {
            if !entry.copied {
                return Err("Copie S3 indisponible".into());
            }
            let reader = drive
                .remote_reader(&id)
                .map_err(|_| "Lecture S3 impossible")?;
            Source::Remote(Mutex::new(Box::new(reader)))
        } else {
            Source::Local(session.clone(), id)
        };
        drop(guard);
        Self::listen(source, mime, entry.size).map_err(|_| FAILURE.into())
    }

    fn listen(source: Source, mime: &'static str, total: u64) -> io::Result<(Self, String)> {
        let listener = Arc::new(TcpListener::bind(("127.0.0.1", 0))?);
        listener.set_nonblocking(true)?;
        let host = listener.local_addr()?.to_string();
        let mut token = [0; 32];
        getrandom::fill(&mut token).map_err(|_| io::Error::other(FAILURE))?;
        let path = format!("/{}", hex::encode(token));
        let url = format!("http://{host}{path}");
        let video = Arc::new(Stream {
            source,
            mime,
            total,
            host,
            path,
            stopped: AtomicBool::new(false),
        });
        let mut bridge = Self {
            video,
            workers: Vec::new(),
        };
        for _ in 0..3 {
            let socket = listener.clone();
            let video = bridge.video.clone();
            bridge.workers.push(thread::Builder::new().spawn(move || {
                while !video.stopped.load(Ordering::Acquire) {
                    match socket.accept() {
                        Ok((client, _)) => {
                            let _ = video.serve(client);
                        }
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                            thread::park_timeout(Duration::from_millis(15))
                        }
                        Err(_) => break,
                    }
                }
            })?);
        }
        Ok((bridge, url))
    }
}

const HEADERS: &str = "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Origin: tauri://localhost\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\n";

impl Stream {
    fn active(&self) -> io::Result<()> {
        if self.stopped.load(Ordering::Acquire) {
            Err(io::ErrorKind::Interrupted.into())
        } else {
            Ok(())
        }
    }

    fn serve(&self, mut client: TcpStream) -> io::Result<()> {
        client.set_nonblocking(false)?;
        client.set_read_timeout(Some(Duration::from_millis(800)))?;
        client.set_write_timeout(Some(Duration::from_secs(1)))?;
        let mut raw = [0; 16384];
        let mut n = 0;
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            self.active()?;
            if Instant::now() > deadline || n == raw.len() {
                return Ok(());
            }
            let count = client.read(&mut raw[n..])?;
            if count == 0 {
                return Ok(());
            }
            n += count;
            if raw[..n].windows(4).any(|s| s == b"\r\n\r\n") {
                break;
            }
        }
        self.active()?;
        let request = match protocol::parse(&raw[..n], &self.host, &self.path, self.total) {
            Ok(request) => request,
            Err(status) => {
                let range = if status == 416 {
                    format!("Content-Range: bytes */{}\r\n", self.total)
                } else {
                    String::new()
                };
                return write!(
                    client,
                    "HTTP/1.1 {status} Error\r\n{HEADERS}{range}Content-Length: 0\r\n\r\n"
                );
            }
        };
        let mut offset = request.start;
        let end = offset + request.len;
        let status = if request.status == 206 {
            format!(
                "206 Partial Content\r\nContent-Range: bytes {offset}-{}/{}",
                end - 1,
                self.total
            )
        } else {
            "200 OK".into()
        };
        write!(
            client,
            "HTTP/1.1 {status}\r\n{HEADERS}Content-Type: {}\r\nContent-Length: {}\r\n\r\n",
            self.mime, request.len
        )?;
        if request.head {
            return Ok(());
        }
        while offset < end {
            self.active()?;
            let len = (end - offset).min(512 * 1024) as usize;
            let block = match &self.source {
                Source::Local(session, id) => {
                    let session = session.lock().map_err(|_| io::Error::other(FAILURE))?;
                    self.active()?;
                    session
                        .as_ref()
                        .ok_or_else(|| io::Error::other(LOCKED))?
                        .range(id, offset, len)
                        .map_err(|_| io::Error::other(FAILURE))?
                }
                Source::Remote(reader) => {
                    let mut reader = reader.lock().map_err(|_| io::Error::other(FAILURE))?;
                    self.active()?;
                    remote_block(reader.as_mut(), offset, len)
                        .map_err(|_| io::Error::other(FAILURE))?
                }
            };
            if block.len() != len {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            let mut remaining = &block[..];
            while !remaining.is_empty() {
                self.active()?;
                let count = client.write(remaining)?;
                if count == 0 {
                    return Err(io::ErrorKind::WriteZero.into());
                }
                remaining = &remaining[count..];
            }
            offset += len as u64;
        }
        Ok(())
    }
}

#[test]
fn loopback_head_and_revoke() -> io::Result<()> {
    let (bridge, _) = Bridge::listen(
        Source::Local(Session::default(), String::new()),
        "video/webm",
        1024,
    )?;
    let host = bridge.video.host.clone();
    let mut client = TcpStream::connect(&host)?;
    client.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(
        client,
        "HEAD {} HTTP/1.1\r\nHost: {host}\r\n\r\n",
        bridge.video.path
    )?;
    let mut response = String::new();
    client.read_to_string(&mut response)?;
    assert!(response.starts_with("HTTP/1.1 200"));
    assert!(response.contains("Content-Length: 1024\r\n"));
    assert!(response.ends_with("\r\n\r\n"));
    let address = client.peer_addr()?;
    assert!(address.ip().is_loopback());
    drop(client);
    let stream = Arc::downgrade(&bridge.video);
    drop(bridge);
    // La session et son jeton doivent être libérés dès le retour de Drop.
    assert!(stream.upgrade().is_none(), "Session vidéo encore détenue");
    // Un fork parallèle peut conserver brièvement la socket jusqu’à exec.
    // Ne jamais renvoyer le jeton à un port potentiellement réattribué.
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match TcpStream::connect_timeout(&address, Duration::from_millis(100)) {
            Err(e) if e.kind() == io::ErrorKind::ConnectionRefused => return Ok(()),
            Err(e) => return Err(e),
            Ok(socket) => drop(socket),
        }
        assert!(
            Instant::now() < deadline,
            "Écoute vidéo persistante après révocation"
        );
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn remote_offsets_skip_prefix_and_reject_truncation() -> io::Result<()> {
    let mut bytes = vec![0; 64];
    bytes.extend_from_slice(b"abcd");
    let mut reader = io::Cursor::new(bytes);
    assert_eq!(remote_block(&mut reader, 2, 2)?, b"cd");
    assert_eq!(remote_block(&mut reader, 0, 3)?, b"abc");
    assert!(remote_block(&mut reader, 3, 2).is_err());
    assert!(remote_block(&mut reader, u64::MAX, 1).is_err());
    Ok(())
}
