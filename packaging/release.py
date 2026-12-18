"""Read-only final inventory gate for our own RC20 build outputs."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WEB = 'guuu-web.zip'
WINDOWS = 'guuu-windows-x86_64.zip'
ANDROID = 'guuu-android.apk'
LINUX_WEB = ('guuu-0.1.0-15.fc44.x86_64.rpm', 'guuu_0.1.0-15_amd64.deb',
             'guuu-0.1.0-linux-x86_64.tar.gz', WEB)
PACKAGES = (*LINUX_WEB, WINDOWS, ANDROID)
SUMS = 'SHA256SUMS'


def inventory(folder):
    if {p.name for p in folder.iterdir()} != {*PACKAGES, SUMS}:
        raise ValueError('Inventaire RC20 incomplet ou inattendu')
    for name in (*PACKAGES, SUMS):
        info = (folder / name).lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not info.st_size:
            raise ValueError('Fichier indirect ou vide : ' + name)
    with (folder / SUMS).open('rb') as stream:
        raw = stream.read(4097)
    if len(raw) > 4096 or not raw.endswith(b'\n'):
        raise ValueError('SHA256SUMS incorrect')
    sums = {}
    for line in raw[:-1].split(b'\n'):
        match = re.fullmatch(rb'([0-9a-f]{64})  ([a-zA-Z0-9._-]+)', line)
        if not match:
            raise ValueError('Ligne SHA256SUMS invalide')
        name = match[2].decode('ascii')
        if name not in PACKAGES or name in sums:
            raise ValueError('Nom inattendu ou doublon dans SHA256SUMS')
        sums[name] = match[1].decode('ascii')
    if set(sums) != set(PACKAGES):
        raise ValueError('Empreinte manquante')
    return sums


def check_digest(path, expected):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError('Empreinte incorrecte : ' + path.name)


def external_lot(folder):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError('Répertoire de distribution direct requis')
    folder = folder.resolve(strict=True)
    if ROOT in folder.parents or folder == ROOT or any((p / '.git').exists() for p in (folder, *folder.parents)):
        raise ValueError('Choisir un répertoire hors dépôt')
    return folder


def verify(folder, binaries):
    folder = external_lot(folder)
    binaries = binaries.resolve(strict=True)
    if not binaries.is_dir() or binaries == folder or folder in binaries.parents:
        raise ValueError('Répertoire indépendant des exécutables Windows requis')
    sums = inventory(folder)
    env = {k:v for k,v in os.environ.items() if not k.startswith('GUUU_')}
    env.update(GUUU_VERIFY_RELEASE='1', GUUU_ISOLATED_TEST='0', PYTHONDONTWRITEBYTECODE='1')
    with tempfile.TemporaryDirectory(prefix='guuu-rc20-') as tmp:
        stage = Path(tmp)
        linux = stage / 'linux-web'
        linux.mkdir()
        for name in PACKAGES:
            copy = (linux if name in LINUX_WEB else stage) / name
            shutil.copyfile(folder / name, copy)
            check_digest(copy, sums[name])
        (linux / SUMS).write_bytes(''.join(f'{sums[n]}  {n}\n' for n in LINUX_WEB).encode('ascii'))
        for command in (
            [sys.executable, '-B', 'packaging/preflight.py', linux / WEB, stage / WINDOWS, stage / ANDROID],
            ['bash', 'android/verify.sh', stage / ANDROID],
            [sys.executable, '-B', 'windows/verify.py', stage / WINDOWS, '--binaries', binaries],
            ['bash', 'packaging/verify.sh', linux],
        ):
            subprocess.run(command, cwd=ROOT, env=env, check=True)
    if inventory(folder) != sums:
        raise ValueError('Manifeste modifié pendant la vérification')
    for name in PACKAGES:
        check_digest(folder / name, sums[name])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lot', type=Path)
    parser.add_argument('--windows-binaries', type=Path, required=True)
    args = parser.parse_args()
    try:
        verify(args.lot, args.windows_binaries)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f'Lot RC20 refusé : {error}') from None
    print('RC20 : six distributions et leurs empreintes vérifiées.')
