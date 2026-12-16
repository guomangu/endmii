use anyhow::{Context, Result, ensure};
use guuu::{
    identity::Device,
    invitation::Role,
    proposal::submit,
    publication::sync,
    settings::Config,
    sharing::{Member, accept, create, read, revoke},
    store::Store,
};
use std::{env, path::PathBuf, sync::Barrier};

fn scenario(space: &str, connect: impl Fn() -> Result<Store>) -> Result<()> {
    ensure!(connect()?.tip(space)?.is_none(), "Espace déjà utilisé");
    let owner = Device::generate()?;
    let author = Device::generate()?;
    let reader = Device::generate()?;
    let key = owner.signing().verifying_key();
    let members = [
        Member::new(&author, Role::Contributor),
        Member::new(&reader, Role::Reader),
    ];
    let initial = create(space, &owner, &members)?.commit(&mut connect()?)?;
    let base = sync(&connect()?, space, &key, &owner, None)?;
    let author_base = sync(&connect()?, space, &key, &author, None)?;
    ensure!(base.hash == initial && author_base.hash == initial);
    let deposit = |name: &str| {
        let proposal = submit(
            space,
            &author_base,
            &author,
            &owner.recipient(),
            name,
            name.as_bytes(),
        )?;
        let hash = connect()?.put_deposit(&proposal)?;
        let received = connect()?.deposit(hash)?;
        ensure!(received == proposal, "Dépôt modifié");
        accept(space, &base, &owner, &members[0], &received)
    };
    let a = deposit("alpha.txt")?;
    let b = deposit("beta.txt")?;
    ensure!(connect()?.tip(space)? == Some(initial));

    let mut left = connect()?;
    let mut right = connect()?;
    let gate = Barrier::new(2);
    let (first, second) = std::thread::scope(|scope| {
        let task = scope.spawn(|| {
            gate.wait();
            a.commit(&mut left)
        });
        gate.wait();
        let other = b.commit(&mut right);
        (task.join().expect("Échec du fil de publication"), other)
    });
    let (winner, hash, name, missing, conflict) = match (first, second) {
        (Ok(h), Err(e)) => (&a, h, "alpha.txt", "beta.txt", e),
        (Err(e), Ok(h)) => (&b, h, "beta.txt", "alpha.txt", e),
        _ => anyhow::bail!("Une seule publication doit réussir"),
    };
    ensure!(
        conflict
            .chain()
            .any(|e| e.to_string() == "conflit de publication"),
        "Échec concurrent sans conflit explicite"
    );
    ensure!(connect()?.tip(space)? == Some(hash));
    ensure!(winner.commit(&mut connect()?)? == hash);
    let accepted = sync(&connect()?, space, &key, &owner, Some(&base))?;
    ensure!(accepted.hash == hash && accepted.sequence == base.sequence + 1);
    let before = sync(&connect()?, space, &key, &author, Some(&author_base))?;
    ensure!(read(&before, name)? == name.as_bytes());
    ensure!(read(&before, missing).is_err());

    let latest = revoke(space, &accepted, &owner, &members[0])?.commit(&mut connect()?)?;
    ensure!(winner.commit(&mut connect()?)? == hash);
    ensure!(connect()?.tip(space)? == Some(latest));
    let current = sync(&connect()?, space, &key, &reader, None)?;
    ensure!(current.hash == latest && current.epoch == accepted.epoch + 1);
    ensure!(current.sequence == accepted.sequence + 1);
    ensure!(read(&current, name)? == name.as_bytes());
    let refused = sync(&connect()?, space, &key, &author, Some(&before))
        .err()
        .context("L’appareil révoqué lit le catalogue")?;
    ensure!(
        matches!(
            refused.downcast_ref::<age::DecryptError>(),
            Some(age::DecryptError::NoMatchingKeys)
        ),
        "Refus sans preuve cryptographique"
    );
    Ok(())
}

#[test]
fn sqlite_space() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("store.db");
    scenario(&"a".repeat(64), || Store::open(&path))
}

#[test]
#[ignore = "Écrit dans un espace S3 réel dédié, sans suppression"]
fn real_space() -> Result<()> {
    let path = PathBuf::from(env::var_os("GUUU_REAL_CONFIG").context("GUUU_REAL_CONFIG requis")?);
    ensure!(path.is_absolute(), "Chemin absolu requis");
    let space =
        env::var("GUUU_REAL_SPACE").map_err(|_| anyhow::anyhow!("GUUU_REAL_SPACE requis"))?;
    ensure!(
        space.len() == 64
            && space
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
        "Identifiant d’espace invalide"
    );
    scenario(&space, || Store::s3(Config::load(&path)?, &space))
}
