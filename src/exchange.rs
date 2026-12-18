//! Codes publics. Comparer les empreintes par un canal indépendant avant admission.
use crate::{
    attachment,
    identity::Device,
    invitation::{self, Role},
    publication::{self, Pending, Snapshot},
    settings::Config,
    sharing::{self, Member},
    store::Store,
};
use anyhow::{Context, Result, anyhow, ensure};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

const DOMAIN: &[u8] = b"guuu/exchange/invitation/v1";
const MAX_TEXT: usize = 64 * 1024;
type Hash = [u8; 32];

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Space {
    version: u8,
    id: String,
    destination: String,
    owner: Member,
    hash: Hash,
    sequence: u64,
    epoch: u64,
}

#[derive(Serialize)]
pub struct View {
    pub id: String,
    pub destination: String,
    pub owner: String,
    pub role: String,
    pub sequence: u64,
    pub members: Vec<MemberView>,
    pub files: Vec<String>,
    pub media: Vec<MediaView>,
}

#[derive(Serialize)]
pub struct MediaView {
    pub name: String,
    pub size: u64,
}

#[derive(Serialize)]
pub struct MemberView {
    pub fingerprint: String,
    pub role: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Grant {
    space: Space,
    guest: String,
    role: String,
}

#[derive(Serialize, Deserialize)]
enum Code {
    Card(Member),
    Invite {
        owner: Member,
        #[serde(with = "serde_bytes")]
        signature: Vec<u8>,
    },
    Deposit {
        space: String,
        author: String,
        hash: Hash,
    },
}

fn encode(value: &impl Serialize) -> String {
    let mut buf = Vec::new();
    ciborium::into_writer(value, &mut buf).expect("Sérialisation CBOR en mémoire");
    hex::encode(buf)
}
fn decode<T: DeserializeOwned + Serialize>(code: &str) -> Result<T> {
    ensure!(code.len() <= 16384, "Code trop long");
    let bytes = hex::decode(code).map_err(|_| anyhow!("Code invalide"))?;
    let value: T =
        ciborium::from_reader(bytes.as_slice()).map_err(|_| anyhow!("Code illisible"))?;
    ensure!(encode(&value) == code, "Encodage non canonique");
    Ok(value)
}
fn opaque(id: &str) -> bool {
    id.len() == 64
        && id.bytes().any(|b| b != b'0')
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
pub fn card(device: &Device) -> String {
    encode(&Code::Card(Member::new(device, Role::Reader)))
}
pub fn fingerprint(device: &Device) -> String {
    invitation::fingerprint(&device.recipient(), &device.signing().verifying_key())
}

fn grant(code: Code) -> Result<Grant> {
    let Code::Invite { owner, signature } = code else {
        anyhow::bail!("Invitation attendue")
    };
    let grant: Grant = publication::verify(DOMAIN, &signature, &owner.key()?)?;
    grant.space.validate()?;
    ensure!(
        owner.same(&grant.space.owner)
            && opaque(&grant.guest)
            && matches!(grant.role.as_str(), "reader" | "contributor"),
        "Invitation invalide"
    );
    Ok(grant)
}
pub fn inspect(code: &str) -> Result<String> {
    match decode(code)? {
        Code::Card(member) => member.fingerprint(),
        other => grant(other)?.space.owner.fingerprint(),
    }
}
pub fn invitation_space(code: &str) -> Result<String> {
    Ok(grant(decode(code)?)?.space.id)
}
pub fn create(store: &mut Store, device: &Device, id: &str, destination: &str) -> Result<Space> {
    ensure!(
        opaque(id) && opaque(destination),
        "Espace ou destination invalide"
    );
    let hash = sharing::create(id, device, &[])?.commit(store)?;
    Ok(Space {
        version: 1,
        id: id.into(),
        destination: destination.into(),
        owner: Member::new(device, Role::Reader),
        hash,
        sequence: 1,
        epoch: 1,
    })
}
pub fn join(
    store: &Store,
    device: &Device,
    destination: &str,
    code: &str,
    expected: &str,
) -> Result<Space> {
    let Grant {
        mut space,
        guest,
        role,
    } = grant(decode(code)?)?;
    ensure!(
        space.owner.fingerprint()? == expected
            && space.destination == destination
            && guest == fingerprint(device),
        "Invitation hors contexte"
    );
    let snapshot = space.sync(store, device)?;
    ensure!(space.role(&snapshot, device)? == role, "Rôle différent");
    Ok(space)
}

fn member(base: &Snapshot, id: &str) -> Result<Member> {
    for m in sharing::describe(base)?.0 {
        if m.fingerprint()? == id {
            return Ok(m);
        }
    }
    anyhow::bail!("Membre absent")
}

impl Space {
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn destination(&self) -> &str {
        &self.destination
    }
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.version == 1
                && opaque(&self.id)
                && opaque(&self.destination)
                && self.hash != [0; 32]
                && self.epoch > 0
                && self.sequence >= self.epoch
                && self.owner.role() == "reader",
            "Espace invalide"
        );
        self.owner.fingerprint()?;
        Ok(())
    }
    fn sync(&mut self, store: &Store, device: &Device) -> Result<Snapshot> {
        self.validate()?;
        let base = publication::sync_at(
            store,
            &self.id,
            &self.owner.key()?,
            device,
            Some((self.hash, self.sequence, self.epoch)),
        )?;
        self.role(&base, device)?;
        self.hash = base.hash;
        self.sequence = base.sequence;
        self.epoch = base.epoch;
        Ok(base)
    }
    fn authorize(&self, device: &Device) -> Result<()> {
        ensure!(
            self.owner.same(&Member::new(device, Role::Reader)),
            "Propriétaire requis"
        );
        Ok(())
    }
    fn role(&self, base: &Snapshot, device: &Device) -> Result<&'static str> {
        if self.authorize(device).is_ok() {
            return Ok("owner");
        }
        Ok(member(base, &fingerprint(device))?.role())
    }
    fn commit(&mut self, store: &mut Store, pending: Pending, epoch: u64) -> Result<()> {
        let next = self.sequence.checked_add(1).context("Séquence épuisée")?;
        self.hash = pending.commit(store)?;
        self.sequence = next;
        self.epoch = epoch;
        Ok(())
    }

    pub fn view(&mut self, store: &mut Store, device: &Device) -> Result<View> {
        let base = self.sync(store, device)?;
        let (members, _) = sharing::describe(&base)?;
        let mut files = Vec::new();
        let mut media = Vec::new();
        sharing::visit(&base, |name, data| {
            if let Some(desc) = attachment::parse(data, name, &self.id, &self.destination)? {
                media.push(MediaView {
                    name: name.into(),
                    size: desc.size,
                });
            } else {
                files.push(name.into());
            }
            Ok(())
        })?;
        let members = members
            .iter()
            .map(|m| {
                Ok(MemberView {
                    fingerprint: m.fingerprint()?,
                    role: m.role().into(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(View {
            id: self.id.clone(),
            destination: self.destination.clone(),
            owner: self.owner.fingerprint()?,
            role: self.role(&base, device)?.into(),
            sequence: self.sequence,
            members,
            files,
            media,
        })
    }

    // Historical fixtures only. A device fingerprint cannot establish storage isolation.
    #[cfg(test)]
    pub fn invite(
        &mut self,
        store: &mut Store,
        device: &Device,
        card: &str,
        expected: &str,
        role: &str,
    ) -> Result<String> {
        self.authorize(device)?;
        let Code::Card(guest) = decode(card)? else {
            anyhow::bail!("Carte attendue")
        };
        ensure!(guest.fingerprint()? == expected, "Empreinte différente");
        let base = self.sync(store, device)?;
        let pending = sharing::add(&self.id, &base, device, guest, role)?;
        self.commit(store, pending, base.epoch)?;
        let grant = Grant {
            space: self.clone(),
            guest: expected.into(),
            role: role.into(),
        };
        Ok(encode(&Code::Invite {
            owner: self.owner.clone(),
            signature: publication::sign(DOMAIN, &grant, device)?,
        }))
    }

    pub fn submit(
        &mut self,
        store: &mut Store,
        device: &Device,
        name: &str,
        text: &str,
    ) -> Result<String> {
        ensure!(text.len() <= MAX_TEXT, "Texte trop long");
        let base = self.sync(store, device)?;
        ensure!(
            self.role(&base, device)? != "reader",
            "Contribution interdite"
        );
        self.deposit(store, device, &base, name, text.as_bytes())
    }

    pub fn attach(
        &mut self,
        store: &mut Store,
        device: &Device,
        config: Config,
        name: &str,
        size: u64,
        input: impl std::io::Read,
    ) -> Result<String> {
        ensure!(
            hex::encode(crate::s3::destination(&config)) == self.destination,
            "Destination différente"
        );
        let base = self.sync(store, device)?;
        ensure!(
            self.role(&base, device)? != "reader",
            "Contribution interdite"
        );
        let names = sharing::describe(&base)?.1;
        ensure!(
            names.len() < 256 && !names.iter().any(|existing| existing == name),
            "Nom pris ou catalogue complet"
        );
        let bytes = attachment::upload(config, &self.id, name, size, input)?;
        self.deposit(store, device, &base, name, &bytes)
    }

    pub fn open_media(
        &mut self,
        store: &mut Store,
        device: &Device,
        config: Config,
        name: &str,
    ) -> Result<(u64, impl std::io::Read + std::io::Seek + Send + use<>)> {
        ensure!(
            hex::encode(crate::s3::destination(&config)) == self.destination,
            "Destination différente"
        );
        let base = self.sync(store, device)?;
        let bytes = zeroize::Zeroizing::new(sharing::read(&base, name)?);
        let desc = attachment::parse(&bytes, name, &self.id, &self.destination)?
            .context("Pièce jointe requise")?;
        Ok((desc.size, desc.open(config, &self.id)?))
    }

    fn deposit(
        &self,
        store: &Store,
        device: &Device,
        base: &Snapshot,
        name: &str,
        data: &[u8],
    ) -> Result<String> {
        let bytes =
            crate::proposal::submit(&self.id, base, device, &self.owner.recipient()?, name, data)?;
        let hash = store.put_deposit(&bytes)?;
        Ok(encode(&Code::Deposit {
            space: self.id.clone(),
            author: fingerprint(device),
            hash,
        }))
    }

    pub fn accept(&mut self, store: &mut Store, device: &Device, code: &str) -> Result<()> {
        self.authorize(device)?;
        let Code::Deposit {
            space,
            author,
            hash,
        } = decode(code)?
        else {
            anyhow::bail!("Code de dépôt attendu")
        };
        ensure!(space == self.id && opaque(&author), "Dépôt hors espace");
        let base = self.sync(store, device)?;
        let sender = if author == fingerprint(device) {
            self.owner.clone()
        } else {
            let m = member(&base, &author)?;
            ensure!(m.role() == "contributor", "Dépôt interdit");
            m
        };
        let bytes = store.deposit(hash)?;
        let opened = crate::proposal::open(
            &self.id,
            &base,
            device,
            &sender.recipient()?,
            &sender.key()?,
            &bytes,
        )?;
        let data = zeroize::Zeroizing::new(opened.data);
        attachment::parse(&data, &opened.name, &self.id, &self.destination)?;
        let pending = sharing::accept(&self.id, &base, device, &sender, &bytes)?;
        self.commit(store, pending, base.epoch)
    }

    pub fn read(&mut self, store: &mut Store, device: &Device, name: &str) -> Result<String> {
        let base = self.sync(store, device)?;
        let data = zeroize::Zeroizing::new(sharing::read(&base, name)?);
        ensure!(
            attachment::parse(&data, name, &self.id, &self.destination)?.is_none(),
            "Texte requis"
        );
        Ok(std::str::from_utf8(&data)?.to_owned())
    }

    pub fn revoke(&mut self, store: &mut Store, device: &Device, fingerprint: &str) -> Result<()> {
        self.authorize(device)?;
        let base = self.sync(store, device)?;
        let pending = sharing::revoke(&self.id, &base, device, &member(&base, fingerprint)?)?;
        self.commit(
            store,
            pending,
            base.epoch.checked_add(1).context("Époque épuisée")?,
        )
    }
}

#[test]
fn three_devices_and_persisted_anchor() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("exchange.db");
    let mut store = Store::open(&path)?;
    let owner = Device::generate()?;
    let guest = Device::generate()?;
    let reader = Device::generate()?;
    let id = crate::store::random_space()?;
    let target = "ba".repeat(32);
    let mut admin = create(&mut store, &owner, &id, &target)?;
    let first = admin.hash;
    let pinned = fingerprint(&owner);
    assert!(
        admin
            .invite(&mut store, &owner, &card(&guest), &pinned, "reader")
            .is_err()
    );
    assert_eq!(store.tip(&id)?, Some(first));
    let invite = admin.invite(
        &mut store,
        &owner,
        &card(&guest),
        &fingerprint(&guest),
        "contributor",
    )?;
    assert_eq!(inspect(&invite)?, pinned);
    assert_eq!(invitation_space(&invite)?, id);
    assert!(join(&store, &reader, &target, &invite, &pinned).is_err());
    assert!(join(&store, &guest, &target, &invite, &fingerprint(&reader)).is_err());
    let mut contributor = join(&store, &guest, &target, &invite, &pinned)?;
    let invite = admin.invite(
        &mut store,
        &owner,
        &card(&reader),
        &fingerprint(&reader),
        "reader",
    )?;
    let mut access = join(&store, &reader, &target, &invite, &pinned)?;
    assert!(access.submit(&mut store, &reader, "x", "x").is_err());
    let code = contributor.submit(&mut store, &guest, "note", "Échange")?;
    admin.accept(&mut store, &owner, &code)?;
    assert!(admin.accept(&mut store, &owner, &code).is_err());
    assert_eq!(access.read(&mut store, &reader, "note")?, "Échange");
    let mut restored: Space = decode(&encode(&access))?;
    admin.revoke(&mut store, &owner, &fingerprint(&guest))?;
    assert!(contributor.view(&mut store, &guest).is_err());
    assert_eq!(restored.read(&mut store, &reader, "note")?, "Échange");
    let latest = restored.hash;
    let db = rusqlite::Connection::open(path)?;
    db.execute("UPDATE tips SET hash=?1", [first])?;
    assert!(restored.view(&mut store, &reader).is_err());
    assert_eq!(restored.hash, latest);
    Ok(())
}

#[test]
fn sqlite_rejects_descriptor_confusion_and_replay() -> Result<()> {
    let mut store = Store::open(std::path::Path::new(":memory:"))?;
    let owner = Device::generate()?;
    let id = crate::store::random_space()?;
    let mut space = create(&mut store, &owner, &id, &"aa".repeat(32))?;
    let base = space.sync(&store, &owner)?;
    let bogus = space.deposit(&store, &owner, &base, "x.webm", b"\xffGUUU/media/1\0bad")?;
    assert!(space.accept(&mut store, &owner, &bogus).is_err());
    assert_eq!(store.tip(&id)?, Some(base.hash));
    let code = space.submit(&mut store, &owner, "x.webm", "GUUU/media/1")?;
    space.accept(&mut store, &owner, &code)?;
    assert!(space.accept(&mut store, &owner, &code).is_err());
    let view = space.view(&mut store, &owner)?;
    assert_eq!(view.files, ["x.webm"]);
    assert!(view.media.is_empty());
    Ok(())
}
