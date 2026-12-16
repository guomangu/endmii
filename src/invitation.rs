//! Invitations publiques sans identifiants S3. Les paramètres attendus et les
//! clés du propriétaire doivent provenir d'un canal de confiance indépendant.
use crate::identity::Device;
use age::pq::Recipient;
use anyhow::{Result, ensure};
use coset::{CborSerializable, CoseSign1, CoseSign1Builder, Header, HeaderBuilder, iana};
use ed25519_dalek::{Signature, Signer, VerifyingKey};
use sha2::{Digest, Sha256};

#[derive(Clone, Copy)]
pub enum Role {
    Reader,
    Contributor,
}

#[derive(Clone, Copy)]
pub struct Invitation<'a> {
    pub endpoint: &'a str,
    pub space: &'a str,
    pub revision: u64,
    pub role: Role,
}

/// SHA-256 du domaine, de la clé Ed25519 (32 octets) et du destinataire age ASCII.
pub fn fingerprint(recipient: &Recipient, key: &VerifyingKey) -> String {
    hex::encode(
        Sha256::new()
            .chain_update(b"guuu/device/v1\0")
            .chain_update(key.as_bytes())
            .chain_update(recipient.to_string().as_bytes())
            .finalize(),
    )
}

fn header() -> Header {
    HeaderBuilder::new()
        .algorithm(iana::Algorithm::Ed25519)
        .build()
}

fn valid_origin(endpoint: &str) -> bool {
    let Some(host) = endpoint.strip_prefix("https://") else {
        return false;
    };
    host.len() <= 253
        && host.contains('.')
        && host.ends_with(|c: char| c.is_ascii_lowercase())
        && host.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

impl Invitation<'_> {
    // Champs en UTF-8 séparés par LF, sans LF final. Le destinataire reconstruit
    // exactement les octets attendus, sans interpréter de champ reçu du réseau.
    fn payload(&self, owner: String, guest: String) -> Result<Vec<u8>> {
        ensure!(valid_origin(self.endpoint), "Origine HTTPS DNS invalide");
        ensure!(
            (1..=128).contains(&self.space.len())
                && self.space.trim() == self.space
                && !self.space.chars().any(char::is_control),
            "Espace invalide"
        );
        let role = match self.role {
            Role::Reader => "reader",
            Role::Contributor => "contributor",
        };
        Ok(format!(
            "guuu/invitation/v1\n{}\n{}\n{}\n{role}\n{owner}\n{guest}",
            self.endpoint, self.space, self.revision
        )
        .into_bytes())
    }

    pub fn sign(
        &self,
        owner: &Device,
        guest: &Recipient,
        guest_key: &VerifyingKey,
    ) -> Result<Vec<u8>> {
        let payload = self.payload(
            fingerprint(&owner.recipient(), &owner.signing().verifying_key()),
            fingerprint(guest, guest_key),
        )?;
        Ok(CoseSign1Builder::new()
            .protected(header())
            .payload(payload)
            .create_signature(&[], |message| {
                owner.signing().sign(message).to_bytes().to_vec()
            })
            .build()
            .to_vec()?)
    }

    pub fn verify(
        &self,
        bytes: &[u8],
        owner: &Recipient,
        owner_key: &VerifyingKey,
        guest: &Device,
    ) -> Result<()> {
        ensure!(bytes.len() <= 1024, "Invitation trop longue");
        let payload = self.payload(
            fingerprint(owner, owner_key),
            fingerprint(&guest.recipient(), &guest.signing().verifying_key()),
        )?;
        let signed = CoseSign1::from_slice(bytes)?;
        ensure!(
            signed.protected.header == header()
                && signed.unprotected == Header::default()
                && signed.payload.as_deref() == Some(payload.as_slice()),
            "Invitation inattendue"
        );
        signed.verify_signature(&[], |sig, message| {
            owner_key.verify_strict(message, &Signature::from_slice(sig)?)
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const INV: Invitation<'static> = Invitation {
        endpoint: "https://s3.example.org",
        space: "Cinéma",
        revision: 5,
        role: Role::Reader,
    };

    #[test]
    fn binds_authority_guest_and_grant() -> Result<()> {
        let owner = Device::generate()?;
        let guest = Device::generate()?;
        let other = Device::generate()?;
        let mut bytes = INV.sign(&owner, &guest.recipient(), &guest.signing().verifying_key())?;
        let key = owner.signing().verifying_key();
        let recipient = owner.recipient();
        INV.verify(&bytes, &recipient, &key, &guest)?;
        assert!(INV.verify(&bytes, &recipient, &key, &other).is_err());
        assert!(
            INV.verify(&bytes, &other.recipient(), &key, &guest)
                .is_err()
        );
        assert!(
            INV.verify(&bytes, &recipient, &other.signing().verifying_key(), &guest)
                .is_err()
        );
        for changed in [
            Invitation {
                role: Role::Contributor,
                ..INV
            },
            Invitation { revision: 6, ..INV },
            Invitation {
                space: "Privé",
                ..INV
            },
            Invitation {
                endpoint: "https://other.example.org",
                ..INV
            },
        ] {
            assert!(changed.verify(&bytes, &recipient, &key, &guest).is_err());
        }
        *bytes.last_mut().unwrap() ^= 1;
        assert!(INV.verify(&bytes, &recipient, &key, &guest).is_err());
        Ok(())
    }

    #[test]
    fn rejects_credentials_and_paths() {
        for endpoint in [
            "http://s3.example.org",
            "https://user:pass@s3.example.org",
            "https://s3.example.org/token",
            "https://s3.example.org?k=v",
            "https://s3.example.org#secret",
        ] {
            assert!(!valid_origin(endpoint));
        }
    }
}
