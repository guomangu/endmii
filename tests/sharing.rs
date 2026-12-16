use anyhow::Result;
use guuu::{
    identity::Device,
    invitation::Role,
    proposal::submit,
    publication::sync,
    sharing::{Member, accept, ciphertext, create, read, revoke},
    store::Store,
};

const SHARED: &str = "0123456789abcdef0123456789abcdef";
const PRIVATE: &str = "abcdef0123456789abcdef0123456789";
const NAME: &str = "video-unique-1217.mkv";

fn contributor(device: &Device) -> Member {
    Member::new(device, Role::Contributor)
}

#[test]
fn t01_t14_identical_names_stay_in_separate_spaces() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    let mut store = Store::open(&path)?;
    let host = Device::generate()?;
    let guest = Device::generate()?;
    let public = host.signing().verifying_key();
    let private = guest.signing().verifying_key();
    for (space, owner, members, data) in [
        (PRIVATE, &guest, vec![], b"private-142536".as_slice()),
        (SHARED, &host, vec![contributor(&guest)], b"shared"),
    ] {
        create(space, owner, &members)?.commit(&mut store)?;
        let base = sync(&store, space, &owner.signing().verifying_key(), owner, None)?;
        let proposal = submit(space, &base, &guest, &owner.recipient(), NAME, data)?;
        accept(space, &base, owner, &contributor(&guest), &proposal)?.commit(&mut store)?;
    }
    let a = sync(&store, PRIVATE, &private, &guest, None)?;
    let b = sync(&store, SHARED, &public, &guest, None)?;
    assert_eq!(read(&a, NAME)?, b"private-142536");
    assert_eq!(read(&b, NAME)?, b"shared");
    assert_ne!(ciphertext(&a, NAME)?, ciphertext(&b, NAME)?);
    drop(store);
    let bytes = std::fs::read(&path)?;
    for needle in [NAME.as_bytes(), b"private-142536"] {
        assert!(!bytes.windows(needle.len()).any(|w| w == needle));
    }
    let copy = dir.path().join("copy.db");
    std::fs::copy(path, &copy)?;
    let copied = Store::open(&copy)?;
    assert!(sync(&copied, PRIVATE, &private, &host, None).is_err());
    assert_eq!(
        read(&sync(&copied, SHARED, &public, &host, None)?, NAME)?,
        b"shared"
    );
    Ok(())
}

#[test]
fn t09_registry_rejects_impersonation_role_escalation_and_replay() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut store = Store::open(&dir.path().join("db"))?;
    let owner = Device::generate()?;
    let author = Device::generate()?;
    let reader = Device::generate()?;
    let key = owner.signing().verifying_key();
    create(
        SHARED,
        &owner,
        &[contributor(&author), Member::new(&reader, Role::Reader)],
    )?
    .commit(&mut store)?;
    let base = sync(&store, SHARED, &key, &owner, None)?;
    let make = |device| submit(SHARED, &base, device, &owner.recipient(), NAME, b"one");
    let proposal = make(&author)?;
    let member = contributor(&author);
    assert!(
        accept(
            SHARED,
            &base,
            &owner,
            &contributor(&reader),
            &make(&reader)?
        )
        .is_err()
    );
    assert!(accept(SHARED, &base, &owner, &contributor(&owner), &proposal).is_err());
    let pending = accept(SHARED, &base, &owner, &member, &proposal)?;
    assert_eq!(store.tip(SHARED)?, Some(base.hash));
    pending.commit(&mut store)?;
    let next = sync(&store, SHARED, &key, &owner, Some(&base))?;
    assert!(accept(SHARED, &next, &owner, &member, &proposal).is_err());
    let duplicate = submit(SHARED, &next, &author, &owner.recipient(), NAME, b"two")?;
    assert!(accept(SHARED, &next, &owner, &member, &duplicate).is_err());
    assert_eq!(read(&next, NAME)?, b"one");
    assert_eq!(store.tip(SHARED)?, Some(next.hash));
    Ok(())
}

#[test]
fn t08_t09_revocation_preserves_only_old_access() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut store = Store::open(&dir.path().join("db"))?;
    let owner = Device::generate()?;
    let removed = Device::generate()?;
    let kept = Device::generate()?;
    let key = owner.signing().verifying_key();
    create(SHARED, &owner, &[contributor(&removed), contributor(&kept)])?.commit(&mut store)?;
    let base = sync(&store, SHARED, &key, &owner, None)?;
    let old = submit(SHARED, &base, &removed, &owner.recipient(), NAME, b"old")?;
    accept(SHARED, &base, &owner, &contributor(&removed), &old)?.commit(&mut store)?;
    let before = sync(&store, SHARED, &key, &owner, None)?;
    let cached = sync(&store, SHARED, &key, &removed, None)?;
    let make = |base| submit(SHARED, base, &kept, &owner.recipient(), "future", b"new");
    let stale = make(&before)?;
    revoke(SHARED, &before, &owner, &contributor(&removed))?.commit(&mut store)?;
    let after = sync(&store, SHARED, &key, &owner, Some(&before))?;
    assert_eq!(after.epoch, before.epoch + 1);
    assert!(accept(SHARED, &after, &owner, &contributor(&kept), &stale).is_err());
    accept(SHARED, &after, &owner, &contributor(&kept), &make(&after)?)?.commit(&mut store)?;
    let current = sync(&store, SHARED, &key, &kept, None)?;
    assert_eq!(read(&current, "future")?, b"new");
    assert_eq!(read(&cached, NAME)?, b"old");
    assert!(sync(&store, SHARED, &key, &removed, None).is_err());
    let encrypted = ciphertext(&current, "future")?;
    let secret = removed.encode();
    let old_key: age::pq::Identity = secret.split(':').nth(1).unwrap().parse().unwrap();
    assert!(age::decrypt(&old_key, &encrypted).is_err());
    Ok(())
}
