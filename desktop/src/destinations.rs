//! Seuls le libellé, l'identifiant opaque et le statut temporaire traversent l'IPC.
use anyhow::{Context, Result, ensure};
use guuu::{s3, settings::Config};
use std::{collections::HashSet, env, ffi::OsStr, path::PathBuf};

use std::sync::Mutex;
use zeroize::Zeroize;

#[derive(Clone, serde::Serialize)]
pub struct Destination {
    id: String,
    label: String,
    temporary: bool,
}

fn paths(single: Option<&OsStr>, multiple: Option<&OsStr>) -> Result<Vec<PathBuf>> {
    let paths = match (single, multiple) {
        (None, None) => vec![],
        (Some(path), None) => vec![PathBuf::from(path)],
        (None, Some(list)) => env::split_paths(list).collect(),
        _ => anyhow::bail!("Configurations S3 incompatibles"),
    };
    let mut seen = HashSet::new();
    for path in &paths {
        ensure!(
            path.is_absolute() && seen.insert(path),
            "Chemin S3 invalide ou dupliqué"
        );
    }
    Ok(paths)
}

type Registry = Vec<(Destination, Config)>;

fn registry(configs: Vec<(Config, Option<String>)>) -> Result<Registry> {
    let mut labels = HashSet::new();
    let mut buckets = HashSet::new();
    let mut entries = Vec::new();
    for (i, (config, label)) in configs.into_iter().enumerate() {
        let label = label.unwrap_or_else(|| format!("Destination {}", i + 1));
        let label = label.split_whitespace().collect::<Vec<_>>().join(" ");
        ensure!(!label.is_empty(), "Libellé vide");
        ensure!(labels.insert(label.to_lowercase()), "Libellé S3 dupliqué");
        ensure!(buckets.insert(config.bucket.clone()), "Bucket dupliqué");
        let id = hex::encode(s3::destination(&config));
        entries.push((
            Destination {
                id,
                label,
                temporary: false,
            },
            config,
        ));
    }
    Ok(entries)
}

fn load() -> Result<Registry> {
    let files = paths(
        env::var_os("GUUU_S3_CONFIG").as_deref(),
        env::var_os("GUUU_S3_CONFIGS").as_deref(),
    )?;
    let configs = files
        .into_iter()
        .map(|p| Config::load_labeled(&p))
        .collect::<Result<Vec<_>>>()?;
    registry(configs)
}

struct Credentials(Config);

impl Drop for Credentials {
    fn drop(&mut self) {
        self.0.access_key.zeroize();
        self.0.secret_key.zeroize();
    }
}

#[derive(Default)]
struct Temporary(Vec<(Destination, Credentials)>);

impl Temporary {
    fn validate(&self, files: &Registry) -> Result<()> {
        for (dest, secret) in &self.0 {
            ensure!(
                !files.iter().any(|(d, c)| d.id == dest.id
                    || c.bucket == secret.0.bucket
                    || d.label.to_lowercase() == dest.label.to_lowercase()),
                "Configuration S3 ambiguë"
            );
        }
        Ok(())
    }

    fn register(
        &mut self,
        files: &Registry,
        credentials: Credentials,
        label: Option<String>,
    ) -> Result<String> {
        self.validate(files)?;
        let config = &credentials.0;
        let id = hex::encode(s3::destination(config));
        let existing = files
            .iter()
            .map(|(d, c)| (d, c))
            .chain(self.0.iter().map(|(d, c)| (d, &c.0)));
        let mut labels = HashSet::new();
        for (d, c) in existing {
            ensure!(
                d.id != id && c.bucket != config.bucket,
                "Bucket déjà connecté"
            );
            labels.insert(d.label.to_lowercase());
        }
        let label = if let Some(value) = label {
            let name = value.split_whitespace().collect::<Vec<_>>().join(" ");
            ensure!(
                name.chars().count() <= 40
                    && name.chars().any(char::is_alphanumeric)
                    && name
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_')),
                "Libellé invalide"
            );
            ensure!(
                !labels.contains(&name.to_lowercase()),
                "Libellé déjà utilisé"
            );
            name
        } else {
            (1..=labels.len() + 1)
                .map(|i| format!("Destination {i}"))
                .find(|name| !labels.contains(&name.to_lowercase()))
                .context("Libellé indisponible")?
        };
        self.0.push((
            Destination {
                id: id.clone(),
                label,
                temporary: true,
            },
            credentials,
        ));
        Ok(id)
    }

    fn remove(&mut self, id: &str) -> Result<()> {
        let index = self
            .0
            .iter()
            .position(|(d, _)| d.id == id)
            .context("Connexion temporaire absente")?;
        self.0.remove(index);
        Ok(())
    }

