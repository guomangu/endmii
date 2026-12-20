"""Compare the public static site with the release archive, without cookies."""
import argparse
import concurrent.futures
import hashlib
import pathlib
import urllib.parse
import urllib.request
import zipfile


def compare(pair):
    name, expected = pair
    url = args.root.rstrip('/') + '/' + urllib.parse.quote(name)
    try:
        with urllib.request.urlopen(url, timeout=12) as response:
            if response.geturl() != url:
                return name + ' REDIRECTION'
            actual = response.read(len(expected) + 1)
    except OSError as exc:
        return name + ' ' + type(exc).__name__
    if actual != expected:
        return name + ' DIFFÉRENT'
    return ''


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=pathlib.Path)
    parser.add_argument('root')
    args = parser.parse_args()
    root = urllib.parse.urlsplit(args.root)
    if root.scheme != 'https' and not (root.scheme == 'http' and root.hostname in ('localhost','127.0.0.1')):
        parser.error('Origine HTTPS ou locale requise')
    with zipfile.ZipFile(args.archive) as source:
        files = [(name, source.read(name)) for name in source.namelist()]
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        errors = list(filter(None, pool.map(compare, files)))
    print(hashlib.sha256(args.archive.read_bytes()).hexdigest(), args.archive.name)
    print(len(files), 'ressources,', len(errors), 'écarts ou erreurs')
    for error in errors:
        print(error)
    raise SystemExit(bool(errors))
