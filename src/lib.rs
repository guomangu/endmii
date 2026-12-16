use std::io;

/// Reproduit une plage du corpus synthétique v1 sans générer son préfixe.
/// Usage de test uniquement. Ne convient jamais à la génération de secrets.
///
/// # Errors
/// Retourne InvalidInput sans modifier le tampon si le dernier offset dépasse u64.
pub fn fill_at(offset: u64, out: &mut [u8]) -> io::Result<()> {
    if let Some(last) = out.len().checked_sub(1) {
        offset
            .checked_add(last as u64)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "plage hors corpus"))?;
    }

    let mut block = offset / 8;
    let mut skip = (offset % 8) as usize;
    let mut remaining = out;
    while !remaining.is_empty() {
        let bytes = block.wrapping_mul(0x9e37_79b9_7f4a_7c15).to_be_bytes();
        let count = remaining.len().min(8 - skip);
        remaining[..count].copy_from_slice(&bytes[skip..skip + count]);
        remaining = &mut remaining[count..];
        block += 1;
        skip = 0;
    }
    Ok(())
}

#[test]
fn corpus_v1() {
    let mut buf = [0; 9];
    fill_at(7, &mut buf).unwrap();
    assert_eq!(buf, [0, 0x9e, 0x37, 0x79, 0xb9, 0x7f, 0x4a, 0x7c, 0x15]);
}
