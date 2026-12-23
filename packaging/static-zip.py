"""Reproducible, root-level GUUU web client from committed runtime assets."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import runpy
import subprocess
import time
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
# Include the dynamically registered worker and manifest. Traverse literal
# relative imports, including lazy chunks and both icon paths in the manifest.
START = {"LICENSE.hash-wasm", "index.html", "manifest.webmanifest", "media-sw.js"}
REFERENCE = re.compile(rb"""["']\./([A-Za-z0-9_-]+\.(?:js|css|png))["']""")


def assets():
    tracked = subprocess.check_output(
        ["git", "ls-tree", "-z", "HEAD:portable"], cwd=ROOT
    ).split(b"\0")
    names = {line.split(b"\t", 1)[1] for line in tracked if line.startswith(b"100644 blob ")}
    runtime = {"LICENSE.hash-wasm"} | {name.decode() for name in names if name.endswith(
        (b".js", b".css", b".html", b".png", b".webmanifest"))}
    result = {}
    pending = START.copy()
    while pending:
        name = pending.pop()
        if name in result:
            continue
        path = ROOT / "portable" / name
        if name.encode() not in names or path.is_symlink() or not path.is_file():
            raise ValueError(f"Ressource absente ou non suivie : {name}")
        content = path.read_bytes()
        if not content:
            raise ValueError(f"Ressource vide : {name}")
        result[name] = content
        if not name.endswith(".png"):
            pending.update(match.decode() for match in REFERENCE.findall(content))
    if result.keys() != runtime:
        raise ValueError("Inventaire Web incomplet ou inattendu")
    versions = re.findall(rb'<meta name="guuu-version" content="([^"]+)">', result["index.html"])
    if versions != [b"0.1.0-rc58"]:
        raise ValueError("Version du client Web incompatible avec la RC58")
    manifest = json.loads(result["manifest.webmanifest"])
    if any(manifest[key] != "./" for key in ("id", "scope", "start_url")):
        raise ValueError("Portée PWA incompatible avec une installation à la racine")
    if not {"app.js", "accounts.js", "style.css", "viewer.css", "guuu-192.png", "guuu-512.png"} <= result.keys():
        raise ValueError("Interface ou icônes manquantes")
    # Compare exact bytes, independent of filters or assume-unchanged flags.
    names = sorted(result)
    blobs = subprocess.check_output(
        ["git", "cat-file", "--batch"], cwd=ROOT,
        input="".join(f"HEAD:portable/{name}\n" for name in names).encode()
    )
    stream = io.BytesIO(blobs)
    for name in names:
        size = int(stream.readline().split()[-1])
        if stream.read(size) != result[name] or stream.read(1) != b"\n":
            raise ValueError(f"Ressource modifiée depuis HEAD : {name}")
    return versioned(result) | runpy.run_path(str(ROOT / "packaging/legal_files.py"))["files"]()


def versioned(files):
    # One namespace for the whole graph, including lazy imports and cycles.
    # Keep worker registration, manifest and document URLs stable for updates.
    digest = hashlib.sha256(b"GUUU-static-v1\0")
    for name in sorted(files):
        digest.update(name.encode() + b"\0" + hashlib.sha256(files[name]).digest())
    prefix = "g" + digest.hexdigest()[:20] + "-"
    mapped = {name: prefix + name if name.endswith((".js", ".css")) and name != "media-sw.js"
              else name for name in files}

    def rewrite(match):
        name = match[1].decode()
        if name not in mapped:
            raise ValueError(f"Référence locale absente : {name}")
        return match[0][:3] + mapped[name].encode() + match[0][-1:]

    return {mapped[name]: REFERENCE.sub(rewrite, data) if name.endswith((".html", ".js", ".css")) else data
            for name, data in files.items()}


def build(files):
    # Static hosts often use the extracted mtime as their only HTTP validator.
    # A universal 1980 timestamp makes two different documents return 304.
    epoch = int(subprocess.check_output(
        ["git", "log", "-1", "--format=%ct", "--", "portable", "packaging/static-zip.py", "packaging/legal_files.py", "LICENSE", "THIRD_PARTY_NOTICES.md", "CONTRIBUTING.md", "legal"],
        cwd=ROOT, text=True))
    timestamp = time.gmtime(epoch)[:6]
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        for name in sorted(files):
            info = ZipInfo(name, timestamp)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true")
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    files = assets()
    archive = build(files)
    if not args.verify:
        with args.archive.open("xb") as target:
            target.write(archive)
    if args.archive.is_symlink() or args.archive.read_bytes() != archive:
        raise ValueError("ZIP différent de la construction attendue")
    with ZipFile(args.archive) as source:
        if source.namelist() != sorted(files) or any(source.read(k) != v for k, v in files.items()):
            raise ValueError("Inventaire ou contenu invalide")
    tree = subprocess.check_output(["git", "rev-parse", "HEAD:portable"], cwd=ROOT, text=True).strip()
    print(f"portable Git {tree}")
    print(f"{hashlib.sha256(archive).hexdigest()}  {args.archive.name}")
    print(f"{len(files)} ressources vérifiées à la racine de {args.archive}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error))
