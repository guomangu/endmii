//! Secret Service via secret-tool. Les identifiants de profil sont publics.
use crate::identity::Device;
use anyhow::{Result, anyhow, ensure};
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use zeroize::Zeroizing;

const LIMIT: usize = 65536;

fn command(action: &str, id: &str) -> Result<Command> {
    ensure!(
        (1..=128).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)),
        "profil invalide"
    );
    let mut cmd = Command::new("/usr/bin/secret-tool");
    cmd.arg(action);
    if action == "store" {
        cmd.arg("--label=GUUU device");
    }
    cmd.args(["application", "guuu", "profile", id])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    Ok(cmd)
}

pub fn store(id: &str, device: &Device) -> Result<()> {
    let secret = device.encode();
    ensure!(secret.len() < LIMIT, "identité trop longue");
    let mut child = command("store", id)?.stdin(Stdio::piped()).spawn()?;
    let written = child
        .stdin
        .take()
        .expect("stdin connecté")
        .write_all(secret.as_bytes());
    let status = child.wait()?;
    ensure!(
        written.is_ok() && status.success(),
        "écriture du coffre impossible"
    );
    Ok(())
}

pub fn load(id: &str) -> Result<Device> {
    // Allocation fixe pour éviter les copies lors d'une croissance du tampon.
    let mut buf = Zeroizing::new(vec![0u8; LIMIT + 1]);
    let mut child = command("lookup", id)?.stdout(Stdio::piped()).spawn()?;
    let result = (|| -> Result<usize> {
        let mut pipe = child.stdout.take().expect("stdout connecté");
        let mut n = 0;
        while n < buf.len() {
            let count = pipe.read(&mut buf[n..])?;
            if count == 0 {
                break;
            }
            n += count;
        }
        Ok(n)
    })();
    let status = child.wait()?;
    let n = result?;
    ensure!(
        status.success() && (1..=LIMIT).contains(&n),
        "identité indisponible"
    );
    let raw = std::str::from_utf8(&buf[..n]).map_err(|_| anyhow!("identité invalide"))?;
    Device::decode(raw.strip_suffix('\n').unwrap_or(raw)).map_err(|_| anyhow!("identité invalide"))
}

pub fn clear(id: &str) -> Result<()> {
    ensure!(
        command("clear", id)?.status()?.success(),
        "effacement du coffre impossible"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "session D-Bus et coffre jetables requis"]
    fn isolated_vault() -> Result<()> {
        ensure!(
            std::env::var("GUUU_ISOLATED").as_deref() == Ok("1")
                && std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some_and(|s| !s.is_empty()),
            "session isolée requise"
        );
        let old = format!("test-old-{}", std::process::id());
        let new = format!("test-new-{}", std::process::id());
        let device = Device::generate()?;
        let recovery = age::pq::Identity::generate();
        let backup = device.backup(&recovery.to_public())?;
        let check = |other: Device| -> Result<()> {
            ensure!(
                other.signing().verifying_key() == device.signing().verifying_key()
                    && other.recipient().to_string() == device.recipient().to_string(),
                "identité différente"
            );
            Ok(())
        };
        store(&old, &device)?;
        check(load(&old)?)?;
        clear(&old)?;
        ensure!(
            load(&old).is_err() && load(&new).is_err(),
            "profil non vierge"
        );
        store(&new, &Device::restore(&backup, &recovery)?)?;
        check(load(&new)?)?;
        clear(&new)?;
        ensure!(load(&new).is_err(), "profil non effacé");
        Ok(())
    }
}
