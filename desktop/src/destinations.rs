//! Seuls le libellé et l'identifiant opaque traversent l'IPC.
use anyhow::{Context, Result, ensure};
use guuu::{s3, settings::Config};
use std::{collections::HashSet, env, ffi::OsStr, path::PathBuf};

#[derive(serde::Serialize)]
pub struct Destination {
    id: String,
    label: String,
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
        entries.push((Destination { id, label }, config));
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

pub fn list() -> Result<Vec<Destination>> {
    Ok(load()?.into_iter().map(|(d, _)| d).collect())
}

fn select(entries: Registry, id: &str) -> Result<Config> {
    entries
        .into_iter()
        .find(|(d, _)| d.id == id)
        .map(|(_, c)| c)
        .context("Destination S3 absente")
}

pub fn config(id: &str) -> Result<Config> {
    select(load()?, id)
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
}
