// Build-time allowlist shared by the Windows and Linux launchers.
pub fn embed() {
    use std::{env, fs, path::PathBuf};
    println!("cargo:rerun-if-changed=../portable");
    let mut routes = String::from("match path {\n");
    let mut files = fs::read_dir("../portable")
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect::<Vec<_>>();
    files.sort();
    for file in files {
        if file.is_symlink() || !file.is_file() {
            continue;
        }
        let name = file.file_name().unwrap().to_str().unwrap();
        let mime = match file.extension().and_then(|s| s.to_str()) {
            Some("js") => "text/javascript",
            Some("css") => "text/css",
            Some("html") if name == "index.html" => "text/html",
            _ => continue,
        };
        assert!(
            name.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        );
        let url = if name == "index.html" { "" } else { name };
        if name == "index.html" {
            let html = fs::read_to_string(&file).unwrap();
            let marker = r#"<meta name="guuu-launcher" content="windows"><script defer src="/lease.js"></script>"#;
            assert_eq!(html.matches("</head>").count(), 1);
            let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("windows-portable.html");
            fs::write(&out, html.replace("</head>", &format!("{marker}</head>"))).unwrap();
            routes.push_str(&format!(
                "\"/portable/\" if !portable_only => (\"text/html; charset=utf-8\",include_bytes!({out:?})),\n"
            ));
        }
        routes.push_str(&format!(
            "\"/portable/{url}\" => (\"{mime}; charset=utf-8\",include_bytes!({:?})),\n",
            file.canonicalize().unwrap()
        ));
    }
    routes.push_str("_=>return Err(404), }");
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("embedded.rs"),
        routes,
    )
    .unwrap();
}
