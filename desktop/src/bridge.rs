//! Une ressource éphémère par lecture. Aucun chemin local dans la requête.
use crate::{FAILURE, LOCKED, Reply, Session, media_type, protocol};
use std::{
    io::{self, Read, Seek, SeekFrom, Write},
    net::{Ipv4Addr, TcpListener, TcpStream, UdpSocket},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime},
};

// Instant résiste aux corrections de l’heure. L’échéance civile inclut
// la veille sous Linux. Une seule limite dépassée retire l’accès.
#[derive(Clone, Copy)]
pub(crate) enum Deadline {
    Timed(Instant, SystemTime),
    UntilStopped,
}
impl Deadline {
    pub(crate) fn new(limit: Duration) -> Self {
        Self::Timed(Instant::now() + limit, SystemTime::now() + limit)
    }
    pub(crate) fn unlimited() -> Self {
        Self::UntilStopped
    }
    pub(crate) fn expired(self) -> bool {
        matches!(self, Self::Timed(monotonic,wall) if Instant::now() >= monotonic || SystemTime::now() >= wall)
    }
    pub(crate) fn wait(self) -> Duration {
        let tick = Duration::from_secs(1);
        match self {
            Self::Timed(monotonic, _) => monotonic
                .saturating_duration_since(Instant::now())
                .min(tick),
            Self::UntilStopped => tick,
        }
    }
}
#[test]
fn cast_expires_on_either_clock() {
    let delay = Duration::from_secs(120);
    assert!(!Deadline::new(delay).expired());
    assert!(Deadline::Timed(Instant::now() + delay, SystemTime::now()).expired());
    assert!(Deadline::Timed(Instant::now(), SystemTime::now() + delay).expired());
    assert!(!Deadline::unlimited().expired());
    assert_eq!(Deadline::unlimited().wait(), Duration::from_secs(1));
}

type PortableReader = Box<dyn Fn(u64, usize) -> io::Result<Vec<u8>> + Send + Sync>;

pub(crate) trait MediaReader: Read + Seek + Send {}
impl<T: Read + Seek + Send> MediaReader for T {}

enum Source {
    Portable(PortableReader),
    Rendered(zeroize::Zeroizing<Vec<u8>>),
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
    receiver: Option<Ipv4Addr>,
    google_cast: bool,
    expires: Option<Deadline>,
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

fn route(receiver: Ipv4Addr) -> io::Result<Ipv4Addr> {
    if !receiver.is_private() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    // UDP connecté sans envoi. Le noyau choisit l'adresse de sortie.
    let route = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    route.connect((receiver, 9))?;
    match route.local_addr()?.ip() {
        std::net::IpAddr::V4(ip) if ip.is_private() && ip != receiver => Ok(ip),
        _ => Err(io::ErrorKind::AddrNotAvailable.into()),
    }
}

fn image_type(name: &str) -> Option<&'static str> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn text_page(text: &str, page: u32) -> Option<Vec<String>> {
    const ROWS: usize = 30;
    let start = usize::try_from(page.checked_sub(1)?)
        .ok()?
        .checked_mul(ROWS)?;
    let mut result = Vec::new();
    let mut index = 0;
    for line in text.split('\n') {
        let mut chars = line.chars();
        loop {
            let part: String = chars
                .by_ref()
                .take(90)
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect();
            if index >= start {
                result.push(part)
            }
            index += 1;
            if result.len() == ROWS {
                return Some(result);
            }
            if chars.as_str().is_empty() {
                break;
            }
        }
    }
    (!result.is_empty()).then_some(result)
}

