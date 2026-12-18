"""Créer l’archive Windows depuis deux binaires locaux sans modifier les sources."""
import hashlib
from pathlib import Path
import re
import struct
import subprocess
import sys
import zipfile


ROOT = Path(__file__).resolve().parent
VERSION = "0.1.0-rc18"


def verify_client(binary):
    portable = ROOT.parent / "portable"
    html = (portable / "index.html").read_bytes()
    marker = b'<meta name="guuu-launcher" content="windows"><script defer src="/lease.js"></script>'
    if f'<meta name="guuu-version" content="{VERSION}"'.encode() not in html:
        raise SystemExit("Version du client portable incorrecte")
    if html.replace(b"</head>", marker + b"</head>") not in binary:
        raise SystemExit("Interface Windows intégrée absente ou périmée")
    for folder in (portable, ROOT / "ui"):
        for path in folder.iterdir():
            if path.suffix in {".js", ".css"} or path.name == "index.html" and folder != portable:
                if path.is_symlink() or path.read_bytes() not in binary:
                    raise SystemExit(f"Ressource intégrée absente ou périmée : {path}")


def executable(path):
    if path.is_symlink() or not path.is_file():
        raise SystemExit(f"Exécutable absent ou indirect : {path.name}")
    data = path.read_bytes()
    if data[:2] != b"MZ" or len(data) < 64:
        raise SystemExit("Exécutable Windows invalide")
    offset, = struct.unpack_from("<I", data, 60)
    if data[offset:offset+6] != b"PE\0\0\x64\x86" or data[offset+24:offset+26] != b"\x0b\x02":
        raise SystemExit("Exécutable PE32+ x86-64 requis")
    return data


def package(source, output):
    if output.suffix.lower() != ".zip" or output.exists() or output.is_symlink():
        raise SystemExit("Choisir un nouveau fichier .zip")
    if not output.parent.is_dir() or subprocess.run(
        ["git", "-C", str(output.parent), "rev-parse", "--git-dir"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    ).returncode == 0:
        raise SystemExit("Choisir un répertoire existant hors Git")
    files = {name: executable(source / name) for name in ("guuu-windows.exe", "guuu.exe")}
    verify_client(files["guuu-windows.exe"])
    notice = (ROOT / "LICENSE.windows-mit").read_bytes()
    if hashlib.sha256(notice).hexdigest() != "c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383":
        raise SystemExit("Notice MIT différente des dépendances verrouillées")
    files["LICENCES.txt"] = (b"windows-sys 0.61.2, windows-link 0.2.1\n" + notice +
                             b"\nhash-wasm\n" + (ROOT.parent / "portable/LICENSE.hash-wasm").read_bytes())
    files["VERSION.txt"] = (VERSION + "\n").encode()
    files["protocol.ps1"] = Path(__file__).with_name("protocol.ps1").read_bytes()
    usage = Path(__file__).with_name("README.md").read_text(encoding="utf-8").split("## Compilation")[0]
    usage = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", usage)
    files["LISEZ-MOI.txt"] = (usage + "Archive de test non signée. Licence de distribution non précisée.\n").encode()
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
    ).encode()
    with zipfile.ZipFile(output, "x") as archive:
        for name, data in files.items():
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 0
            entry.external_attr = 0x20
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    with zipfile.ZipFile(output) as archive:
        if archive.namelist() != list(files) or any(
            archive.read(name) != data for name, data in files.items()
        ):
            raise SystemExit("Archive non conforme")
    print(hashlib.sha256(output.read_bytes()).hexdigest(), output.name, sep="  ")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage : python3 windows/package.py DOSSIER_EXE ARCHIVE_NEUVE.zip")
    package(Path(sys.argv[1]), Path(sys.argv[2]))
