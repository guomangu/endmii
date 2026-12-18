//! Read-only, revocable folder capability for the embedded Linux Drive.
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use rustix::fs::{CWD, Mode, OFlags, ResolveFlags, openat2};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    cell::RefCell,
    fs::{self, File, Metadata},
    os::unix::{
        fs::{FileExt, MetadataExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use webkit2gtk::{
    UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebView,
    WebViewExt,
};
type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "Nom non représentable ou chemin incompatible.";
const IO: &str = "Source illisible, déplacée ou modifiée. Choisissez à nouveau le dossier.";
const LIMIT: &str = "Limite dépassée (10 000 fichiers, 10 000 dossiers, 2 Tio par fichier, 64 niveaux, 16 Mio de chemins).";
const SPECIAL: &str = "Lien symbolique, montage imbriqué ou fichier spécial interdit.";
const EXPIRED: &str = "Sélection expirée. Choisissez à nouveau le dossier.";
const TIMEOUT: Duration = Duration::from_secs(900);

fn name(value: &std::ffi::OsStr) -> Result<&str> {
    value
        .to_str()
        .filter(|s| {
            !matches!(*s, "" | "." | "..")
                && !s.contains(['/', '\\'])
                && !s.chars().any(char::is_control)
        })
        .ok_or(INVALID)
}
struct Entry {
    path: PathBuf,
    stamp: Metadata,
}
fn same(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.len() == b.len()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
        && a.mtime() == b.mtime()
        && a.mtime_nsec() == b.mtime_nsec()
}
struct Tree {
    root: File,
    label: String,
    entries: Vec<Entry>,
    count: usize,
    discovered: usize,
    path_bytes: usize,
}
impl Tree {
    fn scan(path: PathBuf, cancel: &AtomicBool) -> Result<Self> {
        let label = name(path.file_name().ok_or(INVALID)?)?.to_owned();
        // Pin the chosen directory. Subsequent requests never supply a path.
        let root = File::from(
            openat2(
                CWD,
                &path,
                OFlags::RDONLY | OFlags::CLOEXEC | OFlags::DIRECTORY,
                Mode::empty(),
                ResolveFlags::NO_SYMLINKS,
            )
            .map_err(|_| IO)?,
        );
        let mut tree = Self {
            root,
            label,
            entries: Vec::new(),
            count: 0,
            discovered: 1,
            path_bytes: 0,
        };
        tree.walk(PathBuf::new(), 1, cancel)?;
        Ok(tree)
    }
    fn open(&self, path: &Path) -> Result<File> {
        // O_PATH avoids opening FIFOs or devices. Reopen only this pinned, checked inode.
        let fd = openat2(
            &self.root,
            path,
            OFlags::PATH | OFlags::CLOEXEC,
            Mode::empty(),
            ResolveFlags::NO_SYMLINKS | ResolveFlags::BENEATH | ResolveFlags::NO_XDEV,
        )
        .map_err(|e| {
            if matches!(e, rustix::io::Errno::LOOP | rustix::io::Errno::XDEV) {
                SPECIAL
            } else {
                IO
            }
        })?;
        let file = File::from(fd);
        let info = file.metadata().map_err(|_| IO)?;
        if !info.is_dir() && !info.is_file() {
            return Err(SPECIAL);
        }
        File::open(format!("/proc/self/fd/{}", file.as_raw_fd())).map_err(|_| IO)
    }
    fn walk(&mut self, path: PathBuf, depth: usize, cancel: &AtomicBool) -> Result<()> {
        if cancel.load(Ordering::Relaxed) {
            return Err(EXPIRED);
        }
        self.path_bytes += path.as_os_str().len() + self.label.len() + 1;
        if depth > 64 || self.path_bytes > 16 * 1024 * 1024 {
            return Err(LIMIT);
        }
        let file = if path.as_os_str().is_empty() {
            self.root.try_clone().map_err(|_| IO)?
        } else {
            self.open(&path)?
        };
        let stamp = file.metadata().map_err(|_| IO)?;
        let dir = stamp.is_dir();
        if !dir {
            self.count += 1;
        }
        if self.count > 10_000
            || self.entries.len() + 1 - self.count > 10_000
            || (!dir && stamp.len() > 2_u64.pow(41))
        {
            return Err(LIMIT);
        }
        let index = self.entries.len();
        self.entries.push(Entry {
            path: path.clone(),
            stamp,
        });
        if dir {
            let mut names = Vec::new();
            for row in
                fs::read_dir(format!("/proc/self/fd/{}", file.as_raw_fd())).map_err(|_| IO)?
            {
                if cancel.load(Ordering::Relaxed) {
                    return Err(EXPIRED);
                }
                self.discovered += 1;
                if self.discovered > 20000 {
                    return Err(LIMIT);
                }
                names.push(name(&row.map_err(|_| IO)?.file_name())?.to_owned());
            }
            names.sort_unstable();
            for item in names {
                self.walk(path.join(item), depth + 1, cancel)?
            }
            if !same(
                &self.entries[index].stamp,
                &file.metadata().map_err(|_| IO)?,
            ) {
                return Err(IO);
            }
        }
        Ok(())
    }
    fn page(&self, offset: usize) -> Result<Value> {
        let rows = self
            .entries
            .get(offset..)
            .ok_or(IO)?
            .iter()
            .take(64)
            .map(|entry| {
                let path = if entry.path.as_os_str().is_empty() {
                    PathBuf::from(&self.label)
                } else {
                    Path::new(&self.label).join(&entry.path)
                };
                let m = &entry.stamp;
                json!([
                    path,
                    m.is_dir(),
                    m.len(),
                    (m.mtime()
                        .saturating_mul(1000)
                        .saturating_add(m.mtime_nsec() / 1_000_000))
                    .max(0)
                ])
            })
            .collect::<Vec<_>>();
        Ok(json!({"done":offset+rows.len()==self.entries.len(),"rows":rows}))
    }
    // A queued selection may have changed before the user confirmed it.
    fn verify(&self, cancel: &AtomicBool) -> Result<Value> {
        for entry in &self.entries {
            if cancel.load(Ordering::Relaxed) {
                return Err(EXPIRED);
            }
            let source = if entry.path.as_os_str().is_empty() {
                self.root.try_clone().map_err(|_| IO)?
            } else {
                self.open(&entry.path)?
            };
            if !same(&entry.stamp, &source.metadata().map_err(|_| IO)?) {
                return Err(IO);
            }
        }
        Ok(Value::Bool(true))
    }
    fn read(&self, index: usize, offset: u64, length: usize) -> Result<Value> {
        let entry = self.entries.get(index).ok_or(IO)?;
        if !entry.stamp.is_file()
            || length > 512 * 1024
            || offset > entry.stamp.len()
            || length as u64 > entry.stamp.len() - offset
        {
            return Err(IO);
        }
        let source = self.open(&entry.path)?;
        let verify = || {
            if same(&entry.stamp, &source.metadata().map_err(|_| IO)?) {
                Ok(())
            } else {
                Err(IO)
            }
        };
        verify()?;
        let mut bytes = vec![0; length];
        source.read_exact_at(&mut bytes, offset).map_err(|_| IO)?;
        verify()?;
        Ok(Value::String(glib::base64_encode(&bytes).to_string()))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    cap: String,
    token: String,
    id: u64,
    action: String,
    #[serde(default)]
    index: usize,
    #[serde(default)]
    offset: u64,
    #[serde(default)]
    length: usize,
}

struct Grant {
    token: String,
    chooser: Option<gtk::FileChooserNative>,
    cancel: Arc<AtomicBool>,
    tree: Option<Arc<Tree>>,
    touched: Instant,
    busy: bool,
}
impl Drop for Grant {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
        if let Some(dialog) = self.chooser.take() {
            dialog.destroy()
        }
    }
}
type State = Rc<RefCell<Option<Grant>>>;
fn reply(view: &WebView, request: &Request, result: Result<Value>) {
    let value = match result {
        Ok(data) => json!({"data":data}),
        Err(message) => json!({"error":message}),
    };
    let script = format!(
        "window.guuuDirectoryReturn?.('{}',{},{});",
        request.token, request.id, value
    );
    view.evaluate_javascript(&script, None, None, None::<&gio::Cancellable>, |_| {});
}
fn chooser(window: &gtk::Window) -> gtk::FileChooserNative {
    let dialog = gtk::FileChooserNative::new(
        Some("Importer un dossier"),
        Some(window),
        gtk::FileChooserAction::SelectFolder,
        Some("Choisir ce dossier"),
        Some("Annuler"),
    );
    dialog.set_select_multiple(false);
    dialog.set_local_only(true);
    dialog.set_create_folders(false);
    dialog.set_modal(true);
    dialog
}
fn select(window: &gtk::Window, view: &WebView, state: &State, req: Request, root: String) {
    let dialog = chooser(window);
    let cancel = Arc::new(AtomicBool::new(false));
    state.replace(Some(Grant {
        token: req.token.clone(),
        chooser: Some(dialog.clone()),
        cancel: cancel.clone(),
        tree: None,
        touched: Instant::now(),
        busy: true,
    }));
    let pending = Rc::downgrade(state);
    let weak = view.downgrade();
    let req = RefCell::new(Some(req));
    dialog.connect_response(move |dialog, response| {
        let (Some(req), Some(state), Some(view)) = (req.take(), pending.upgrade(), weak.upgrade())
        else {
            return;
        };
        if view.uri().as_deref() != Some(root.as_str()) {
            return;
        }
        let path = dialog.filename();
        {
            let mut lock = state.borrow_mut();
            let Some(grant) = lock.as_mut().filter(|g| g.token == req.token) else {
                return;
            };
            grant.chooser.take();
        }
        dialog.destroy();
        if response != gtk::ResponseType::Accept {
            state.take();
            return reply(&view, &req, Ok(Value::Null));
        }
        let cancel = cancel.clone();
        let weak = weak.clone();
        let root = root.clone();
        glib::MainContext::default().spawn_local(async move {
            let result = gio::spawn_blocking(move || Tree::scan(path.ok_or(IO)?, &cancel))
                .await
                .unwrap_or(Err(IO));
            let Some(view) = weak
                .upgrade()
                .filter(|v| v.uri().as_deref() == Some(root.as_str()))
            else {
                return;
            };
            let mut lock = state.borrow_mut();
            let Some(grant) = lock.as_mut().filter(|g| g.token == req.token) else {
                return;
            };
            match result {
                Ok(tree) => {
                    grant.busy = false;
                    grant.tree = Some(Arc::new(tree));
                    reply(&view, &req, Ok(json!(true)))
                }
                Err(e) => {
                    lock.take();
                    reply(&view, &req, Err(e))
                }
            }
        });
    });
    dialog.show();
}
fn handle(window: &gtk::Window, view: &WebView, state: &State, req: Request, root: String) {
    if req.action == "pick" && state.borrow().is_none() {
        return select(window, view, state, req, root);
    }
    let mut lock = state.borrow_mut();
    let Some(grant) = lock.as_mut().filter(|g| g.token == req.token) else {
        return reply(view, &req, Err(EXPIRED));
    };
    if req.action == "close" || grant.touched.elapsed() >= TIMEOUT {
        let old = lock.take();
        drop(lock);
        drop(old);
        return reply(view, &req, Err(EXPIRED));
    }
    if grant.busy {
        return reply(view, &req, Err(IO));
    }
    let Some(tree) = grant.tree.clone() else {
        return reply(view, &req, Err(IO));
    };
    grant.touched = Instant::now();
    if req.action == "page" {
        return reply(view, &req, tree.page(req.index));
    }
    let verify = req.action == "verify";
    if req.action != "read" && !verify {
        return reply(view, &req, Err(IO));
    }
    let cancel = grant.cancel.clone();
    grant.busy = true;
    let state = state.clone();
    let weak = view.downgrade();
    glib::MainContext::default().spawn_local(async move {
        let result = gio::spawn_blocking(move || {
            if verify {
                tree.verify(&cancel)
            } else {
                tree.read(req.index, req.offset, req.length)
            }
        })
        .await
        .unwrap_or(Err(IO));
        let Some(view) = weak
            .upgrade()
            .filter(|v| v.uri().as_deref() == Some(root.as_str()))
        else {
            return;
        };
        if let Some(grant) = state.borrow_mut().as_mut().filter(|g| g.token == req.token) {
            grant.busy = false;
            reply(&view, &req, result)
        }
    });
}

pub(super) fn attach(window: &gtk::Window, view: &WebView, root: &str) {
    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut bytes = [0; 32];
    if getrandom::fill(&mut bytes).is_err() {
        return;
    }
    let cap = hex::encode(bytes);
    let source = include_str!("directory.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let state: State = Rc::default();
    let expired = Rc::downgrade(&state);
    glib::timeout_add_seconds_local(15, move || {
        let Some(state) = expired.upgrade() else {
            return glib::ControlFlow::Break;
        };
        if state
            .borrow()
            .as_ref()
            .is_some_and(|g| g.touched.elapsed() >= TIMEOUT)
        {
            state.take();
        }
        glib::ControlFlow::Continue
    });
    let clear = state.clone();
    view.connect_load_changed(move |_, event| {
        if event == webkit2gtk::LoadEvent::Started {
            clear.take();
        }
    });
    let clear = state.clone();
    window.connect_destroy(move |_| {
        clear.take();
    });
    let weak = view.downgrade();
    let parent = window.downgrade();
    let expected = root.to_owned();
    manager.connect_script_message_received(Some("guuuDirectory"), move |_, message| {
        let (Some(view), Some(window)) = (weak.upgrade(), parent.upgrade()) else {
            return;
        };
        if view.uri().as_deref() != Some(expected.as_str()) {
            return;
        }
        let Some(value) = message.js_value().filter(|v| v.is_string()) else {
            return;
        };
        let raw = value.to_str();
        if raw.len() > 512 {
            return;
        }
        let Ok(req) = serde_json::from_str::<Request>(&raw) else {
            return;
        };
        if req.cap != cap
            || req.token.len() != 64
            || !req.token.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return;
        }
        handle(&window, &view, &state, req, expected.clone());
    });
    if manager.register_script_message_handler("guuuDirectory") {
        manager.add_script(&UserScript::new(
            &source,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::os::unix::net::UnixListener;

    #[test]
    fn nested_and_empty() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Essai GUUU");
        fs::create_dir_all(root.join("Musique/Été")).unwrap();
        fs::create_dir_all(root.join("Vidéos")).unwrap();
        fs::create_dir_all(root.join("Vide")).unwrap();
        fs::write(root.join("Musique/Été/commun.txt"), b"first").unwrap();
        fs::write(root.join("Vidéos/commun.txt"), b"second").unwrap();
        fs::write(root.join("Vidéos/zéro.bin"), b"").unwrap();
        fs::write(root.join("notes.txt"), b"notes").unwrap();
        let tree = Tree::scan(root.clone(), &AtomicBool::new(false)).unwrap();
        let page = tree.page(0).unwrap();
        let rows = page["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 9);
        assert_eq!(rows[0][0], "Essai GUUU");
        assert_eq!(tree.count, 4);
        assert_eq!(tree.verify(&AtomicBool::new(false)).unwrap(), true);
        assert!(tree.verify(&AtomicBool::new(true)).is_err());
        let idx = |path: &str| rows.iter().position(|row| row[0] == path).unwrap();
        assert_eq!(rows[idx("Essai GUUU/Vide")][1], true);
        let a = idx("Essai GUUU/Musique/Été/commun.txt");
        let b = idx("Essai GUUU/Vidéos/commun.txt");
        let z = idx("Essai GUUU/Vidéos/zéro.bin");
        assert_eq!(tree.read(a, 1, 3).unwrap(), "aXJz");
        assert_eq!(tree.read(b, 0, 6).unwrap(), "c2Vjb25k");
        assert_eq!(tree.read(z, 0, 0).unwrap(), "");
        assert!(tree.read(b, u64::MAX, 1).is_err());
        assert!(tree.read(b, 0, 7).is_err());
        assert!(tree.read(0, 0, 0).is_err());
        fs::write(root.join("Vidéos/zéro.bin"), b"changed").unwrap();
        assert!(tree.read(z, 0, 0).is_err());
        assert!(tree.verify(&AtomicBool::new(false)).is_err());
        fs::rename(root.join("Musique"), root.join("Original")).unwrap();
        symlink(root.join("Original"), root.join("Musique")).unwrap();
        assert!(tree.read(a, 0, 2).is_err());
        assert!(Tree::scan(root, &AtomicBool::new(false)).is_err());
    }
    #[test]
    fn rejects_unsafe_sources() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let scan = || Tree::scan(root.into(), &AtomicBool::new(false));
        assert!(Tree::scan(root.into(), &AtomicBool::new(true)).is_err());
        let special = root.join("socket");
        let _listener = UnixListener::bind(&special).unwrap();
        assert!(matches!(scan(), Err(SPECIAL)));
        fs::remove_file(special).unwrap();
        symlink(root.parent().unwrap(), root.join("link")).unwrap();
        assert!(matches!(scan(), Err(SPECIAL)));
        fs::remove_file(root.join("link")).unwrap();
        assert!(name(std::ffi::OsStr::new("..")).is_err());
        fs::write(root.join("bad\\segment"), []).unwrap();
        assert!(matches!(scan(), Err(INVALID)));
    }
    #[test]
    fn pages_and_sparse_file() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for i in 0..70 {
            fs::write(root.join(format!("{i:02}")), []).unwrap()
        }
        let big = File::create(root.join("huge")).unwrap();
        big.set_len(1 << 40).unwrap();
        big.write_all_at(b"end", (1 << 40) - 3).unwrap();
        let tree = Tree::scan(root.into(), &AtomicBool::new(false)).unwrap();
        assert_eq!(tree.page(0).unwrap()["done"], false);
        assert_eq!(tree.page(64).unwrap()["rows"].as_array().unwrap().len(), 8);
        assert_eq!(tree.read(71, (1 << 40) - 3, 3).unwrap(), "ZW5k");
        assert!(tree.read(71, 0, 512 * 1024 + 1).is_err());
        big.set_len((1 << 41) + 1).unwrap();
        assert!(matches!(
            Tree::scan(root.into(), &AtomicBool::new(false)),
            Err(LIMIT)
        ));
    }
    #[test]
    #[ignore = "Nécessite le banc GTK isolé de sélection de dossiers"]
    fn native_selection() {
        use webkit2gtk::{WebContext, WebContextExt};
        assert_eq!(std::env::var("GUUU_DIRECTORY_TEST").as_deref(), Ok("1"));
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let url = std::env::var("GUUU_TEST_DIRECTORY_URL").unwrap();
        let port = url
            .strip_prefix("http://127.0.0.1:")
            .unwrap()
            .split_once('/')
            .unwrap()
            .0;
        assert!(port.parse::<u16>().is_ok() && !url.contains(['\'', '"', '\\', '@', '#', '?']));
        gtk::init().unwrap();
        let context = WebContext::new_ephemeral();
        assert!(context.is_ephemeral());
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        let view = WebView::with_context(&context);
        attach(&window, &view, &url);
        window.add(&view);
        window.show_all();
        view.grab_focus();
        view.load_uri(&url);
        let start = Instant::now();
        let mut step = 0;
        let mut pending = None;
        while start.elapsed() < Duration::from_secs(60) {
            while gtk::events_pending() {
                gtk::main_iteration_do(false);
            }
            let title = view.title().unwrap_or_default();
            if title == "DIRECTORY_OK" || title.starts_with("DIRECTORY_ERROR") {
                break;
            }
            if window.title().as_deref() != Some(title.as_str()) {
                window.set_title(&title)
            }
            let chooser = gtk::Window::list_toplevels()
                .into_iter()
                .filter_map(|w| w.downcast::<gtk::FileChooserDialog>().ok())
                .find(|w| w.is_visible());
            if let Some(dialog) = chooser {
                if step == 2 {
                    assert_eq!(dialog.action(), gtk::FileChooserAction::Open);
                } else {
                    assert_eq!(dialog.action(), gtk::FileChooserAction::SelectFolder);
                    assert!(!dialog.selects_multiple());
                }
                let target = match step {
                    0 => Some(home.join("Essai GUUU")),
                    1 | 2 => None,
                    3 => Some(home.join("Essai GUUU/Vide")),
                    4 => Some(home.join("Invalide")),
                    _ => panic!("Unexpected extra dialog"),
                };
                if let Some(path) = target {
                    if pending.is_none() {
                        assert!(dialog.set_filename(&path));
                        pending = Some(Instant::now());
                    } else if dialog.filename().as_ref() == Some(&path)
                        && pending.is_some_and(|then: Instant| {
                            then.elapsed() > Duration::from_millis(300)
                        })
                    {
                        dialog.response(gtk::ResponseType::Accept);
                        pending = None;
                        step += 1;
                    }
                } else {
                    dialog.response(gtk::ResponseType::Cancel);
                    step += 1;
                }
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(view.title().as_deref(), Some("DIRECTORY_OK"), "step {step}");
        assert_eq!(step, 5);
        window.close();
    }
}
