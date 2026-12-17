#[path = "../windows/embed.rs"]
mod embed;
use std::{env, fs, path::PathBuf};

fn main() {
    embed::embed();
    println!("cargo:rerun-if-changed=../target/transfer/runner.cjs");
    println!("cargo:rerun-if-changed=../ui/dist");
    let root = PathBuf::from("../ui/dist")
        .canonicalize()
        .expect("Construire ui/dist");
    let mut routes = String::from("match path {\n");
    let mut files = vec![root.join("index.html")];
    let assets = root.join("assets");
    assert!(!assets.is_symlink());
    files.extend(fs::read_dir(assets).unwrap().map(|e| e.unwrap().path()));
    files.sort();
    for file in files {
        if !file.is_file() || file.is_symlink() {
            continue;
        }
        let (url, mime) = if file == root.join("index.html") {
            ("/".into(), "text/html; charset=utf-8")
        } else {
            let mime = match file.extension().and_then(|s| s.to_str()) {
                Some("js") => "text/javascript; charset=utf-8",
                Some("css") => "text/css; charset=utf-8",
                Some("woff2") => "font/woff2",
                _ => continue,
            };
            (
                format!("/assets/{}", file.file_name().unwrap().to_str().unwrap()),
                mime,
            )
        };
        routes.push_str(&format!(
            "{url:?} => Some(({mime:?}, include_bytes!({file:?}) as &[u8])),\n"
        ));
    }
    routes.push_str("_ => None }");
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("web_assets.rs"),
        routes,
    )
    .unwrap();
    tauri_build::build()
}
