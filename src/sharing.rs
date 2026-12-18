//! Catalogue plat pour petits dépôts. Les lecteurs voient le registre et toutes
//! les clés des fichiers publiés dans leur révision.
use crate::{
    identity::Device,
    invitation::Role,
    publication::{self, Pending, Snapshot},
};
use age::{pq, secrecy::ExposeSecret};
use anyhow::{Context, Result, anyhow, ensure};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    recipient: String,
    signing: [u8; 32],
    contributor: bool,
}

impl Member {
    pub(crate) fn key(&self) -> Result<ed25519_dalek::VerifyingKey> {
        let key = ed25519_dalek::VerifyingKey::from_bytes(&self.signing)?;
        ensure!(!key.is_weak(), "Clé publique invalide");
        Ok(key)
    }
    pub(crate) fn fingerprint(&self) -> Result<String> {
        let recipient = self.recipient()?;
        ensure!(recipient.to_string() == self.recipient, "Clé non canonique");
        Ok(crate::invitation::fingerprint(&recipient, &self.key()?))
    }
    pub(crate) fn role(&self) -> &'static str {
        if self.contributor {
            "contributor"
        } else {
            "reader"
        }
    }
    pub fn new(device: &Device, role: Role) -> Self {
        Self {
            recipient: device.recipient().to_string(),
            signing: device.signing().verifying_key().to_bytes(),
            contributor: matches!(role, Role::Contributor),
        }
    }
    pub(crate) fn same(&self, other: &Self) -> bool {
        self.signing == other.signing && self.recipient == other.recipient
    }
    pub(crate) fn recipient(&self) -> Result<pq::Recipient> {
        self.recipient
            .parse()
            .map_err(|_| anyhow!("Destinataire invalide"))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    name: String,
    author: [u8; 32],
    proposal: [u8; 32],
    secret: String,
    #[serde(with = "serde_bytes")]
    object: Vec<u8>,
}

impl Drop for Entry {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    version: u8,
    members: Vec<Member>,
    entries: Vec<Entry>,
}

impl Catalog {
    fn encode(&self) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        ciborium::into_writer(self, &mut bytes)?;
        Ok(bytes)
    }
    fn load(base: &Snapshot) -> Result<Self> {
        let catalog: Self = ciborium::from_reader(base.body.as_slice())?;
        ensure!(
            catalog.version == 1
                && catalog.members.len() <= 64
                && catalog.entries.len() <= 256
                && catalog.encode()? == base.body,
            "Catalogue de partage invalide"
        );
        Ok(catalog)
    }
    fn publish(
        &self,
        space: &str,
        base: Option<&Snapshot>,
        epoch: u64,
        owner: &Device,
    ) -> Result<Pending> {
        let own = Member::new(owner, Role::Contributor);
        for (i, m) in self.members.iter().enumerate() {
            ensure!(
                !self.members[..i]
                    .iter()
                    .chain([&own])
                    .any(|other| m.signing == other.signing || m.recipient == other.recipient),
                "Clé dupliquée"
            );
        }
        let readers = self
            .members
            .iter()
            .map(Member::recipient)
            .collect::<Result<Vec<_>>>()?;
        publication::prepare(space, base, epoch, &self.encode()?, owner, &readers)
    }
}

pub(crate) fn describe(base: &Snapshot) -> Result<(Vec<Member>, Vec<String>)> {
    let catalog = Catalog::load(base)?;
    Ok((
        catalog.members,
        catalog.entries.iter().map(|e| e.name.clone()).collect(),
    ))
}

// Historical fixtures only. A device fingerprint cannot establish storage isolation.
#[cfg(test)]
pub(crate) fn add(
    space: &str,
    base: &Snapshot,
    owner: &Device,
    mut member: Member,
    role: &str,
) -> Result<Pending> {
    base.check(space, &owner.signing().verifying_key())?;
    let mut catalog = Catalog::load(base)?;
    ensure!(catalog.members.len() < 64, "Trop de membres");
    member.contributor = match role {
        "reader" => false,
        "contributor" => true,
        _ => anyhow::bail!("Rôle invalide"),
    };
    catalog.members.push(member);
    catalog.publish(space, Some(base), base.epoch, owner)
}

pub fn create(space: &str, owner: &Device, members: &[Member]) -> Result<Pending> {
    ensure!(members.len() <= 64, "Trop de membres");
    Catalog {
        version: 1,
        members: members.to_vec(),
        entries: Vec::new(),
    }
    .publish(space, None, 1, owner)
}

