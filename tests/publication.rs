use anyhow::Result;
use guuu::identity::Device;
use guuu::publication::{Snapshot, prepare, sync};
use guuu::store::Store;
use std::sync::Barrier;

const SPACE: &str = "0123456789abcdef0123456789abcdef";
const OTHER: &str = "abcdef0123456789abcdef0123456789";

fn initial(store: &mut Store, owner: &Device) -> Result<Snapshot> {
    let first = prepare(SPACE, None, 1, b"initial", owner, &[])?;
    let hash = first.commit(store)?;
    let snapshot = sync(store, SPACE, &owner.signing().verifying_key(), owner, None)?;
    assert_eq!(snapshot.hash, hash);
    assert_eq!(snapshot.body, b"initial");
    Ok(snapshot)
}

#[test]
fn t04_only_one_concurrent_writer_advances_the_tip() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    let mut left = Store::open(&path)?;
    let owner = Device::generate()?;
    let base = initial(&mut left, &owner)?;
    let mut right = Store::open(&path)?;
    let a = prepare(SPACE, Some(&base), 1, b"a", &owner, &[])?;
    let b = prepare(SPACE, Some(&base), 1, b"b", &owner, &[])?;
    let gate = Barrier::new(2);
    let (a, b) = std::thread::scope(|s| {
        let handle = s.spawn(|| {
            gate.wait();
            a.commit(&mut left)
        });
        gate.wait();
        let other = b.commit(&mut right);
        (handle.join().unwrap(), other)
    });
    let (hash, body, conflict) = match (a, b) {
        (Ok(h), Err(e)) => (h, b"a", e),
        (Err(e), Ok(h)) => (h, b"b", e),
        _ => panic!("Un seul auteur doit réussir"),
    };
    assert!(format!("{conflict:#}").contains("conflit de publication"));
    assert_eq!(right.tip(SPACE)?, Some(hash));
    let winner = sync(
        &left,
        SPACE,
        &owner.signing().verifying_key(),
        &owner,
        Some(&base),
    )?;
    assert_eq!(winner.hash, hash);
    assert_eq!(winner.sequence, base.sequence + 1);
    assert_eq!(&winner.body[..], body);
    Ok(())
}

#[test]
fn t05_retry_after_lost_ack_does_not_duplicate_or_rewind() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    let owner = Device::generate()?;
    let key = owner.signing().verifying_key();
    let mut store = Store::open(&path)?;
    let base = initial(&mut store, &owner)?;
    let pending = prepare(SPACE, Some(&base), 1, b"second", &owner, &[])?;
    assert_eq!(store.tip(SPACE)?, Some(base.hash));
    pending.commit(&mut store)?;
    drop(store);
    let mut store = Store::open(&path)?;
    let second = sync(&store, SPACE, &key, &owner, Some(&base))?;
    assert_eq!(second.body, b"second");
    assert_eq!(second.sequence, base.sequence + 1);
    assert_eq!(pending.commit(&mut store)?, second.hash);
    let last = prepare(SPACE, Some(&second), 1, b"third", &owner, &[])?.commit(&mut store)?;
    assert_eq!(pending.commit(&mut store)?, second.hash);
    assert_eq!(store.tip(SPACE)?, Some(last));
    let current = sync(&store, SPACE, &key, &owner, Some(&second))?;
    assert_eq!(current.sequence, second.sequence + 1);
    assert_eq!(current.body, b"third");
    Ok(())
}

#[test]
fn t07_reject_rollback_cross_space_and_unauthorized_reader() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    let mut store = Store::open(&path)?;
    let owner = Device::generate()?;
    let key = owner.signing().verifying_key();
    let base = initial(&mut store, &owner)?;
    let reader = Device::generate()?;
    let readers = [reader.recipient()];
    let healthy =
        prepare(SPACE, Some(&base), 1, b"healthy", &owner, &readers)?.commit(&mut store)?;
    assert_eq!(sync(&store, SPACE, &key, &reader, None)?.body, b"healthy");
    let trusted = sync(&store, SPACE, &key, &owner, Some(&base))?;
    assert!(sync(&store, SPACE, &key, &Device::generate()?, None).is_err());
    let other = prepare(OTHER, None, 1, b"other", &owner, &readers)?.commit(&mut store)?;
    let raw = rusqlite::Connection::open(&path)?;
    let replace = |hash: [u8; 32]| -> Result<()> {
        assert_eq!(
            raw.execute(
                "UPDATE tips SET hash = ?1 WHERE space = ?2",
                rusqlite::params![&hash[..], SPACE]
            )?,
            1
        );
        Ok(())
    };
    for bad in [base.hash, other] {
        replace(bad)?;
        assert!(sync(&store, SPACE, &key, &owner, Some(&trusted)).is_err());
        assert_eq!(trusted.hash, healthy);
        assert_eq!(trusted.body, b"healthy");
    }
    assert!(sync(&store, SPACE, &key, &owner, None).is_err());
    replace(healthy)?;
    let recovered = sync(&store, SPACE, &key, &owner, Some(&trusted))?;
    assert_eq!(recovered.hash, healthy);
    assert_eq!(recovered.body, b"healthy");
    Ok(())
}

#[test]
fn t07_reject_corrupt_catalog_and_missing_intermediate_head() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    let mut store = Store::open(&path)?;
    let owner = Device::generate()?;
    let key = owner.signing().verifying_key();
    let base = initial(&mut store, &owner)?;
    let mid = prepare(SPACE, Some(&base), 1, b"middle", &owner, &[])?.commit(&mut store)?;
    let second = sync(&store, SPACE, &key, &owner, Some(&base))?;
    let last = prepare(SPACE, Some(&second), 1, b"last", &owner, &[])?.commit(&mut store)?;
    let read = || sync(&store, SPACE, &key, &owner, Some(&base));
    assert_eq!(read()?.hash, last);
    let raw = rusqlite::Connection::open(&path)?;
    let backup: Vec<u8> = raw.query_row("SELECT data FROM objects WHERE kind='catalog' AND hash=(SELECT catalog FROM publications WHERE hash=?1)", [&last[..]], |row| row.get(0))?;
    assert_eq!(raw.execute("UPDATE objects SET data=zeroblob(length(data)) WHERE kind='catalog' AND hash=(SELECT catalog FROM publications WHERE hash=?1)", [&last[..]])?,1);
    assert!(read().is_err());
    raw.execute("UPDATE objects SET data=?2 WHERE kind='catalog' AND hash=(SELECT catalog FROM publications WHERE hash=?1)", rusqlite::params![&last[..],backup])?;
    assert_eq!(read()?.hash, last);
    assert_eq!(
        raw.execute(
            "DELETE FROM objects WHERE kind='head' AND hash=?1",
            [&mid[..]]
        )?,
        1
    );
    assert!(read().is_err());
    Ok(())
}
