use anyhow::{Result, ensure};
use guuu::pages::{Manifest, Verified};
use std::io::{Read, Seek, SeekFrom};
use std::sync::atomic::Ordering;
use std::time::Instant;

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let first = args.next();
    if first.as_deref() == Some("identity-demo") {
        ensure!(args.next().is_none(), "Usage : guuu identity-demo");
        return identity_demo();
    }
    let (config, size) = if first.as_deref() == Some("s3-test") {
        let path = args
            .next()
            .ok_or_else(|| anyhow::anyhow!("Fichier de configuration S3 requis"))?;
        let config = guuu::settings::Config::load(std::path::Path::new(&path))?;
        (Some(config), args.next())
    } else {
        (None, first)
    };
    let len = size
        .map(|arg| arg.parse::<u64>())
        .transpose()?
        .unwrap_or((8 << 20) + 37);
    ensure!(
        args.next().is_none() && len > 0,
        "Usage : guuu [s3-test FICHIER] [taille positive en octets]"
    );
    #[expect(
        deprecated,
        reason = "Prototype X25519 imposé par le cahier, données jetables"
    )]
    let identity = age::x25519::Identity::generate();
    let mut file = tempfile::tempfile()?;
    guuu::encrypt_corpus(&mut file, len, &identity.to_public())?;
    file.rewind()?;
    let manifest = Manifest::scan(&mut file)?;
    file.rewind()?;
    let report = if let Some(config) = config {
        let object = guuu::s3::Object::upload(config, &mut file)?;
        let result = check(
            "s3-test",
            len,
            guuu::ranged::Remote::new(&object),
            manifest,
            &identity,
        );
        let cleanup = object.delete();
        if result.is_err() && cleanup.is_err() {
            eprintln!("Échec de suppression de l’objet S3 après erreur de lecture");
        }
        cleanup?;
        result?
    } else {
        check("local", len, file, manifest, &identity)?
    };
    println!("{report}");
    Ok(())
}

fn check(
    mode: &str,
    len: u64,
    input: impl Read + Seek,
    manifest: Manifest,
    identity: &dyn age::Identity,
) -> Result<String> {
    let source = Verified::new(input, manifest);
    let counter = source.counter();
    let loads = source.load_counter();
    let mut reader = guuu::open_age(source, identity)?;
    let mut times = Vec::with_capacity(100);
    let mut state = 42u64;
    let mut total = 0;
    for i in 0..100 {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        let start = match i {
            0 => 0,
            1 => len - 1,
            2 => len.saturating_sub(65539),
            3 => 65535.min(len - 1),
            4 => 1048575.min(len - 1),
            _ => state % len,
        };
        let size = (len - start).min(if i < 5 {
            65539
        } else {
            1 + (state >> 32) % 131072
        }) as usize;
        let mut got = vec![0; size];
        let mut expected = vec![0; size];
        guuu::fill_at(start, &mut expected)?;
        let clock = Instant::now();
        reader.seek(SeekFrom::Start(start))?;
        reader.read_exact(&mut got)?;
        times.push(clock.elapsed());
        ensure!(got == expected, "Écart à la plage {i}, position {start}");
        total += size;
    }
    times.sort_unstable();
    Ok(format!(
        "T10 {mode} OK | 100 plages | corpus {len} octets | clair vérifié {total} octets | chiffré lu {} octets | p95 {} µs | chargements réussis {}",
        counter.load(Ordering::Relaxed),
        times[94].as_micros(),
        loads.load(Ordering::Relaxed)
    ))
}

fn identity_demo() -> Result<()> {
    use guuu::{
        identity::Device,
        invitation::{Invitation, Role, fingerprint},
        vault,
    };
    ensure!(
        std::env::var("GUUU_ISOLATED").as_deref() == Ok("1")
            && std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some_and(|s| !s.is_empty()),
        "Session isolée requise via bash tests/isolated.sh"
    );
    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| anyhow::anyhow!("Aléa indisponible"))?;
    let profile = format!("demo-{}", hex::encode(nonce));
    let owner = Device::generate()?;
    let identify =
        |device: &Device| fingerprint(&device.recipient(), &device.signing().verifying_key());
    let expected = identify(&owner);
    vault::store(&profile, &owner)?;
    drop(owner);
    let loaded = vault::load(&profile);
    vault::clear(&profile)?;
    let loaded = loaded?;
    ensure!(
        identify(&loaded) == expected,
        "Identité du coffre inattendue"
    );
    let recovery = age::pq::Identity::generate();
    let kit = loaded.backup(&recovery.to_public())?;
    drop(loaded);
    let restored = Device::restore(&kit, &recovery)?;
    ensure!(
        identify(&restored) == expected,
        "Identité restaurée inattendue"
    );
    let guest = Device::generate()?;
    let invitation = Invitation {
        endpoint: "https://storage.example.invalid",
        space: "cinema",
        revision: 1,
        role: Role::Reader,
    };
    let signed = invitation.sign(
        &restored,
        &guest.recipient(),
        &guest.signing().verifying_key(),
    )?;
    invitation.verify(
        &signed,
        &restored.recipient(),
        &restored.signing().verifying_key(),
        &guest,
    )?;
    println!("identity-demo OK");
    Ok(())
}
