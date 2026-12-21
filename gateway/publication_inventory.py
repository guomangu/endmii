"""Compare a read-only provider inventory export against a registry backup."""
import argparse
import json
from contextlib import closing
from decimal import Decimal
from pathlib import Path
import sqlite3
import time

from publications import valid, integer, fields


def inventory(backup, lines, rate):
    counts = {name: dict(objects=0, bytes=0) for name in ('active','draft','inactive','unknown')}
    with closing(sqlite3.connect(Path(backup).resolve().as_uri()+'?mode=ro',uri=True)) as db:
        now = int(time.time())
        for line in lines:
            item = json.loads(line)
            fields(item,'key size')
            prefix,version,pid,oid = item['key'].split('/')
            if (prefix,version)!=('permanent','v1'):
                raise ValueError('unexpected prefix')
            state = db.execute("""
              SELECT max(CASE WHEN p.revoked=0 AND r.version=p.version THEN 3
                   WHEN p.revoked=0 AND a.state='draft' AND a.updated>? THEN 2 ELSE 1 END)
              FROM membership m JOIN publications p ON p.id=m.pid
              JOIN attempts a ON a.id=m.a LEFT JOIN revisions r ON r.a=m.a AND r.pid=m.pid
              WHERE m.pid=? AND m.oid=?""",(now-86400,valid(pid),valid(oid))).fetchone()[0]
            bucket = counts[('unknown','inactive','draft','active')[state or 0]]
            bucket['objects'] += 1
            bucket['bytes'] += integer(item['size'],0,2**63-1)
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
