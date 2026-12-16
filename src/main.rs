use anyhow::{Result, ensure};
use guuu::pages::{Manifest, Verified};
use std::io::{Read, Seek, SeekFrom};
use std::sync::atomic::Ordering;
use std::time::Instant;

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let len = args
        .next()
        .map(|arg| arg.parse::<u64>())
        .transpose()?
        .unwrap_or((8 << 20) + 37);
    ensure!(
        args.next().is_none() && len > 0,
        "Usage : guuu [taille positive en octets]"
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
    let source = Verified::new(file, manifest);
    let counter = source.counter();
    let loads = source.load_counter();
    let mut reader = guuu::open_age(source, &identity)?;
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
    println!(
        "T10 local OK | 100 plages | corpus {len} octets | clair vérifié {total} octets | chiffré lu {} octets | p95 {} µs | chargements réussis {}",
        counter.load(Ordering::Relaxed),
        times[94].as_micros(),
        loads.load(Ordering::Relaxed)
    );
    Ok(())
}
