"""Offline screening of local GUUU packages and explicitly named synthetic logs."""
import argparse
import hashlib
from html.parser import HTMLParser
from pathlib import Path
import re
import stat
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 128 * 1024**2
MARK = 'GUUU_PRIVATE_CANARY_'
REMOTE = re.compile(rb"""(?:\b(?:import|from|importScripts|Worker|SharedWorker|register)\s*\(?\s*|\.src\s*=\s*)["'` ](?:https?:|//|data:)""", re.I)
# DEX string tables juxtapose unrelated literals. Match a single printable
# ASCII run and a literal capability, not a Java pattern such as s3[.](...).
URL_BYTE = rb"[!#-&(-;=?-~]"
PRIVATE = re.compile(rb"[?&]X-Amz-Signature=[a-f0-9]{64}|https?://" + URL_BYTE +
                     rb"+#(?:access|link|pair)=[a-z0-9._%~-]{32,}", re.I)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def screen(data):
    require(all(MARK.encode(enc) not in data for enc in ('ascii', 'utf-16le', 'utf-16be')), 'canari')
    require(not PRIVATE.search(data), 'adresse privée')


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []
        self.policy = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'script':
            name = values.get('src') or ''
            require(re.fullmatch(r'\./[a-zA-Z0-9_-]+\.js', name), 'script externe ou incorporé')
            self.sources.append(name[2:])
        if tag == 'base':
            raise ValueError('base externe possible')
        if tag == 'meta' and (values.get('http-equiv') or '').lower() == 'content-security-policy':
            self.policy.append(values.get('content') or '')


# Only this reviewed standalone module may ask for the rear camera on click.
# Review any change to permissions, output or track lifetime before updating.
TV_CAMERA_SHA256 = 'd0b602399681075222f6b74b29abf10a05abe23c423fdfe083f834ac76d0e098'


def audit(archive, apk=False):
    entries = archive.infolist()
    require(0 < len(entries) <= 4096 and sum(e.file_size for e in entries) <= LIMIT, 'volume')
    names = {e.filename for e in entries}
    require(len(names) == len(entries), 'doublon')
    screen(archive.comment)
    windows = not apk and 'guuu-windows.exe' in names
    base = 'assets/' if apk else ''
    for e in entries:
        name = e.filename
        screen(name.encode() + e.comment + e.extra)
        require(not stat.S_ISLNK(e.external_attr >> 16) and not re.search(
            r'(^/|\\|:|(?:^|/)\.{1,2}(?:/|$)|(?:^|/)(?:\.env|\.git|cache|logs?|profiles?)(?:/|$)|\.(?:log|db|sqlite|pem|key|guuu|guuuaccount|guuuinvite|dmp|har)$)',
            name, re.I), 'entrée interdite')
        data = archive.read(e)
        screen(data)
        if name == 'AndroidManifest.xml':
            for enc in ('ascii', 'utf-16le'):
                require('android.permission.RECORD_AUDIO'.encode(enc) not in data, 'microphone')
        if name.lower().endswith(('.js', '.mjs')):
            require(not REMOTE.search(data), 'script externe')
            if b'getUserMedia' in data:
                require(re.fullmatch(r'(?:g[a-f0-9]{20}-)?cast-camera[.]js', name.removeprefix(base))
                        and hashlib.sha256(data).hexdigest() == TV_CAMERA_SHA256, 'capture non approuvée')
            require(not re.search(rb'\b(?:getDisplayMedia|importScripts)\b|\bcaches\s*[.\[]', data), 'capture ou cache')
        if name.lower().endswith(('.htm', '.html')):
            require(name == base+'index.html' and not windows, 'page inattendue')
    notice = (ROOT / 'portable/LICENSE.hash-wasm').read_bytes()
    if windows:
        require('guuu.exe' in names and 'LICENCES.txt' in names, 'paquet Windows')
        licenses = archive.read('LICENCES.txt')
        require(notice in licenses and (ROOT / 'windows/LICENSE.windows-mit').read_bytes() in licenses
                and b'windows-sys 0.61.2, windows-link 0.2.1' in licenses, 'notices Windows')
        return
    if apk:
        require({'AndroidManifest.xml', 'classes.dex'} <= names, 'APK incomplet')
    require({base+n for n in ('index.html', 'media-sw.js', 'LICENSE.hash-wasm')} <= names, 'ressource absente')
    require(archive.read(base+'LICENSE.hash-wasm') == notice, 'notice')
    page = Page()
    page.feed(archive.read(base+'index.html').decode())
    page.close()
    require(page.sources and all(base+n in names for n in page.sources), 'script absent')
    require(len(page.policy) == 1 and page.policy[0].startswith("script-src 'self' 'wasm-unsafe-eval';")
            and 'script-src-elem' not in page.policy[0].lower(), 'politique de scripts')
    worker = archive.read(base+'media-sw.js')
    headers = re.findall(rb"""['"]Cache-Control['"]\s*:\s*['"]([^'"]+)['"]""", worker, re.I)
    require(len(headers) >= 2 and set(headers) == {b'no-store'}, 'cache média')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packages', nargs='*', type=Path)
    parser.add_argument('--trace', action='append', type=Path, default=[])
    args = parser.parse_args()
    require(args.packages or args.trace, 'aucune entrée')
    for path in args.packages + args.trace:
        require(not path.is_symlink() and path.is_file() and path.stat().st_size <= LIMIT, 'fichier invalide')
        screen(path.name.encode())
    for path in args.packages:
        require(path.suffix.lower() in ('.zip', '.apk'), 'format')
        with ZipFile(path) as archive:
            audit(archive, path.suffix.lower() == '.apk')
    for path in args.trace:
        screen(path.read_bytes())
    print(f'Prévol terminé (paquets contrôlés = {len(args.packages)}, traces = {len(args.trace)})')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        # Never echo a possibly private filename, exception message or matching bytes.
        raise SystemExit('Prévol refusé. Isoler les entrées et contrôler le lot synthétique.') from None
