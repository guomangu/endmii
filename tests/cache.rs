use guuu::pages::{Manifest, Verified};
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::sync::atomic::Ordering::Relaxed;

const PAGE: usize = 1 << 20;

#[test]
fn promoting_first_page_evicts_second_on_33rd_load() -> std::io::Result<()> {
    let mut bytes = vec![0; 33 * PAGE];
    for (i, chunk) in bytes.chunks_mut(PAGE).enumerate() {
        chunk[0] = i as u8;
    }
    let manifest = Manifest::scan(&mut bytes.as_slice())?;
    let mut source = Verified::new(Cursor::new(bytes), manifest);
    let loads = source.load_counter();
    let mut check = |index: usize, expected_loads: u64| -> std::io::Result<()> {
        source.seek(SeekFrom::Start((index * PAGE) as u64))?;
        let mut byte = [0xff];
        source.read_exact(&mut byte)?;
        assert_eq!(byte, [index as u8]);
        assert_eq!(loads.load(Relaxed), expected_loads);
        Ok(())
    };
    for index in 0..32 {
        check(index, index as u64 + 1)?;
    }
    check(0, 32)?;
    check(32, 33)?;
    check(0, 33)?;
    check(1, 34)
}

#[test]
fn invalid_page_is_fetched_again_and_never_counted_as_verified() {
    let manifest = Manifest::scan(&mut &[1u8; 16][..]).unwrap();
    let mut source = Verified::new(Cursor::new([2u8; 16]), manifest);
    let mut byte = [0xff];
    for attempt in 1..=2 {
        assert!(source.read_exact(&mut byte).is_err());
        assert_eq!(byte, [0xff]);
        assert_eq!(source.bytes_read(), attempt * 16);
        assert_eq!(source.load_counter().load(Relaxed), 0);
    }
}
