use guuu::pages::{Manifest, Verified};
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::process::Command;

const PAGE: usize = 1 << 20;

fn reject_change(change: impl FnOnce(&mut Vec<u8>), offset: usize) {
    let mut bytes = vec![1; PAGE * 2 + 17];
    bytes[PAGE..].fill(2);
    let manifest = Manifest::scan(&mut bytes.as_slice()).unwrap();
    change(&mut bytes);
    let mut source = Verified::new(Cursor::new(bytes), manifest);
    source.seek(SeekFrom::Start(offset as u64)).unwrap();
    let mut buf = [0xaa; 8];
    assert!(source.read_exact(&mut buf).is_err());
    assert_eq!(buf, [0xaa; 8]);
}

#[test]
fn t06_corrupt_page_rejected_even_before_changed_byte() {
    reject_change(|b| b[2 * PAGE - 1] ^= 1, PAGE);
}

#[test]
fn t06_truncated_tail_rejected() {
    reject_change(|b| b.truncate(b.len() - 1), 2 * PAGE);
}

#[test]
fn t06_swapped_pages_rejected() {
    reject_change(|b| b[..2 * PAGE].rotate_left(PAGE), 0);
}

#[test]
fn t10_cli_checks_100_ranges() {
    let output = Command::new(env!("CARGO_BIN_EXE_guuu"))
        .arg("1048613")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(String::from_utf8_lossy(&output.stdout).contains("100 plages | corpus 1048613 octets"));
}

#[test]
fn age_chunk_boundaries_and_eof() -> anyhow::Result<()> {
    #[expect(deprecated, reason = "Interop X25519 sur données de test jetables")]
    let id = age::x25519::Identity::generate();
    for size in [65535, 65536, 65537, 131072] {
        let mut bytes = Vec::new();
        guuu::encrypt_corpus(&mut bytes, size, &id.to_public())?;
        let mut reader = guuu::open_age(Cursor::new(bytes), &id)?;
        let mut expected = [0; 3];
        guuu::fill_at(size - 3, &mut expected)?;
        reader.seek(SeekFrom::Start(size - 3))?;
        let mut got = [0; 3];
        reader.read_exact(&mut got)?;
        assert_eq!(got, expected);
        assert_eq!(reader.read(&mut got)?, 0);
    }
    Ok(())
}
