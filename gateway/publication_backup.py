"""Offline maintenance. No SDK, network, credentials, restore or removal operations."""
import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path


def readonly(path):
    return closing(sqlite3.connect(path.resolve(strict=True).as_uri()+'?mode=ro', uri=True))


def snapshot(source, destination):
    with readonly(source) as db:
        db.execute('SELECT 1 FROM publications LIMIT 1')
        fd = os.open(destination, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600)
        os.close(fd)
        with closing(sqlite3.connect(destination)) as copy:
            db.backup(copy)
            if copy.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise ValueError('Sauvegarde invalide')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('registry', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    snapshot(args.registry,args.destination)
