"""Test S3 jetable sur boucle locale uniquement."""

import logging
import os
import re
import subprocess
import sys
from threading import Thread

logging.disable(logging.CRITICAL)
os.environ.clear()
os.environ.update(AWS_CONFIG_FILE=os.devnull, AWS_SHARED_CREDENTIALS_FILE=os.devnull,
                  BOTO_CONFIG=os.devnull)
os.environ.update(AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test",
                  AWS_DEFAULT_REGION="us-east-1", AWS_EC2_METADATA_DISABLED="true",
                  NO_PROXY="*")

import boto3
from moto.server import create_backend_app
from werkzeug.serving import make_server

BUCKET = "guuu-test"
app = create_backend_app("s3")
requests = []
inject = False


def observe(env, respond):
    if env["REQUEST_METHOD"] != "GET" or not env["PATH_INFO"].startswith("/guuu-test/"):
        return app(env, respond)
    if env["PATH_INFO"] == "/guuu-test/":
        return app(env, respond)

    def intercept(status, headers, exc_info=None):
        changed = inject and status.startswith("206 ")
        requests.append((env.get("HTTP_RANGE", ""), env.get("HTTP_IF_MATCH"), changed))
        return respond("200 OK" if changed else status, headers, exc_info)

    return app(env, intercept)


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def run(server):
    global inject
    port = str(server.server_port)
    s3 = boto3.client("s3", endpoint_url="http://127.0.0.1:" + port)
    s3.create_bucket(Bucket=BUCKET)
    for inject in (False, True):
        requests.clear()
        cmd = [sys.argv[1], "s3-local", port, "2097155"]
        result = subprocess.run(cmd, capture_output=True, timeout=120)
        check(not s3.list_objects_v2(Bucket=BUCKET)["KeyCount"], "Objet résiduel")
        check(requests and all(r.startswith("bytes=") and tag and tag != "*"
                               for r, tag, _ in requests), "Range ou If-Match absent")
        output = (result.stdout + result.stderr).lower()
        check(b"x-amz-" not in output and b"://" not in output, "Sortie sensible détectée")
        marker = b"T10 s3-local OK" in result.stdout
        if inject:
            check(any(x[2] for x in requests), "Injection manquée")
            check(result.returncode > 0 and not marker, "HTTP 200 accepté")
        else:
            check(result.returncode == 0 and marker, "T10 non validé")
            metrics = re.search(
                r"^T10 s3-local OK \| 100 plages \| corpus 2097155 octets \| "
                r"clair vérifié [0-9]+ octets \| chiffré lu [0-9]+ octets \| "
                r"p95 [0-9]+ µs \| chargements réussis [0-9]+$",
                result.stdout.decode(errors="replace"), re.MULTILINE,
            )
            check(metrics, "Métriques T10 inattendues")
            print(metrics.group())
        print(f"Moto OK, injection 200={inject}, GET={len(requests)}, bucket vide")


if __name__ == "__main__":
    with make_server("127.0.0.1", 0, observe, threaded=True) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            run(server)
        finally:
            server.shutdown()
