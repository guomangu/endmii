//! Configuration explicite. Aucune expansion ni lecture de l'environnement du processus.
use anyhow::{Result, anyhow, ensure};
use std::io::Read;
use std::path::Path;
use zeroize::Zeroizing;

pub struct Config {
    pub bucket: String,
    pub endpoint: String,
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
}

fn label(s: &str) -> bool {
    (1..=63).contains(&s.len())
        && !s.starts_with('-')
        && !s.ends_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn unquote(raw: &str) -> Result<&str> {
    let s = raw.trim();
    let v = if s.starts_with(['"', '\'']) {
        let q = &s[..1];
        s[1..]
            .strip_suffix(q)
            .ok_or_else(|| anyhow!("guillemets invalides"))?
    } else {
        s
    };
    Ok(v)
}

fn value(raw: &str) -> Result<&str> {
    let v = unquote(raw)?;
    ensure!(
        !v.is_empty() && v.bytes().all(|b| b.is_ascii_graphic()) && !v.contains(['"', '\'']),
        "champ S3 vide ou invalide"
    );
    Ok(v)
}

impl Config {
    pub fn load(path: &Path) -> Result<Self> {
        Self::load_labeled(path).map(|(config, _)| config)
    }

    /// Lit la destination et son alias public depuis la même copie du fichier.
    pub fn load_labeled(path: &Path) -> Result<(Self, Option<String>)> {
        let file = std::fs::File::open(path).map_err(|_| anyhow!("configuration S3 illisible"))?;
        Self::read_labeled(file)
    }

    pub fn read_labeled(file: std::fs::File) -> Result<(Self, Option<String>)> {
        const MAX: u64 = 1024 * 1024;
        let mut text = Zeroizing::new(String::with_capacity(MAX as usize + 1));
        file.take(MAX + 1)
            .read_to_string(&mut text)
            .map_err(|_| anyhow!("configuration S3 illisible"))?;
        ensure!(text.len() <= MAX as usize, "configuration trop grande");
        Self::parse(&text)
    }

    fn parse(text: &str) -> Result<(Self, Option<String>)> {
        let fields = [
            "S3_BUCKET",
            "S3_ENDPOINT",
            "S3_REGION",
            "S3_ACCESS_KEY",
            "S3_SECRET_KEY",
        ];
        let mut values = [None; 5];
        let mut alias = None;
        for line in text.lines() {
            let line = line.trim();
            let line = line.strip_prefix("export ").unwrap_or(line);
            let Some((key, raw)) = line.split_once('=') else {
                continue;
            };
            if key.trim() == "S3_LABEL" {
                ensure!(alias.is_none(), "champ S3 dupliqué");
                let name = unquote(raw)?;
                alias = Some(name);
                continue;
            }
            let Some(i) = fields.iter().position(|&k| k == key.trim()) else {
                continue;
            };
            ensure!(values[i].is_none(), "champ S3 dupliqué");
            values[i] = Some(value(raw)?);
        }
        let [
            Some(bucket),
            Some(endpoint),
            Some(region),
            Some(access_key),
            Some(secret_key),
        ] = values
        else {
            anyhow::bail!("configuration S3 incomplète")
        };
        Self::from_fields(alias, endpoint, region, bucket, access_key, secret_key)
    }

    /// Même validation pour les deux modes sans interpoler le formulaire dans un fichier.
    pub fn from_fields(
        alias: Option<&str>,
        endpoint: &str,
        region: &str,
        bucket: &str,
        access_key: &str,
        secret_key: &str,
    ) -> Result<(Self, Option<String>)> {
        for key in [access_key, secret_key] {
            ensure!(key.len() <= 4096 && value(key)? == key, "Clé S3 invalide");
        }
        let host = endpoint;
        ensure!(
            host.len() <= 253
                && host.contains('.')
                && host.split('.').all(label)
                && host.rsplit('.').next().is_some_and(
                    |tld| tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_lowercase())
                ),
            "hôte S3 invalide"
        );
        ensure!(
            (3..=63).contains(&bucket.len())
                && bucket.split('.').all(label)
                && bucket.parse::<std::net::Ipv4Addr>().is_err(),
            "bucket invalide"
        );
        ensure!(
            label(region) && region.starts_with(|c: char| c.is_ascii_lowercase()),
            "région invalide"
        );
        if let Some(name) = alias {
            ensure!(
                name.trim() == name
                    && name.chars().count() <= 40
                    && name.chars().any(char::is_alphanumeric)
                    && name
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_')),
                "alias S3 invalide"
            );

            ensure!(
                !name.contains(access_key) && !name.contains(secret_key),
                "alias S3 invalide"
            );
        }
        Ok((
            Self {
                bucket: bucket.into(),
                endpoint: host.into(),
                region: region.into(),
                access_key: access_key.into(),
                secret_key: secret_key.into(),
            },
            alias.map(str::to_owned),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = "OTHER=ignored\nS3_BUCKET='demo-bucket'\nS3_ENDPOINT=s3.example.test\nS3_REGION=eu-west-1\nS3_ACCESS_KEY=\"test-id\"\nS3_SECRET_KEY=demo+secret/=\n";

    #[test]
    fn literal_values() -> Result<()> {
        let (c, alias) = Config::parse(SAMPLE)?;
        assert!(alias.is_none());
        assert_eq!(c.endpoint, "s3.example.test");
        assert_eq!(c.bucket, "demo-bucket");
        assert_eq!(c.region, "eu-west-1");
        assert_eq!(c.access_key, "test-id");
        assert_eq!(c.secret_key, "demo+secret/=");
        Ok(())
    }

    #[test]
    fn invalid_config_never_echoes_values() {
        for (old, new) in [
            ("s3.example.test", "http://s3.example.test"),
            ("s3.example.test", "https://s3.example.test"),
            ("s3.example.test", "user@evil.test"),
            ("s3.example.test", "127.0.0.1"),
            ("s3.example.test", "-bad.test"),
            ("s3.example.test", "evil.test/path"),
            ("s3.example.test", "host.test:1234"),
            ("eu-west-1", "bad/region"),
            ("demo-bucket", "a..b"),
            ("test-id", ""),
            ("S3_REGION", "UNKNOWN"),
            ("demo+secret/=", "'demo+secret/="),
            ("OTHER", "S3_ACCESS_KEY"),
        ] {
            let error = Config::parse(&SAMPLE.replace(old, new))
                .err()
                .expect("refus attendu");
            assert!(!format!("{error:?}").contains("demo+secret"));
        }
    }

    #[test]
    fn public_label_is_optional_and_unique() -> Result<()> {
        let text = format!("{SAMPLE}export S3_LABEL='Cinéma_2 - 東京'");
        let (config, label) = Config::parse(&text)?;
        assert_eq!(label.as_deref(), Some("Cinéma_2 - 東京"));
        assert_eq!(
            crate::s3::destination(&config),
            crate::s3::destination(&Config::parse(SAMPLE)?.0)
        );
        for label in [
            "",
            "___",
            "a/b",
            "abc\txyz",
            "secret test-id",
            "x\nS3_LABEL=x",
            "'test",
            "été#xyz",
            &"É".repeat(41),
        ] {
            let error = Config::parse(&format!("{SAMPLE}S3_LABEL={label}"))
                .err()
                .expect("alias refusé");
            assert!(!error.to_string().contains("test-id"));
        }
        Ok(())
    }
}

#[test]
fn reject_settings_injection() {
    for field in [
        "invalid key",
        "sample\nS3_ENDPOINT=other.invalid",
        "'secret'",
        "",
    ] {
        assert!(
            Config::from_fields(None, "s3.example.test", "eu-test", "files", "access", field)
                .is_err()
        );
    }
    assert!(
        Config::from_fields(
            Some("Cinéma"),
            "s3.example.test",
            "eu-test",
            "files",
            "access",
            "secret"
        )
        .is_ok()
    );
}
