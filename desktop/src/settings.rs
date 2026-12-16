//! Les clés et les chemins restent dans le processus natif.
use crate::{FAILURE, LOCKED, Reply, Session, destinations};
use gtk::{ResponseType, prelude::*};
use guuu::settings::Config;
use std::{
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
};
use tauri::Manager;
use zeroize::Zeroize;

static ACTIVE: Mutex<()> = Mutex::new(());
static GENERATION: AtomicU64 = AtomicU64::new(0);
const INVALID: &str =
    "Configuration S3 invalide. Vérifiez le nom d’hôte, la région, le bucket et les clés.";
type Input = Option<(Config, Option<String>)>;

pub fn clear() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    destinations::clear();
}

fn private_file(path: &Path) -> anyhow::Result<(Config, Option<String>)> {
    use rustix::fs::{Mode, OFlags, open};
    use std::os::unix::fs::PermissionsExt;
    let file = std::fs::File::from(open(
        path,
        OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK,
        Mode::empty(),
    )?);
    let meta = file.metadata()?;
    anyhow::ensure!(
        meta.is_file() && meta.permissions().mode() & 0o077 == 0,
        "Fichier privé requis"
    );
    Config::read_labeled(file)
}

fn choose(parent: &gtk::ApplicationWindow) -> Reply<Input> {
    let dialog = gtk::FileChooserDialog::with_buttons(
        Some("Choisir un fichier S3 privé"),
        Some(parent),
        gtk::FileChooserAction::Open,
        &[
            ("Annuler", ResponseType::Cancel),
            ("Connecter", ResponseType::Accept),
        ],
    );
    dialog.set_local_only(true);
    dialog.set_show_hidden(true);
    dialog.set_default_response(ResponseType::Accept);
    let result = dialog.run();
    let path = dialog.filename();
    dialog.close();
    if result != ResponseType::Accept {
        return Ok(None);
    }
    private_file(&path.ok_or(INVALID)?).map(Some).map_err(|_| {
        "Fichier S3 invalide. Sélectionnez un fichier local privé (permissions 0600 ou 0400)."
            .into()
    })
}

fn form(parent: &gtk::ApplicationWindow) -> Reply<Input> {
    let dialog = gtk::Dialog::with_buttons(
        Some("Connecter un espace S3"),
        Some(parent),
        gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
        &[
            ("Annuler", ResponseType::Cancel),
            ("Connecter", ResponseType::Accept),
        ],
    );
    dialog.set_default_response(ResponseType::Accept);
    if let Some(button) = dialog.widget_for_response(ResponseType::Accept) {
        button.style_context().add_class("suggested-action");
    }
    let grid = gtk::Grid::new();
    grid.set_row_spacing(12);
    grid.set_column_spacing(18);
    grid.set_border_width(20);
    let mut fields = Vec::new();
    for (row, title) in [
        "Alias public (facultatif)",
        "Hôte sans https://",
        "Région",
        "Bucket",
        "Clé d’accès",
        "Clé secrète",
    ]
    .iter()
    .enumerate()
    {
        let label = gtk::Label::new(Some(title));
        label.set_xalign(0.);
        let entry = gtk::Entry::new();
        entry.set_width_chars(34);
        entry.set_max_length(4096);
        entry.set_activates_default(true);
        if row >= 4 {
            entry.set_visibility(false);
            entry.set_input_purpose(gtk::InputPurpose::Password);
        }
        label.set_mnemonic_widget(Some(&entry));
        grid.attach(&label, 0, row as i32, 1, 1);
        grid.attach(&entry, 1, row as i32, 1, 1);
        fields.push(entry);
    }
    let hint = gtk::Label::new(Some(
        "Les clés restent en mémoire jusqu’au verrouillage ou à la déconnexion.",
    ));
    grid.attach(&hint, 0, 6, 2, 1);
    dialog.content_area().add(&grid);
    dialog.show_all();
    fields[0].grab_focus();
    let result = if dialog.run() == ResponseType::Accept {
        let alias = fields[0].text();
        Config::from_fields(
            (!alias.trim().is_empty()).then_some(alias.trim()),
            fields[1].text().trim(),
            fields[2].text().trim(),
            fields[3].text().trim(),
            &fields[4].text(),
            &fields[5].text(),
        )
        .map(Some)
        .map_err(|_| INVALID.to_owned())
    } else {
        Ok(None)
    };
    for entry in fields {
        entry.set_text("");
    }
    dialog.close();
    result
}

pub fn connect(app: &tauri::AppHandle, file: bool) -> Reply<Option<String>> {
    let _guard = ACTIVE.try_lock().map_err(|_| "Connexion déjà en cours")?;
    let generation = GENERATION.load(Ordering::SeqCst);
    let state = app.state::<Session>();
    let check = || {
        let session = state.lock().map_err(|_| FAILURE)?;
        if session.is_none() || generation != GENERATION.load(Ordering::SeqCst) {
            return Err(LOCKED);
        }
        Ok(session)
    };
    drop(check()?);
    let window = app.get_webview_window("main").ok_or(FAILURE)?;
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let result = window
            .gtk_window()
            .map_err(|_| FAILURE.to_owned())
            .and_then(|parent| if file { choose(&parent) } else { form(&parent) });
        let _ = tx.send(result);
    })
    .map_err(|_| FAILURE)?;
    let Some((mut config, label)) = rx.recv().map_err(|_| FAILURE)?? else {
        return Ok(None);
    };
    let verified = (|| {
        drop(check()?);
        guuu::s3::check_bucket(&config).map_err(
            |_| "Vérification S3 impossible. Vérifiez l’accès au bucket et la connexion.",
        )?;
        check()
    })();
    let _session = match verified {
        Ok(session) => session,
        Err(message) => {
            config.access_key.zeroize();
            config.secret_key.zeroize();
            return Err(message.into());
        }
    };
    destinations::add(config, label)
        .map(Some)
        .map_err(|_| "Connexion refusée. Vérifiez les doublons de destination et d’alias.".into())
}
