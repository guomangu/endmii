# Run only in the ephemeral Windows runner, on a fresh account.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or (Test-Path "$env:LOCALAPPDATA\GUUU")) {
  throw 'Fresh runner required'
}
$probe = @'
    #[test]
    fn rc58_dpapi_profile() {
        let empty = format!("{}\n", "0".repeat(64));
        assert_eq!(store("read").unwrap(),empty.as_bytes());
        let record=format!("{}:{}:{}:{}", "a".repeat(64),"b".repeat(64),"c".repeat(32),"d".repeat(80));
        let request=format!("write:{empty}{record}");
        let next=store(&request).unwrap();
        assert!(next.ends_with(record.as_bytes()));
        assert_eq!(store("read").unwrap(),next);
        assert_eq!(store(&request).unwrap_err().kind(),io::ErrorKind::AlreadyExists);
        let file=PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join("GUUU/profiles.v1");
        let stored=fs::read(&file).unwrap();
        assert!(!stored.windows(record.len()).any(|s| s==record.as_bytes()));
        assert_eq!(protect(&stored,false).unwrap(),next);
        let lock=fs::File::open(file.with_file_name("profiles.lock")).unwrap();
        lock.try_lock().unwrap();
        assert_eq!(store("read").unwrap_err().kind(),io::ErrorKind::WouldBlock);
        drop(lock);
        assert_eq!(store("read").unwrap(),next);
    }
'@
$path = Resolve-Path 'windows/src/profiles.rs'
$original = [IO.File]::ReadAllText($path)
$index = $original.IndexOf('    fn random()')
if ($index -lt 0) { throw 'Module absent' }
try {
  [IO.File]::WriteAllText($path, $original.Insert($index, $probe + "`n"))
  cargo test --locked --manifest-path windows/Cargo.toml rc58_dpapi_profile
  if ($LASTEXITCODE) { throw 'DPAPI' }
} finally {
  [IO.File]::WriteAllText($path, $original)
}
