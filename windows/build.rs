#[path = "../windows/embed.rs"]
mod embed;
use std::{env, fs, path::PathBuf, process::Command};
fn main() {
    embed::embed();
    println!("cargo:rerun-if-changed=../desktop/icon.png");
    println!("cargo:rerun-if-env-changed=WINDRES");
    if env::var("TARGET").unwrap() != "x86_64-pc-windows-gnu" {
        return;
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    // Une entrée ICO 256 x 256 contenant le PNG d’origine.
    let png = include_bytes!("../desktop/icon.png");
    let mut icon = vec![0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0];
    icon.extend_from_slice(&(png.len() as u32).to_le_bytes());
    icon.extend_from_slice(&22u32.to_le_bytes());
    icon.extend_from_slice(png);
    fs::write(out.join("guuu.ico"), icon).unwrap();
    fs::write(out.join("guuu.rc"), "1 ICON \"guuu.ico\"\n").unwrap();
    let windres = env::var_os("WINDRES").unwrap_or_else(|| {
        if cfg!(windows) {
            "windres"
        } else {
            "x86_64-w64-mingw32-windres"
        }
        .into()
    });
    let status = Command::new(windres)
        .current_dir(&out)
        .args(["-i", "guuu.rc", "-O", "coff", "-o", "guuu.o"])
        .status()
        .expect("Installer windres (MinGW-w64)");
    assert!(status.success(), "Ressource Windows invalide");
    println!("cargo:rustc-link-arg={}", out.join("guuu.o").display());
}
