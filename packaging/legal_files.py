"""Exact, tracked public licensing payload shared by every distribution."""
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
DOCUMENTS = (
    "LICENSE", "THIRD_PARTY_NOTICES.md", "CONTRIBUTING.md",
    "legal/README.md", "legal/CLA.md", "legal/COMMERCIAL.md",
    "legal/FAQ.md", "legal/ROYALTIES.md", "legal/AUDIT.md",
    "legal/VISUELS.md", "legal/SERVICES.md", "legal/WASI.md",
    "legal/cargo.csv", "legal/npm.csv", "legal/ARGON2-NOTICES.txt",
    "legal/JS-NOTICES.txt", "legal/RUST-NOTICES.txt", "legal/RUST-SOURCES.md",
    "legal/RUST-APACHE.md", "legal/RUST-APACHE.txt", "legal/RUST-MPL.txt",
    "legal/RUST-OBJC.md", "legal/RUST-SELECTORS.md",
)


def files():
    result = {}
    for name in DOCUMENTS:
        path = ROOT / name
        data = subprocess.check_output(["git", "show", "HEAD:" + name], cwd=ROOT)
        if not data or path.is_symlink() or path.read_bytes() != data:
            raise ValueError("Document différent de HEAD : " + name)
        result[name] = data
    return result


if __name__ == "__main__":
    destination = Path(sys.argv[1])
    for name, data in files().items():
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as stream:
            stream.write(data)
