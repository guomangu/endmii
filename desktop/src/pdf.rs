//! Aperçu raster uniquement. Aucun chemin de document ni script côté WebView.
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{MemfdFlags, memfd_create};
use std::{
    fs::File,
    io::{Read, Seek, Write},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use zeroize::Zeroizing;

const PDF_MAX: usize = 16 * 1024 * 1024;
const PNG_MAX: u64 = 12 * 1024 * 1024;
const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

fn memory_file() -> Result<File> {
    Ok(File::from(memfd_create("guuu", MemfdFlags::CLOEXEC)?))
}

// Les descripteurs anonymes permettent à Poppler de chercher dans le PDF et
// d'écrire sans interblocage de pipes. RLIMIT_FSIZE borne la sortie à la source.
fn run(input: &mut File, tool: &str, args: &[&str], limit: u64) -> Result<Vec<u8>> {
    input.rewind()?;
    let mut output = memory_file()?;
    let mut child = Command::new("/usr/bin/prlimit")
        .env_clear()
        .args(["--core=0", "--cpu=6", "--as=536870912"])
        .arg(format!("--fsize={limit}"))
        .args(["--", tool])
        .args(args)
        .arg("/proc/self/fd/0")
        .stdin(input.try_clone()?)
        .stdout(output.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ensure!(status.success(), "PDF refusé");
                break;
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                bail!("Rendu PDF interrompu");
            }
        }
    }
    let size = output.metadata()?.len();
    ensure!(size > 0 && size < limit, "Sortie PDF invalide");
    output.rewind()?;
    let mut bytes = vec![0; size as usize];
    output.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn page_count(info: &str) -> Result<u32> {
    let field = |key: &str| -> Result<&str> {
        let mut values = info
            .lines()
            .filter_map(|line| line.strip_prefix(key))
            .map(str::trim);
        let value = values.next().context("Propriété PDF manquante")?;
        ensure!(values.next().is_none(), "Propriété PDF ambiguë");
        Ok(value)
    };
    ensure!(
        field("Encrypted:")? == "no" && field("JavaScript:")? == "no",
        "PDF protégé ou actif"
    );
    Ok(field("Pages:")?.parse()?)
}

pub fn render(bytes: Vec<u8>, page: u32) -> Result<Vec<u8>> {
    let bytes = Zeroizing::new(bytes);
    ensure!(
        bytes.len() <= PDF_MAX && bytes.starts_with(b"%PDF-") && page > 0,
        "PDF invalide"
    );
    let mut input = memory_file()?;
    input.write_all(&bytes)?;
    drop(bytes);
    let info = Zeroizing::new(run(&mut input, "/usr/bin/pdfinfo", &[], 64 * 1024)?);
    let pages = page_count(std::str::from_utf8(&info)?)?;
    ensure!(page <= pages, "Page indisponible");
    let number = page.to_string();
    let png = run(
        &mut input,
        "/usr/bin/pdftoppm",
        &[
            "-png",
            "-singlefile",
            "-scale-to",
            "1600",
            "-f",
            &number,
            "-l",
            &number,
        ],
        PNG_MAX,
    )?;
    ensure!(
        png.starts_with(SIGNATURE) && png.ends_with(b"IEND\xae\x42\x60\x82"),
        "Image invalide"
    );
    let mut response = Vec::with_capacity(4 + png.len());
    response.extend_from_slice(&pages.to_le_bytes());
    response.extend_from_slice(&png);
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Vec<u8> {
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for object in [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] /Resources << >> >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << >> >>",
        ] {
            offsets.push(pdf.len());
            pdf.push_str(&format!("{} 0 obj\n{object}\nendobj\n", offsets.len()));
        }
        let start = pdf.len();
        pdf.push_str("xref\n0 5\n0000000000 65535 f \n");
        for offset in offsets {
            pdf.push_str(&format!("{offset:010} 00000 n \n"));
        }
        pdf.push_str(&format!(
            "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n"
        ));
        pdf.into_bytes()
    }

    #[test]
    fn raster_pages() -> Result<()> {
        let first = render(sample(), 1)?;
        let second = render(sample(), 2)?;
        for response in [&first, &second] {
            assert_eq!(response[..4], 2u32.to_le_bytes());
            assert!(response[4..].starts_with(SIGNATURE));
        }
        assert!(first != second);
        assert!(render(sample(), 3).is_err());
        Ok(())
    }

    #[test]
    fn invalid_or_active_pdf() {
        assert!(render(sample(), 0).is_err());
        assert!(render(b"not pdf".to_vec(), 1).is_err());
        let mut large = sample();
        large.resize(PDF_MAX + 1, 0);
        assert!(render(large, 1).is_err());
        for info in [
            "Encrypted: yes\nJavaScript: no\nPages: 2",
            "Encrypted: no\nJavaScript: yes\nPages: 1",
            "Encrypted: no\nEncrypted: yes\nJavaScript: no\nPages: 1",
        ] {
            assert!(page_count(info).is_err());
        }
    }
}