pub fn revoke(space: &str, base: &Snapshot, owner: &Device, member: &Member) -> Result<Pending> {
    base.check(space, &owner.signing().verifying_key())?;
    let mut catalog = Catalog::load(base)?;
    let index = catalog
        .members
        .iter()
        .position(|m| m.same(member))
        .context("Membre absent")?;
    catalog.members.remove(index);
    catalog.publish(
        space,
        Some(base),
        base.epoch.checked_add(1).context("Époque épuisée")?,
        owner,
    )
}

fn entry(snapshot: &Snapshot, name: &str) -> Result<Entry> {
    Catalog::load(snapshot)?
        .entries
        .into_iter()
        .find(|e| e.name == name)
        .context("Fichier absent")
}

pub fn read(snapshot: &Snapshot, name: &str) -> Result<Vec<u8>> {
    decrypt_entry(&entry(snapshot, name)?)
}

pub(crate) fn visit(
    snapshot: &Snapshot,
    mut visit: impl FnMut(&str, &[u8]) -> Result<()>,
) -> Result<()> {
    for item in Catalog::load(snapshot)?.entries {
        let bytes = zeroize::Zeroizing::new(decrypt_entry(&item)?);
        visit(&item.name, &bytes)?;
    }
    Ok(())
}

fn decrypt_entry(e: &Entry) -> Result<Vec<u8>> {
    let key = e
        .secret
        .parse::<pq::Identity>()
        .map_err(|_| anyhow!("Clé de fichier invalide"))?;
    Ok(age::decrypt(&key, &e.object)?)
}

pub fn ciphertext(snapshot: &Snapshot, name: &str) -> Result<Vec<u8>> {
    Ok(std::mem::take(&mut entry(snapshot, name)?.object))
}

pub fn accept(
    space: &str,
    base: &Snapshot,
    owner: &Device,
    author: &Member,
    proposal: &[u8],
) -> Result<Pending> {
    base.check(space, &owner.signing().verifying_key())?;
    let mut catalog = Catalog::load(base)?;
    // Seul le rôle publié fait autorité, indépendamment du rôle présenté.
    ensure!(
        author.same(&Member::new(owner, Role::Contributor))
            || catalog
                .members
                .iter()
                .any(|m| m.contributor && m.same(author)),
        "Dépôt non autorisé"
    );
    ensure!(catalog.entries.len() < 256, "Catalogue complet");
    let key = ed25519_dalek::VerifyingKey::from_bytes(&author.signing)?;
    let deposit = crate::proposal::open(space, base, owner, &author.recipient()?, &key, proposal)?;
    let data = zeroize::Zeroizing::new(deposit.data);
    ensure!(
        !catalog
            .entries
            .iter()
            .any(|e| e.name == deposit.name
                || (e.author == author.signing && e.proposal == deposit.id)),
        "Nom ou dépôt déjà accepté"
    );
    let identity = pq::Identity::generate();
    let object = age::encrypt(&identity.to_public(), &data)?;
    catalog.entries.push(Entry {
        name: deposit.name,
        author: author.signing,
        proposal: deposit.id,
        secret: identity.to_string().expose_secret().to_owned(),
        object,
    });
    catalog.publish(space, Some(base), base.epoch, owner)
}

#[test]
fn t08_old_file_key_fails_after_revocation() -> Result<()> {
    use crate::{proposal::submit, publication::sync, store::Store};
    let mut store = Store::open(std::path::Path::new(":memory:"))?;
    let owner = Device::generate()?;
    let key = owner.signing().verifying_key();
    let author = Member::new(&owner, Role::Contributor);
    let guest = Device::generate()?;
    let member = Member::new(&guest, Role::Reader);
    let space = "t08";
    create(space, &owner, std::slice::from_ref(&member))?.commit(&mut store)?;
    let base = sync(&store, space, &key, &owner, None)?;
    let add = |base: &Snapshot, name: &str| -> Result<Pending> {
        let bytes = submit(
            space,
            base,
            &owner,
            &owner.recipient(),
            name,
            name.as_bytes(),
        )?;
        accept(space, base, &owner, &author, &bytes)
    };
    add(&base, "before")?.commit(&mut store)?;
    let before = sync(&store, space, &key, &guest, Some(&base))?;
    let old = entry(&before, "before")?
        .secret
        .parse::<pq::Identity>()
        .map_err(|_| anyhow!("Clé absente"))?;
    assert_eq!(read(&before, "before")?, b"before");
    revoke(space, &before, &owner, &member)?.commit(&mut store)?;
    let revoked = sync(&store, space, &key, &owner, Some(&before))?;
    add(&revoked, "after")?.commit(&mut store)?;
    let after = sync(&store, space, &key, &owner, Some(&revoked))?;
    assert_eq!(read(&after, "after")?, b"after");
    let bytes = ciphertext(&after, "after")?;
    assert!(crate::open_age(std::io::Cursor::new(bytes), &old).is_err());
    Ok(())
}
