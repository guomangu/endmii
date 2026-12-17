use std::ffi::OsString;

pub fn drive(args: &[OsString]) -> bool {
    match args {
        [first] => first == "--drive" || first == "guuu://open",
        [first, uri] => first == "--drive" && uri == "guuu://open",
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_drive_commands_only() {
        let accepts = |args: &[&str]| drive(&args.iter().map(OsString::from).collect::<Vec<_>>());
        assert!(accepts(&["--drive"]));
        assert!(accepts(&["guuu://open"]));
        assert!(accepts(&["--drive", "guuu://open"]));
        for other in [
            "",
            "guuu://open/",
            "guuu://open#x",
            "guuu://open?q",
            "GUUU://open",
            "https://guuu.fr/s/",
            "backup",
            "restore",
        ] {
            assert!(!accepts(&[other]));
            assert!(!accepts(&["--drive", other]));
            assert!(!accepts(&["guuu://open", other]));
        }
        assert!(!accepts(&[]));
        assert!(!accepts(&["--drive", "guuu://open", "extra"]));
    }
}
