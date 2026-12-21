"""Isolated publication rehearsal. All generated data lives inside a new directory."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'gateway'))
sys.dont_write_bytecode = True
from publications import Registry, hash_token, serve, digest


def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--sdk',action='store_true')
    parser.add_argument('--volume',action='store_true')
    parser.add_argument('--bench',action='store_true')
    args=parser.parse_args()
    (ROOT/'target').mkdir(exist_ok=True)
    with TemporaryDirectory(dir=ROOT/'target') as folder:
        path = Path(folder)
        owner = secrets.token_urlsafe(32)
        start = int(time.time())
        env = {k: os.environ[k] for k in ('PATH','HOME','PLAYWRIGHT_BROWSERS_PATH') if k in os.environ}
        env.update(TMPDIR=folder, AWS_EC2_METADATA_DISABLED='true')
        def run(*cmd, **extra):
            subprocess.run(cmd, cwd=ROOT, check=True, env=env|extra, timeout=240)

        def read(key, size):
            assert key.startswith('permanent/v1/')
            with (path/key).open('rb') as f:
                return f.read(size+1)

        run('bash','packaging/web.sh',folder)
        run('python3','-B','-m','zipfile','-e',str(path/'guuu-web.zip'),str(path/'web'))
        for phase, days in [('owner',0), ('guest',8), ('guest',30), ('guest',365),
                            ('revoke',365), ('denied',366)]:
            registry = Registry(path/'registry', read, {hash_token('owner','',owner)},
                                destination_hash=digest(b'https://s3.eu-west-1.amazonaws.com/private'), clock=lambda: start+days*86400)
            with serve(registry, {'https://app.invalid'}, 0) as server:
                worker = Thread(target=server.serve_forever, daemon=True)
                worker.start()
                try:
                    if phase=='owner':
                        run('node','scripts/pub-ui.mjs',str(server.server_port),TEST_OWNER=owner)
                    run('node','scripts/pub-http.mjs', phase, str(server.server_port),
                        **({'TEST_OWNER':owner} if phase=='owner' else {}))
                finally:
                    server.shutdown()
                    worker.join()
            print(json.dumps(dict(phase=phase, day=days, result='ok')), flush=True)
        run('python3','-B','-m','unittest','discover','-s','gateway')
        run('node','--test','portable/tests/pub-destination.test.mjs')
        run('node','portable/tests/publication-store.mjs')
        run('node','tests/pub-compat.mjs','--browser')
        if args.sdk:
            run(sys.executable,'-B','scripts/pub_sdk.py')
        if args.bench:
            run('node','tests/pub-compat.mjs','--bench')
        if args.volume:
            subprocess.run(['node','tests/pub-volume.mjs'],cwd=ROOT,check=True,env=env)
        print(json.dumps(dict(result='ok',destination='synthetic',relay='loopback',**vars(args))))


if __name__ == '__main__':
    main()
