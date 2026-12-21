"""Compare a read-only provider inventory export against a registry backup."""
import argparse
import json
from contextlib import closing
from decimal import Decimal
from pathlib import Path
import sqlite3
import time

from publications import valid, integer, fields, unique


def inventory(backup, lines, rate):
    if not rate.is_finite() or rate < 0:
        raise ValueError('invalid price')
    counts = {name: dict(objects=0, bytes=0) for name in ('active','draft','inactive','unknown')}
    with closing(sqlite3.connect(Path(backup).resolve().as_uri()+'?mode=ro',uri=True)) as db:
        db.execute('BEGIN')
        db.execute('CREATE TEMP TABLE seen(pid,oid,PRIMARY KEY(pid,oid)) WITHOUT ROWID')
        now = int(time.time())
        for line in lines:
            item = json.loads(line,object_pairs_hook=unique)
            fields(item,'key size')
            prefix,version,pid,oid = item['key'].split('/')
            if (prefix,version)!=('permanent','v1'):
                raise ValueError('unexpected prefix')
            db.execute('INSERT INTO seen VALUES (?,?)',(valid(pid),valid(oid)))
            size = integer(item['size'],0,2**63-1)
            expected = db.execute('SELECT size FROM objects WHERE pid=? AND oid=?',(pid,oid)).fetchone()
            if expected and expected[0]!=size:
                raise ValueError('inconsistent size')
            state = db.execute("""
              SELECT max(CASE WHEN p.revoked=0 AND r.version=p.version THEN 3
                   WHEN p.revoked=0 AND a.state='draft' AND a.updated>? THEN 2 ELSE 1 END)
              FROM membership m JOIN publications p ON p.id=m.pid
              JOIN attempts a ON a.id=m.a LEFT JOIN revisions r ON r.a=m.a AND r.pid=m.pid
              WHERE m.pid=? AND m.oid=?""",(now-86400,valid(pid),valid(oid))).fetchone()[0]
            bucket = counts[('unknown','inactive','draft','active')[state or 0]]
            bucket['objects'] += 1
            bucket['bytes'] += size
        missing = db.execute("""
            SELECT 1 FROM publications p JOIN revisions r ON r.pid=p.id AND r.version=p.version
            JOIN membership m ON m.a=r.a LEFT JOIN seen s ON s.pid=m.pid AND s.oid=m.oid
            WHERE p.revoked=0 AND s.oid IS NULL LIMIT 1""").fetchone()
        if missing:
            raise ValueError('incomplete active inventory')
    for bucket in counts.values():
        bucket['cost'] = str(rate*bucket['bytes']/Decimal(10**9))
    return counts


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('backup')
    parser.add_argument('export',type=argparse.FileType())
    parser.add_argument('price_per_gb',type=Decimal)
    args = parser.parse_args()
    print(json.dumps(inventory(args.backup,args.export,args.price_per_gb)))