fn render_text(bytes: &[u8], page: u32) -> anyhow::Result<Vec<u8>> {
    use gtk::{
        cairo::{Context, FontSlant, FontWeight, Format, ImageSurface},
        gdk_pixbuf::{Colorspace, Pixbuf},
    };
    const WIDTH: i32 = 1920;
    const HEIGHT: i32 = 1080;
    let lines = text_page(std::str::from_utf8(bytes)?, page)
        .ok_or_else(|| anyhow::anyhow!("Page absente"))?;
    let mut surface = ImageSurface::create(Format::Rgb24, WIDTH, HEIGHT)?;
    let context = Context::new(&surface)?;
    context.set_source_rgb(0.06, 0.10, 0.16);
    context.paint()?;
    context.set_source_rgb(0.95, 0.97, 1.);
    context.select_font_face("monospace", FontSlant::Normal, FontWeight::Normal);
    context.set_font_size(28.);
    for (row, line) in lines.iter().enumerate() {
        context.move_to(72., 70. + row as f64 * 32.);
        context.show_text(line)?;
    }
    drop(context);
    let mut rgb = Vec::with_capacity((WIDTH * HEIGHT * 3) as usize);
    let data = surface
        .data()
        .map_err(|_| anyhow::anyhow!("Image indisponible"))?;
    for pixel in data.as_chunks::<4>().0 {
        let value = u32::from_ne_bytes(*pixel);
        rgb.extend_from_slice(&value.to_be_bytes()[1..]);
    }
    let pixbuf = Pixbuf::from_mut_slice(rgb, Colorspace::Rgb, false, 8, WIDTH, HEIGHT, WIDTH * 3);
    Ok(pixbuf.save_to_bufferv("png", &[])?)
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
        Self::bind(
            source,
            mime,
            total,
            Ipv4Addr::LOCALHOST,
            None,
            false,
            Deadline::new(Duration::ZERO),
        )
    }

    #[cfg(test)]
    pub(crate) fn fake_cast(deadline: Deadline) -> Self {
        Self::bind(
            Source::Rendered(zeroize::Zeroizing::new(vec![0])),
            "image/png",
            1,
            Ipv4Addr::LOCALHOST,
            Some(Ipv4Addr::LOCALHOST),
            false,
            deadline,
        )
        .unwrap()
        .0
    }

    pub fn portable_cast(
        size: u64,
        reader: PortableReader,
        mime: &'static str,
        receiver: Ipv4Addr,
        google: bool,
        deadline: Deadline,
    ) -> Reply<(Self, String)> {
        let local = route(receiver).map_err(|_| "Récepteur hors réseau privé")?;
        Self::bind(
            Source::Portable(reader),
            mime,
            size,
            local,
            Some(receiver),
            google,
            deadline,
        )
        .map_err(|_| FAILURE.into())
    }

    pub fn cast(
        session: Session,
        id: &str,
        page: u32,
        receiver: Ipv4Addr,
        google_cast: bool,
        deadline: Deadline,
    ) -> Reply<(Self, String, String)> {
        let local = route(receiver).map_err(|_| "Récepteur hors réseau privé")?;
        let guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_ref().ok_or(LOCKED)?;
        let entry = drive
            .list()
            .into_iter()
            .find(|e| !e.folder && e.id == id)
            .ok_or("Fichier absent")?;
        let (source, mime, size) = if let Some(mime) = media_type(&entry.name) {
            if page != 0 || entry.size == 0 {
                return Err("Page média invalide".into());
            }
            let source = if entry.copied {
                let reader = drive
                    .remote_reader(id)
                    .map_err(|_| "Lecture S3 impossible")?;
                Source::Remote(Mutex::new(Box::new(reader)))
            } else {
                Source::Local(session.clone(), id.into())
            };
            drop(guard);
            (source, mime, entry.size)
        } else {
            drop(guard);
            let pdf = entry.name.to_ascii_lowercase().ends_with(".pdf");
            let kind =
                crate::allowed(&entry.name, entry.size, pdf).ok_or("Format non pris en charge")?;
            if (kind == crate::Preview::Image) != (page == 0) {
                return Err("Numéro de page invalide".into());
            }
            let bytes = crate::read_preview(&session, id, entry.copied, pdf)?;
            let (bytes, mime) = match kind {
                crate::Preview::Image => (bytes, image_type(&entry.name).ok_or(FAILURE)?),
                crate::Preview::Pdf => {
                    let mut frame =
                        crate::pdf::render(bytes, page).map_err(|_| "Page PDF indisponible")?;
                    if frame.len() <= 4 {
                        return Err(FAILURE.into());
                    }
                    frame.drain(..4);
                    (frame, "image/png")
                }
                crate::Preview::Text | crate::Preview::Office => {
                    let text = zeroize::Zeroizing::new(bytes);
                    (
                        render_text(&text, page).map_err(|_| "Page de texte indisponible")?,
                        "image/png",
                    )
                }
                _ => return Err(FAILURE.into()),
            };
            let size = bytes.len() as u64;
            (Source::Rendered(zeroize::Zeroizing::new(bytes)), mime, size)
        };
        let (bridge, url) = Self::bind(
            source,
            mime,
            size,
            local,
            Some(receiver),
            google_cast,
            deadline,
        )
        .map_err(|_| FAILURE)?;
        Ok((bridge, url, mime.into()))
    }

    fn bind(
        source: Source,
        mime: &'static str,
        total: u64,
        local: Ipv4Addr,
        receiver: Option<Ipv4Addr>,
        google_cast: bool,
        deadline: Deadline,
    ) -> io::Result<(Self, String)> {
        let listener = Arc::new(TcpListener::bind((local, 0))?);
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
            receiver,
            google_cast,
            expires: receiver.map(|_| deadline),
        });
        let mut bridge = Self {
            video,
            workers: Vec::new(),
        };
        for _ in 0..3 {
            let socket = listener.clone();
            let video = bridge.video.clone();
            bridge.workers.push(thread::Builder::new().spawn(move || {
                while video.active().is_ok() {
                    match socket.accept() {
                        Ok((client, peer)) => {
                            if video.receiver.is_some_and(|expected| peer.ip() != expected) {
                                continue;
                            }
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
        if self.stopped.load(Ordering::Acquire) || self.expires.is_some_and(Deadline::expired) {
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
        let cast_headers;
        let (headers, parsed) = if self.receiver.is_some() {
            let origin = if self.google_cast {
                "https://www.gstatic.com".to_owned()
            } else {
                format!("http://{}", self.host)
            };
            let parsed = protocol::headers(&raw[..n], &self.host, &origin).and_then(|req| {
                if req.path != self.path {
                    return Err(404);
                }
                req.select(self.total)
            });
            let mode = if self.mime.starts_with("image/") {
                "Interactive"
            } else {
                "Streaming"
            };
            cast_headers = if self.google_cast {
                "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: https://www.gstatic.com\r\nAccess-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n".to_owned()
            } else {
                format!(
                    "Connection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nAccept-Ranges: bytes\r\ncontentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0\r\ntransferMode.dlna.org: {mode}\r\n"
                )
            };
            (cast_headers.as_str(), parsed)
        } else {
            (
                HEADERS,
                protocol::parse(&raw[..n], &self.host, &self.path, self.total),
            )
        };
        self.respond(client, headers, parsed)
    }

    fn respond(
        &self,
        mut client: TcpStream,
        headers: &str,
        parsed: Result<protocol::Request, u16>,
    ) -> io::Result<()> {
        self.active()?;
        let request = match parsed {
            Ok(request) => request,
            Err(status) => {
                let range = if status == 416 {
                    format!("Content-Range: bytes */{}\r\n", self.total)
                } else {
                    String::new()
                };
                return write!(
                    client,
                    "HTTP/1.1 {status} Error\r\n{headers}{range}Content-Length: 0\r\n\r\n"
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
            "HTTP/1.1 {status}\r\n{headers}Content-Type: {}\r\nContent-Length: {}\r\n\r\n",
            self.mime, request.len
        )?;
        if request.head {
            return Ok(());
        }
        while offset < end {
            self.active()?;
            let cap = if matches!(&self.source, Source::Portable(_)) {
                256 * 1024
            } else {
                512 * 1024
            };
            let len = (end - offset).min(cap) as usize;
            let block = match &self.source {
                Source::Portable(reader) => reader(offset, len)?,
                Source::Rendered(bytes) => bytes[offset as usize..offset as usize + len].to_vec(),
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
            let block = zeroize::Zeroizing::new(block);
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

#[test]
fn cast_addresses_and_text() {
    assert!(route(Ipv4Addr::LOCALHOST).is_err());
    assert!(route(Ipv4Addr::new(192, 0, 2, 1)).is_err());
    assert!(route(Ipv4Addr::UNSPECIFIED).is_err());
    let text = "a".repeat(90 * 30) + "é";
    assert!(text_page(&text, 0).is_none());
    assert_eq!(text_page(&text, 1).unwrap().len(), 30);
    assert_eq!(text_page(&text, 2).unwrap(), ["é"]);
    assert!(text_page(&text, 3).is_none());
}

#[test]
fn cast_loopback_range_and_origin() -> io::Result<()> {
    let (bridge, _) = Bridge::bind(
        Source::Rendered(zeroize::Zeroizing::new(b"abc".to_vec())),
        "image/png",
        3,
        Ipv4Addr::LOCALHOST,
        Some(Ipv4Addr::LOCALHOST),
        false,
        Deadline::new(Duration::from_secs(60)),
    )?;
    let host = &bridge.video.host;
    let call = |method: &str, extra: &str| -> io::Result<String> {
        let mut client = TcpStream::connect(host)?;
        client.set_read_timeout(Some(Duration::from_secs(5)))?;
        write!(
            client,
            "{method} {} HTTP/1.1\r\nHost: {host}\r\nRange: bytes=1-\r\n{extra}\r\n",
            bridge.video.path
        )?;
        let mut response = String::new();
        client.read_to_string(&mut response)?;
        Ok(response)
    };
    let head = call(
        "HEAD",
        "getcontentFeatures.dlna.org: 1\r\ntransferMode.dlna.org: Interactive\r\n",
    )?;
    assert!(head.starts_with("HTTP/1.1 200"));
    assert!(head.contains("Accept-Ranges: bytes\r\n"));
    assert!(head.contains("contentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0\r\n"));
    assert!(head.contains("transferMode.dlna.org: Interactive\r\n"));
    assert!(head.ends_with("\r\n\r\n"));
    let reply = call("GET", "")?;
    assert!(reply.starts_with("HTTP/1.1 206"));
    assert!(reply.ends_with("\r\n\r\nbc"));
    assert!(!reply.contains("Access-Control-Allow-Origin"));
    assert!(call("GET", "Origin: https://example.invalid\r\n")?.starts_with("HTTP/1.1 403"));
    Ok(())
}

#[test]
fn cast_renders_text_png() -> anyhow::Result<()> {
    let png = render_text("Échantillon GUUU".as_bytes(), 1)?;
    assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
    let image = gtk::gdk_pixbuf::Pixbuf::from_read(std::io::Cursor::new(png))?;
    assert_eq!((image.width(), image.height()), (1920, 1080));
    Ok(())
}

#[test]
fn window_over_authenticated_ranges() -> anyhow::Result<()> {
    // Une source de cinq secondes, puis extraction à partir de la troisième.
    let mut wav = b"RIFF".to_vec();
    wav.extend(80036_u32.to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16_u32.to_le_bytes());
    wav.extend([1, 0, 1, 0]);
    wav.extend(8000_u32.to_le_bytes());
    wav.extend(16000_u32.to_le_bytes());
    wav.extend([2, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend(80000_u32.to_le_bytes());
    wav.resize(80044, 0);
    let (_bridge, url) = Bridge::listen(
        Source::Rendered(zeroize::Zeroizing::new(wav)),
        "audio/wav",
        80044,
    )?;
    let segment = crate::window::extract(&url, 0, 2, false)?;
    assert!(segment.starts_with(b"OggS"));
    // Trois secondes d'Opus CBR à 128 kbit/s.
    assert!((47000..51000).contains(&segment.len()));
    Ok(())
}

// Le lecteur de la session complète ne crée pas de deuxième port.
#[derive(Default)]
pub struct WebPlayer(Option<Arc<Stream>>);

impl WebPlayer {
    pub fn close(&mut self) {
        if let Some(stream) = self.0.take() {
            stream.stopped.store(true, Ordering::Release);
        }
    }

    pub fn open(
        &mut self,
        session: Session,
        id: String,
        remote: bool,
        name: Option<String>,
        host: String,
    ) -> Reply<String> {
        self.close();
        let mut guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_mut().ok_or(LOCKED)?;
        let (source, mime, total) = if let Some(name) = name {
            let mime = media_type(&name).ok_or("Format incompatible")?;
            let (total, reader) = drive
                .shared_reader(&id, &name)
                .map_err(|_| "Lecture partagée impossible")?;
            if crate::shared_format(&name, total) != Some(crate::Preview::Media) {
                return Err("Taille de média invalide".into());
            }
            (Source::Remote(Mutex::new(Box::new(reader))), mime, total)
        } else {
            let entry = drive
                .list()
                .into_iter()
                .find(|e| e.id == id && !e.folder && e.size > 0)
                .ok_or("Fichier absent")?;
            let mime = media_type(&entry.name).ok_or("Format incompatible")?;
            let source = if remote || entry.copied {
                if !entry.copied {
                    return Err("Copie S3 manquante".into());
                }
                let reader = drive
                    .remote_reader(&id)
                    .map_err(|_| "Lecture S3 impossible")?;
                Source::Remote(Mutex::new(Box::new(reader)))
            } else {
                Source::Local(session.clone(), id)
            };
            (source, mime, entry.size)
        };
        let mut token = [0; 32];
        getrandom::fill(&mut token).map_err(|_| FAILURE)?;
        let path = format!("/media/{}", hex::encode(token));
        self.0 = Some(Arc::new(Stream {
            source,
            mime,
            total,
            host,
            path: path.clone(),
            stopped: AtomicBool::new(false),
            receiver: None,
            google_cast: false,
            expires: None,
        }));
        Ok(path)
    }
}

pub fn serve_web(
    state: &Mutex<WebPlayer>,
    client: TcpStream,
    raw: &[u8],
    host: &str,
) -> io::Result<()> {
    let stream = state
        .lock()
        .map_err(|_| io::Error::other(FAILURE))?
        .0
        .clone();
    let mut client = client;
    client.set_write_timeout(Some(Duration::from_secs(3)))?;
    let Some(stream) = stream.filter(|s| s.host == host) else {
        return client.write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n");
    };
    let parsed = protocol::headers(raw, host, &format!("http://{host}")).and_then(|headers| {
        if headers.post || headers.path != stream.path {
            return Err(403);
        }
        headers.select(stream.total)
    });
    stream.respond(client,"Connection: close\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\nCross-Origin-Resource-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nAccept-Ranges: bytes\r\n",parsed)
}

#[test]
fn cast_portable_large_seek_reads_only_requested_range() -> io::Result<()> {
    let start = 5_u64 << 30;
    let size = start + 262145;
    let calls = Arc::new(Mutex::new(Vec::new()));
    let log = calls.clone();
    let (bridge, _) = Bridge::bind(
        Source::Portable(Box::new(move |offset, len| {
            log.lock().unwrap().push((offset, len));
            Ok(vec![42; len])
        })),
        "video/mp4",
        size,
        Ipv4Addr::LOCALHOST,
        Some(Ipv4Addr::LOCALHOST),
        false,
        Deadline::unlimited(),
    )?;
    let host = &bridge.video.host;
    let mut client = TcpStream::connect(host)?;
    client.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(
        client,
        "GET {} HTTP/1.1\r\nHost: {host}\r\nRange: bytes={start}-\r\n\r\n",
        bridge.video.path
    )?;
    let mut response = String::new();
    client.read_to_string(&mut response)?;
    let (head, body) = response.split_once("\r\n\r\n").unwrap();
    assert!(head.starts_with("HTTP/1.1 206"));
    assert_eq!(body, "*".repeat(262145));
    assert_eq!(
        *calls.lock().unwrap(),
        vec![(start, 262144), (start + 262144, 1)]
    );
    Ok(())
}
