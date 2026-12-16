use std::process::Command;

#[test]
fn rejects_missing_configuration_and_invalid_sizes_offline() {
    for argument in ["s3-test", "0", "-1", "18446744073709551616"] {
        let output = Command::new(env!("CARGO_BIN_EXE_guuu"))
            .env_clear()
            .arg(argument)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{argument}");
        assert!(output.stdout.is_empty());
        assert!(!output.stderr.is_empty());
    }
}