    fn resolve(&self, files: Registry, id: &str) -> Result<Config> {
        self.validate(&files)?;
        if let Some((_, Credentials(c))) = self.0.iter().find(|(d, _)| d.id == id) {
            return Ok(Config {
                endpoint: c.endpoint.clone(),
                region: c.region.clone(),
                bucket: c.bucket.clone(),
                access_key: c.access_key.clone(),
                secret_key: c.secret_key.clone(),
            });
        }
        select(files, id)
    }
}

static TEMP: Mutex<Temporary> = Mutex::new(Temporary(Vec::new()));

fn temporary() -> std::sync::MutexGuard<'static, Temporary> {
    TEMP.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn add(config: Config, label: Option<String>) -> Result<String> {
    let credentials = Credentials(config);
    let files = load()?;
    temporary().register(&files, credentials, label)
}

pub fn disconnect(id: &str) -> Result<()> {
    temporary().remove(id)
}

pub fn clear() {
    temporary().0.clear();
}

pub fn list() -> Result<Vec<Destination>> {
    let files = load()?;
    let session = temporary();
    session.validate(&files)?;
    Ok(files
        .into_iter()
        .map(|(d, _)| d)
        .chain(session.0.iter().map(|(d, _)| d.clone()))
        .collect())
}

fn select(entries: Registry, id: &str) -> Result<Config> {
    entries
        .into_iter()
        .find(|(d, _)| d.id == id)
        .map(|(_, c)| c)
        .context("Destination S3 absente")
}

pub fn config(id: &str) -> Result<Config> {
    let files = load()?;
    temporary().resolve(files, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn item(bucket: &str, label: &str) -> (Config, Option<String>) {
        (
            Config {
                bucket: bucket.into(),
                endpoint: "s3.example.test".into(),
                region: "test".into(),
                access_key: "synthetic".into(),
                secret_key: "fake".into(),
            },
            Some(label.into()),
        )
    }

    #[test]
    fn stable_identity() -> Result<()> {
        let first = registry(vec![item("aaa", "A"), item("bbb", "B")])?;
        let id = first[0].0.id.clone();
        let reversed = registry(vec![item("bbb", "B"), item("aaa", "C")])?;
        assert_eq!(select(reversed, &id)?.bucket, "aaa");
        assert!(select(registry(vec![item("bbb", "B")])?, &id).is_err());
        assert!(select(first, "").is_err());
        assert!(registry(vec![item("aaa", "A"), item("aaa", "B")]).is_err());
        assert!(registry(vec![item("aaa", "Été"), item("bbb", "ÉTÉ")]).is_err());
        assert!(registry(vec![item("aaa", "Mon   espace"), item("bbb", "mon espace")]).is_err());
        assert!(
            registry(vec![
                (item("aaa", "A").0, None),
                item("bbb", "destination 1")
            ])
            .is_err()
        );
        Ok(())
    }

    #[test]
    fn explicit_paths() -> Result<()> {
        assert!(paths(None, None)?.is_empty());
        assert!(paths(Some(OsStr::new("/a")), Some(OsStr::new("/b"))).is_err());
        for list in ["relative", "/a:/a", "/a:", ""] {
            assert!(paths(None, Some(OsStr::new(list))).is_err());
        }
        assert_eq!(paths(None, Some(OsStr::new("/a:/b")))?.len(), 2);
        Ok(())
    }

    #[test]
    fn temporary_registry_is_private_and_reversible() -> Result<()> {
        let mut session = Temporary::default();
        let files = registry(vec![item("aaa", "Destination 1")])?;
        let temp = |bucket: &str| Credentials(item(bucket, "").0);
        assert!(session.register(&files, temp("aaa"), None).is_err());
        assert!(
            session
                .register(&files, temp("bbb"), Some("Destination  1".into()))
                .is_err()
        );
        let id = session.register(&files, temp("bbb"), None)?;
        assert_eq!(session.0[0].0.label, "Destination 2");
        assert!(
            session
                .register(&files, temp("ccc"), Some("DESTINATION 2".into()))
                .is_err()
        );
        assert!(
            session
                .register(&files, temp("bbb"), Some("Other".into()))
                .is_err()
        );
        let public = serde_json::to_value(&session.0[0].0)?;
        assert_eq!(
            public,
            serde_json::json!({"id":id,"label":"Destination 2","temporary":true})
        );
        assert!(!files[0].0.temporary);
        assert!(session.remove(&files[0].0.id).is_err());
        assert!(
            session
                .resolve(registry(vec![item("bbb", "Changed")])?, &id)
                .is_err()
        );
        assert_eq!(session.resolve(files, &id)?.bucket, "bbb");
        session.remove(&id)?;
        assert!(session.resolve(vec![], &id).is_err());
        Ok(())
    }
}
