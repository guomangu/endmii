//! Identité locale. Vérifier séparément les empreintes publiques après restauration.
use age::{pq, secrecy::ExposeSecret};
use anyhow::{Result, anyhow, ensure};
use ed25519_dalek::SigningKey;
use std::io::{Read, Write};
use zeroize::Zeroizing;

const MAX_SECRET: usize = 512;
const MAX_KIT: usize = 16 * 1024;
const PREFIX: &str = "guuu-device-v1:";

pub struct Device {
    encryption: pq::Identity,
    signing: SigningKey,
}

impl Device {
    pub(crate) fn encryption(&self) -> &pq::Identity {
        &self.encryption
    }
    pub fn generate() -> Result<Self> {
        let mut seed = Zeroizing::new([0u8; 32]);
        getrandom::fill(&mut seed[..]).map_err(|_| anyhow!("Aléa système indisponible"))?;
        Ok(Self {
            encryption: pq::Identity::generate(),
            signing: SigningKey::from_bytes(&seed),
        })
    }

    pub fn signing(&self) -> &SigningKey {
        &self.signing
    }

    pub fn recipient(&self) -> pq::Recipient {
        self.encryption.to_public()
    }

    /// Secret en mémoire, exclusivement pour le coffre et le kit chiffré.
    pub fn encode(&self) -> Zeroizing<String> {
        use std::fmt::Write;
        let mut text = Zeroizing::new(String::with_capacity(MAX_SECRET));
        text.push_str(PREFIX);
        text.push_str(self.encryption.to_string().expose_secret());
        text.push(':');
        for byte in self.signing.as_bytes() {
            write!(text, "{byte:02x}").expect("écriture en mémoire");
        }
        text
    }

    pub fn decode(text: &str) -> Result<Self> {
        let invalid = || anyhow!("Identité invalide");
        ensure!(text.len() <= MAX_SECRET, "Identité trop longue");
        let (key, seed) = text
            .strip_prefix(PREFIX)
            .and_then(|s| s.split_once(':'))
            .ok_or_else(invalid)?;
        let encryption = key.parse().map_err(|_| invalid())?;
        let mut bytes = Zeroizing::new([0u8; 32]);
        hex::decode_to_slice(seed, &mut bytes[..]).map_err(|_| invalid())?;
        Ok(Self {
            encryption,
            signing: SigningKey::from_bytes(&bytes),
        })
    }

    pub fn backup(&self, recovery: &pq::Recipient) -> Result<Vec<u8>> {
        let encryptor =
            age::Encryptor::with_recipients(std::iter::once(recovery as &dyn age::Recipient))?;
        let mut writer = encryptor.wrap_output(Vec::new())?;
        writer.write_all(self.encode().as_bytes())?;
        let kit = writer.finish()?;
        ensure!(kit.len() <= MAX_KIT, "Kit trop grand");
        Ok(kit)
    }

    /// Le chiffrement age ne prouve pas l’identité de l’émetteur du kit.
    pub fn restore(data: &[u8], recovery: &pq::Identity) -> Result<Self> {
        let invalid = || anyhow!("Kit invalide ou clé de récupération incorrecte");
        ensure!(data.len() <= MAX_KIT, "Kit trop grand");
        let reader = age::Decryptor::new(data)
            .and_then(|d| d.decrypt(std::iter::once(recovery as &dyn age::Identity)))
            .map_err(|_| invalid())?;
        let mut clear = Zeroizing::new(Vec::with_capacity(MAX_SECRET + 1));
        reader
            .take((MAX_SECRET + 1) as u64)
            .read_to_end(&mut clear)
            .map_err(|_| invalid())?;
        Self::decode(std::str::from_utf8(&clear).map_err(|_| invalid())?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_profile() -> Result<()> {
        let recovery = pq::Identity::generate();
        let original = Device::generate()?;
        let signing = original.signing().verifying_key();
        let recipient = original.recipient().to_string();
        let kit = original.backup(&recovery.to_public())?;
        drop(original);
        let restored = Device::restore(&kit, &recovery)?;
        assert_eq!(restored.signing().verifying_key(), signing);
        assert_eq!(restored.recipient().to_string(), recipient);
        Ok(())
    }

    #[test]
    fn reject_invalid_kit() -> Result<()> {
        let recovery = pq::Identity::generate();
        let mut kit = Device::generate()?.backup(&recovery.to_public())?;
        assert!(Device::restore(&kit, &pq::Identity::generate()).is_err());
        kit.pop();
        assert!(Device::restore(&kit, &recovery).is_err());
        assert!(Device::restore(&[0; MAX_KIT + 1], &recovery).is_err());
        Ok(())
    }
}
