//! Commandes locales avant toute initialisation de la WebView.
use crate::recovery;
use std::{env, path::PathBuf};
use zeroize::Zeroizing;

const USAGE: &str = "Usage : guuu-desktop [backup|restore /chemin/absolu/dossier]";

fn profile() -> Result<PathBuf, &'static str> {
    env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|root| root.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|home| home.is_absolute())
                .map(|home| home.join(".local/share"))
        })
        .map(|root| root.join("app.guuu.desktop"))
        .ok_or("Répertoire de données introuvable. Vérifiez XDG_DATA_HOME et HOME.")
}

fn prompt(label: &str) -> Result<Zeroizing<String>, &'static str> {
    rpassword::prompt_password(label)
        .map(Zeroizing::new)
        .map_err(|_| "Saisie masquée impossible. Relancez la commande dans un terminal.")
}

pub fn dispatch(mut args: impl Iterator<Item = std::ffi::OsString>) -> Result<(), &'static str> {
    let command = args.next().ok_or(USAGE)?;
    let backup = match command.to_str() {
        Some("backup") => true,
        Some("restore") => false,
        _ => return Err(USAGE),
    };
    let path = PathBuf::from(args.next().ok_or(USAGE)?);
    if !path.is_absolute() || args.next().is_some() {
        return Err(USAGE);
    }
    let profile = profile()?;
    let phrase = prompt("Phrase secrète de sauvegarde : ")?;
    if phrase.len() > 1024 || phrase.chars().filter(|c| !c.is_whitespace()).count() < 20 {
        return Err("Phrase requise de 20 caractères non blancs minimum et 1 024 octets maximum.");
    }
    if backup {
        let confirmation = prompt("Confirmez la phrase secrète : ")?;
        if *phrase != *confirmation {
            return Err("Les deux saisies diffèrent. Sauvegarde annulée.");
        }
        recovery::backup(&profile, &path, &phrase).map_err(|_| {
            "Sauvegarde impossible. Vérifiez le profil, le trousseau, les droits et la disponibilité du dossier de destination."
        })?;
        println!("Sauvegarde terminée.");
    } else {
        recovery::restore(&path, &profile, &phrase).map_err(|_| {
            "Restauration impossible. Vérifiez la phrase, la sauvegarde, le trousseau et l’absence du profil cible."
        })?;
        println!("Restauration terminée.");
    }
    Ok(())
}
