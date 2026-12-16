//! Sélection mixte dans une seule fenêtre GTK. Aucun chemin ne traverse l’IPC.
use crate::Reply;
use gtk::{ResponseType, gdk, glib, prelude::*};
use std::{
    cell::RefCell,
    fs,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Mutex, mpsc},
};
use tauri::Manager;

const UNAVAILABLE: &str = "Sélecteur de fichiers indisponible";
static ACTIVE: Mutex<()> = Mutex::new(());

pub fn select(app: &tauri::AppHandle) -> Reply<Vec<PathBuf>> {
    let _guard = ACTIVE
        .try_lock()
        .map_err(|_| "Une sélection est déjà ouverte")?;
    let (tx, rx) = mpsc::channel();
    let window = app.get_webview_window("main").ok_or(UNAVAILABLE)?;
    app.run_on_main_thread(move || {
        let result = window
            .gtk_window()
            .map(|parent| pick(&parent))
            .map_err(|_| UNAVAILABLE.to_owned());
        let _ = tx.send(result);
    })
    .map_err(|_| UNAVAILABLE)?;
    rx.recv().map_err(|_| UNAVAILABLE)?
}

struct Item {
    path: PathBuf,
    folder: bool,
    name: String,
}

fn entries(path: &Path) -> std::io::Result<(&Path, Vec<Item>)> {
    use std::io::ErrorKind;
    if !path.is_absolute()
        || path
            .components()
            .any(|c| c == std::path::Component::ParentDir)
    {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut prefix = PathBuf::new();
    for part in path.components() {
        prefix.push(part);
        if fs::symlink_metadata(&prefix)?.is_symlink() {
            return Err(ErrorKind::InvalidInput.into());
        }
    }
    let root = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };
    let mut items = Vec::new();
    for (i, entry) in fs::read_dir(root)?.enumerate() {
        if i >= 10_000 {
            return Err(ErrorKind::FileTooLarge.into());
        }
        let entry = entry?;
        let kind = entry.file_type()?;
        if !(kind.is_dir() || kind.is_file()) {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if (name.starts_with('.') && entry.path() != path) || name.chars().any(char::is_control) {
            continue;
        }
        items.push(Item {
            path: entry.path(),
            folder: kind.is_dir(),
            name,
        });
    }
    items.sort_by_cached_key(|item| (!item.folder, item.name.to_lowercase()));
    Ok((root, items))
}

fn pick(parent: &gtk::ApplicationWindow) -> Vec<PathBuf> {
    let dialog = gtk::Dialog::with_buttons(
        Some("Importer dans GUUU"),
        Some(parent),
        gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
        &[
            ("Annuler", ResponseType::Cancel),
            ("Importer", ResponseType::Accept),
        ],
    );
    dialog.set_default_size(760, 540);
    dialog.set_response_sensitive(ResponseType::Accept, false);
    if let Some(button) = dialog.widget_for_response(ResponseType::Accept) {
        button.style_context().add_class("suggested-action");
    }
    let area = dialog.content_area();
    area.set_border_width(16);
    area.set_spacing(12);
    let toolbar = gtk::Box::new(gtk::Orientation::Horizontal, 6);
    let up = gtk::Button::with_label("↑ Parent");
    let home = gtk::Button::with_label("Accueil");
    let location = gtk::Entry::new();
    location.set_placeholder_text(Some("Chemin du dossier (Ctrl+L)"));
    toolbar.pack_start(&home, false, false, 0);
    toolbar.pack_start(&up, false, false, 0);
    toolbar.pack_start(&location, true, true, 0);
    area.pack_start(&toolbar, false, false, 0);

    let store = gtk::ListStore::new(&[String::static_type(), String::static_type()]);
    let tree = gtk::TreeView::with_model(&store);
    tree.set_headers_visible(false);
    tree.set_search_column(1);
    let column = gtk::TreeViewColumn::new();
    let icon = gtk::CellRendererPixbuf::new();
    let text = gtk::CellRendererText::new();
    text.set_padding(8, 6);
    TreeViewColumnExt::pack_start(&column, &icon, false);
    TreeViewColumnExt::add_attribute(&column, &icon, "icon-name", 0);
    TreeViewColumnExt::pack_start(&column, &text, true);
    TreeViewColumnExt::add_attribute(&column, &text, "text", 1);
    tree.append_column(&column);
    let scroll = gtk::ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroll.set_shadow_type(gtk::ShadowType::In);
    scroll.add(&tree);
    area.pack_start(&scroll, true, true, 0);
    let hint = gtk::Label::new(Some(
        "Ctrl ou Maj pour sélectionner plusieurs fichiers et dossiers. Double-clic pour ouvrir un dossier.",
    ));
    hint.set_xalign(0.);
    area.pack_start(&hint, false, false, 0);
    let status = gtk::Label::new(None);
    status.set_xalign(0.);
    area.pack_start(&status, false, false, 0);

    let selection = tree.selection();
    selection.set_mode(gtk::SelectionMode::Multiple);
    let weak_dialog = dialog.downgrade();
    let counter = status.clone();
    selection.connect_changed(move |sel| {
        let n = sel.count_selected_rows();
        if let Some(dialog) = weak_dialog.upgrade() {
            dialog.set_response_sensitive(ResponseType::Accept, n > 0);
        }
        counter.set_text(&format!("Sélection : {n}"));
    });

    let items = Rc::new(RefCell::new(Vec::<Item>::new()));
    let current = Rc::new(RefCell::new(glib::home_dir()));
    let navigate = Rc::new({
        let items = items.clone();
        let current = current.clone();
        let location = location.downgrade();
        let weak_dialog = dialog.downgrade();
        move |path: &Path| {
            let Some(location) = location.upgrade() else {
                return;
            };
            let Some(dialog) = weak_dialog.upgrade() else {
                return;
            };
            dialog.set_response_sensitive(ResponseType::Accept, false);
            store.clear();
            items.borrow_mut().clear();
            let (folder, rows) = match entries(path) {
                Ok(result) => result,
                Err(err) => {
                    status.set_text(if err.kind() == std::io::ErrorKind::FileTooLarge {
                        "Ce dossier dépasse 10 000 éléments. Ouvrez un sous-dossier avec Ctrl+L."
                    } else {
                        "Dossier inaccessible. Vérifiez le chemin, les liens ou les autorisations."
                    });
                    return;
                }
            };
            current.replace(folder.to_path_buf());
            location.set_text(&folder.to_string_lossy());
            for item in &rows {
                let icon = if item.folder {
                    "folder-symbolic"
                } else {
                    "text-x-generic-symbolic"
                };
                store.insert_with_values(None, &[(0, &icon), (1, &item.name)]);
            }
            status.set_text(&format!("Éléments : {}", rows.len()));
            items.replace(rows);
        }
    });
    let visit = navigate.clone();
    home.connect_clicked(move |_| visit(&glib::home_dir()));
    let visit = navigate.clone();
    let cwd = current.clone();
    up.connect_clicked(move |_| {
        let path = cwd.borrow().clone();
        if let Some(parent) = path.parent() {
            visit(parent)
        }
    });
    let weak_dialog = dialog.downgrade();
    tree.connect_key_press_event(move |view, event| {
        use gdk::keys::constants as keys;
        let key = event.keyval();
        if key == keys::a && event.state().contains(gdk::ModifierType::CONTROL_MASK) {
            view.selection().select_all();
            return glib::Propagation::Stop;
        }
        if (key == keys::Return || key == keys::KP_Enter)
            && view.selection().count_selected_rows() > 0
            && let Some(dialog) = weak_dialog.upgrade()
        {
            dialog.response(ResponseType::Accept);
            return glib::Propagation::Stop;
        }
        glib::Propagation::Proceed
    });
    let visit = navigate.clone();
    let rows = items.clone();
    tree.connect_row_activated(move |_, path, _| {
        let target = rows
            .borrow()
            .get(path.indices()[0] as usize)
            .filter(|i| i.folder)
            .map(|i| i.path.clone());
        if let Some(folder) = target {
            visit(&folder)
        }
    });
    let visit = navigate.clone();
    let rows = items.clone();
    let view = tree.clone();
    location.connect_activate(move |entry| {
        let path = current.borrow().join(entry.text().as_str());
        visit(&path);
        if let Some(i) = rows.borrow().iter().position(|item| item.path == path) {
            let row = gtk::TreePath::from_indicesv(&[i as i32]);
            view.selection().select_path(&row);
            view.scroll_to_cell(Some(&row), None::<&gtk::TreeViewColumn>, true, 0.5, 0.);
        }
        view.grab_focus();
    });
    dialog.connect_key_press_event(move |_, event| {
        if event.state().contains(gdk::ModifierType::CONTROL_MASK)
            && event.keyval() == gdk::keys::constants::l
        {
            location.grab_focus();
            location.select_region(0, -1);
            return glib::Propagation::Stop;
        }
        glib::Propagation::Proceed
    });
    navigate(&glib::home_dir());
    dialog.show_all();
    let selected = if dialog.run() == ResponseType::Accept {
        let rows = items.borrow();
        selection
            .selected_rows()
            .0
            .iter()
            .filter_map(|row| {
                rows.get(row.indices()[0] as usize)
                    .map(|item| item.path.clone())
            })
            .collect()
    } else {
        Vec::new()
    };
    dialog.close();
    selected
}

#[test]
fn folders_and_files_in_one_listing() -> std::io::Result<()> {
    let root = tempfile::tempdir()?;
    fs::create_dir(root.path().join("Z"))?;
    fs::write(root.path().join("a"), b"")?;
    std::os::unix::fs::symlink("a", root.path().join("link"))?;
    fs::write(root.path().join(".masqué"), b"")?;
    fs::create_dir(root.path().join(".ssh"))?;
    std::os::unix::fs::symlink("Z", root.path().join("alias"))?;
    assert!(entries(&root.path().join("alias")).is_err());
    assert!(entries(&root.path().join("link")).is_err());
    let (_, visible) = entries(&root.path().join(".masqué"))?;
    assert!(visible.iter().any(|item| item.name == ".masqué"));
    assert!(!visible.iter().any(|item| item.name == ".ssh"));
    let (_, items) = entries(root.path())?;
    assert_eq!(items.len(), 2);
    assert!(items[0].folder);
    assert!(!items[1].folder);
    Ok(())
}
