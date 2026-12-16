use guuu::fill_at;

#[test]
fn arbitrary_splits_match_whole_read() {
    let mut whole = vec![0; (1 << 20) + 37];
    fill_at(0, &mut whole).unwrap();
    let mut split = vec![0xff; whole.len()];
    let mut end = split.len();
    for start in [1 << 20, 65537, 65535, 17, 8, 7, 0] {
        fill_at(start as u64, &mut split[start..end]).unwrap();
        end = start;
    }
    assert!(whole == split);
}

#[test]
fn offsets_keep_high_bits() {
    let mut low = [0; 128];
    let mut high = [0; 128];
    fill_at(31, &mut low).unwrap();
    fill_at((1 << 32) + 31, &mut high).unwrap();
    assert_ne!(low, high);
}

#[test]
fn last_byte_is_addressable_without_wraparound() {
    let mut tail = [0; 17];
    fill_at(u64::MAX - 16, &mut tail).unwrap();
    let mut last = [0xff];
    fill_at(u64::MAX, &mut last).unwrap();
    assert_eq!(last[0], tail[16]);
    fill_at(u64::MAX, &mut []).unwrap();
    assert!(fill_at(u64::MAX, &mut [0; 2]).is_err());
    assert!(fill_at(u64::MAX - 15, &mut tail).is_err());
}
