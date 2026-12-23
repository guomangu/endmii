"""Créer l’archive Windows depuis deux binaires locaux sans modifier les sources."""
import hashlib
from pathlib import Path
import re
import runpy
import struct
import subprocess
import sys
import zipfile


ROOT = Path(__file__).resolve().parent
VERSION = "0.1.0-rc57"
LEGAL = runpy.run_path(str(ROOT.parent / "packaging/legal_files.py"))["files"]()
BINARIES = ("guuu-windows.exe", "guuu.exe")
NAMES = (*BINARIES, "LICENCES.txt", "VERSION.txt", "protocol.ps1", "LISEZ-MOI.txt", *LEGAL, "SHA256SUMS")
STAMP = (1980, 1, 1, 0, 0, 0)


def source_bytes(path):
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise SystemExit(f"Source absente ou indirecte : {path.name}")
    return path.read_bytes()


def verify_client(binary):
    portable = ROOT.parent / "portable"
    html = source_bytes(portable / "index.html")
    if html.count(b"</head>") != 1 or source_bytes(ROOT.parent / "desktop/icon.png") not in binary:
        raise SystemExit("Accueil ou icône Windows non conforme")
    marker = b'<meta name="guuu-launcher" content="windows"><script defer src="/lease.js"></script>'
    if f'<meta name="guuu-version" content="{VERSION}"'.encode() not in html:
        raise SystemExit("Version du client portable incorrecte")
    if html.replace(b"</head>", marker + b"</head>") not in binary:
        raise SystemExit("Interface Windows intégrée absente ou périmée")
    for folder in (portable, ROOT / "ui"):
        for path in folder.iterdir():
            if path.suffix in {".js", ".css"} or path.name == "index.html" and folder != portable:
                if source_bytes(path) not in binary:
                    raise SystemExit(f"Ressource intégrée absente ou périmée : {path}")


def executable(path):
    if path.is_symlink() or not path.is_file():
        raise SystemExit(f"Exécutable absent ou indirect : {path.name}")
    return check_pe(path.read_bytes())


def check_pe(data):
    if data[:2] != b"MZ" or len(data) < 64:
        raise SystemExit("Exécutable Windows invalide")
    offset, = struct.unpack_from("<I", data, 60)
    if offset < 64 or offset + 264 > len(data) or data[offset:offset+6] != b"PE\0\0\x64\x86" or data[offset+24:offset+26] != b"\x0b\x02":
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
    files = contents({name: executable(source / name) for name in BINARIES})
    with zipfile.ZipFile(output, "x") as archive:
        for name, data in files.items():
            entry = zipfile.ZipInfo(name, STAMP)
            entry.create_system = 0
            entry.external_attr = 0x20
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    verify(output, source)


def contents(files):
    verify_client(files["guuu-windows.exe"])
    notice = source_bytes(ROOT / "LICENSE.windows-mit")
    if hashlib.sha256(notice).hexdigest() != "c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383":
        raise SystemExit("Notice MIT différente des dépendances verrouillées")
    files["LICENCES.txt"] = (b"windows-sys 0.61.2, windows-link 0.2.1\n" + notice +
                             b"\nhash-wasm\n" + source_bytes(ROOT.parent / "portable/LICENSE.hash-wasm"))
    files["VERSION.txt"] = (VERSION + "\n").encode()
    files["protocol.ps1"] = source_bytes(ROOT / "protocol.ps1")
    usage = source_bytes(ROOT / "README.md").decode("utf-8").split("## Compilation")[0]
    usage = re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", usage)
    files["LISEZ-MOI.txt"] = (usage + "Archive de test non signée.\n").encode()
    files.update(LEGAL)
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
    ).encode()
    return files


def verify(path, binaries=None):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 256 * 1024**2:
        raise SystemExit("Archive absente, indirecte ou trop volumineuse")
    with zipfile.ZipFile(path) as archive:
        if tuple(archive.namelist()) != NAMES or archive.comment:
            raise SystemExit("Inventaire Windows non conforme")
        raw = {}
        offset = 0
        for item in archive.infolist():
            name = item.filename
            limit = (96 if name in BINARIES else 1) * 1024**2
            if name in LEGAL:
                limit = len(LEGAL[name])
            if (item.orig_filename != name or item.date_time != STAMP or item.create_system != 0
                    or item.external_attr != 0x20 or item.compress_type != zipfile.ZIP_DEFLATED
                    or item.extra or item.comment or item.flag_bits or not 0 < item.file_size <= limit
                    or item.header_offset != offset):
                raise SystemExit(f"Entrée ZIP non conforme : {name}")
            # Check the local header too. Never extract paths or invoke the PE files.
            archive.fp.seek(offset)
            header = item.FileHeader()
            if archive.fp.read(len(header)) != header:
                raise SystemExit(f"En-tête ZIP non conforme : {name}")
            offset += len(header) + item.compress_size
            raw[name] = archive.read(item)
        if offset != archive.start_dir or path.stat().st_size != offset + sum(46 + len(n) for n in NAMES) + 22:
            raise SystemExit("Données supplémentaires dans le ZIP")
    for name in BINARIES:
        check_pe(raw[name])
        if binaries is not None and executable(binaries / name) != raw[name]:
            raise SystemExit(f"Binaire différent de la compilation indiquée : {name}")
    expected = contents({name: raw[name] for name in BINARIES})
    for name in NAMES:
        if raw[name] != expected[name]:
            raise SystemExit(f"Contenu Windows non conforme : {name}")
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name, sep="  ")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage : python3 windows/package.py DOSSIER_EXE ARCHIVE_NEUVE.zip")
    package(Path(sys.argv[1]), Path(sys.argv[2]))
