"""Build separate static origins from a verified Web release and Cast registration."""
import argparse
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def origin(text):
    if not re.fullmatch(r'https://[a-z0-9.-]+(?::[0-9]+)?', text):
        raise argparse.ArgumentTypeError('Origine HTTPS exacte sans chemin requise')
    return text


def version_scripts(folder, role):
    """Keep the registered URL stable while changing the entire module graph."""
    page = folder/f'{role}.html'
    html = page.read_text()
    source = f'src="{role}.js"'
    if html.count(source) != 1 or not (folder/f'{role}.js').is_file():
        raise ValueError('Point d’entrée Cast introuvable')
    scripts = sorted(p for p in folder.iterdir() if p.suffix in ('.js', '.mjs'))
    digest = hashlib.sha256()
    for path in scripts:
        digest.update(path.name.encode() + b'\0' + hashlib.sha256(path.read_bytes()).digest())
    assets = folder/('g' + digest.hexdigest()[:20])
    assets.mkdir()
    for path in scripts:
        path.rename(assets/path.name)
    page.write_text(html.replace(source, f'src="{assets.name}/{role}.js"'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--vault', type=origin, required=True)
    parser.add_argument('--sender', type=origin, required=True)
    parser.add_argument('--app-id', required=True)
    args = parser.parse_args()
    if args.vault == args.sender or not re.fullmatch('[a-fA-F0-9]{8}', args.app_id):
        parser.error('Deux origines distinctes et un ID Cast de huit chiffres hexadécimaux sont requis')
    subprocess.run([sys.executable, ROOT/'packaging/static-zip.py', '--verify', args.archive], check=True)
    args.output.mkdir()
    with zipfile.ZipFile(args.archive) as source:
        source.extractall(args.output/'vault')
    index = args.output/'vault/index.html'
    tag = f'<meta name="guuu-cast-origin" content="{args.sender}">'
    index.write_text(index.read_text().replace('</head>',tag+'\n</head>',1))
    for role in ['sender','receiver']:
        out = args.output/role
        out.mkdir()
        for ext in ['js','html']:
            shutil.copyfile(HERE/f'{role}.{ext}', out/f'{role}.{ext}')
    script = args.output/'sender/sender.js'
    script.write_text(script.read_text().replace('https://vault.invalid',args.vault)
                      .replace('REPLACE_ME',args.app_id.upper()))
    out = args.output/'receiver'
    bunny = ROOT/'ui/node_modules/mediabunny'
    shutil.copyfile(bunny/'dist/bundles/mediabunny.min.mjs',out/'mediabunny.min.mjs')
    shutil.copyfile(bunny/'LICENSE',out/'LICENSE.mediabunny')
    shutil.copyfile(ROOT/'portable/remux.js',out/'remux.js')
    for asset in ('cast-channel.js','qr.js','avi.js','play-queue.js','decoders.js'):
        shutil.copyfile(ROOT/'portable'/asset,out/asset)


    for role in ('sender', 'receiver'):
        version_scripts(args.output/role, role)


if __name__ == '__main__':
    main()
