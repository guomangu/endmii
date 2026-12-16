#!/usr/bin/env python3
"""Qualification T02/T03. Hors ligne tant que les deux accords manquent."""
import argparse
import hashlib
import json
import re
import secrets
import signal
import sys

sys.dont_write_bytecode = True
from checks import execute, matrix
from config import clients, load_plan


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError("Arguments refusés.")


def require(ok):
    if not ok:
        raise ValueError("Condition de qualification non satisfaite.")


def status(response):
    return response["ResponseMetadata"]["HTTPStatusCode"]


def empty(owner, bucket):
    reply = owner.list_objects_v2(Bucket=bucket, MaxKeys=1)
    return (status(reply) == 200 and reply.get("KeyCount") == 0
            and reply.get("IsTruncated") is False and not reply.get("Contents"))


def read(owner, bucket, key):
    try:
        result = owner.get_object(Bucket=bucket, Key=key)
    except Exception as exc:
        error = getattr(exc, "response", {})
        if (error.get("ResponseMetadata", {}).get("HTTPStatusCode") == 404
                and error.get("Error", {}).get("Code") == "NoSuchKey"):
            return None
        raise
    body = result["Body"]
    try:
        require(status(result) == 200 and result.get("ContentLength") == 32)
        data = body.read(33)
        require(len(data) == 32)
        etag = result["ETag"]
        require(isinstance(etag, str) and re.fullmatch(r'"[!-~]{1,256}"', etag))
        return hashlib.sha256(data).digest(), etag
    finally:
        body.close()


class Witnesses:
    """Uniquement les corps aléatoires de cette exécution, jamais un préfixe à effacer."""
    def __init__(self, plan, owner):
        self.ids = plan["ids"]
        self.bucket = plan["bucket"]
        self.owner = owner
        self.candidates = {}
        self.confirmed = {}

    def key(self, zone, path):
        require(re.fullmatch(r"(?:account\.key|restore\.claim|(?:journal|thumb)/[a-f0-9]{64}|data/[a-f0-9]{64}/0)", path))
        return "guuu-portable-v1/" + self.ids[zone] + "/" + path

    def record(self, zone, path, body, pending=False):
        key = self.key(zone, path)
        require(isinstance(body, bytes) and len(body) == 32)
        digest = hashlib.sha256(body).digest()
        if pending:
            self.candidates.setdefault(key, set()).add(digest)
        else:
            require(digest in self.candidates[key])
            require(read(self.owner, self.bucket, key)[0] == digest)
            self.confirmed[key] = body

    def prepare(self, zone, path):
        key = self.key(zone, path)
        if key not in self.confirmed:
            body = secrets.token_bytes(32)
            self.record(zone, path, body, pending=True)
            result = self.owner.put_object(Bucket=self.bucket, Key=key, Body=body, IfNoneMatch="*")
            require(status(result) == 200)
            self.record(zone, path, body)
        return self.confirmed[key]

    def clean(self):
        failed = 0
        for key, candidates in self.candidates.items():
            try:
                current = read(self.owner, self.bucket, key)
                if current is None:
                    if key in self.confirmed:
                        failed += 1
                    continue
                digest, etag = current
                # Une réponse perdue ne vaut pas preuve. Relire le témoin exact.
                require(digest in candidates)
                if key not in self.confirmed or digest != hashlib.sha256(self.confirmed[key]).digest():
                    failed += 1
                reply = self.owner.delete_object(Bucket=self.bucket, Key=key, IfMatch=etag)
                require(status(reply) == 204)
                require(read(self.owner, self.bucket, key) is None)
            except Exception:
                failed += 1
        return failed


def live(plan):
    results = []
    issues = 0
    cleaned = False
    connections = clients(plan)
    owner = connections["owner"]
    witnesses = Witnesses(plan, owner)
    version = owner.get_bucket_versioning(Bucket=plan["bucket"])
    require(status(version) == 200 and not version.get("Status") and not version.get("MFADelete"))
    require(empty(owner, plan["bucket"]))
    try:
        results = execute(plan, connections, witnesses.record, witnesses.prepare)
    except (Exception, KeyboardInterrupt):
        issues += 1
    finally:
        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, signal.SIG_IGN)
        issues += witnesses.clean()
        try:
            cleaned = empty(owner, plan["bucket"])
        except Exception:
            issues += 1
        for client in connections.values():
            client.close()
    failures = [dict(index=i, **row) for i, row in enumerate(results, 1)
                if row["expected"] != row["observed"]]
    success = len(results) == len(matrix()) and not failures and not issues and cleaned
    return {"status": "passed" if success else "failed", "checks": len(results),
            "failures": failures, "issues": issues, "empty": cleaned,
            "confirmed": len(witnesses.confirmed)}


def interrupt(*args):
    raise KeyboardInterrupt


def run(argv):
    parser = Parser(allow_abbrev=False)
    parser.add_argument("--plan", required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--confirm-bucket")
    args = parser.parse_args(argv)
    plan = load_plan(args.plan, args.sha256)
    if not args.live:
        require(args.confirm_bucket is None)
        return {"status": "offline", "checks": len(matrix())}
    require(args.confirm_bucket == plan["bucket"])
    signal.signal(signal.SIGTERM, interrupt)
    return live(plan)


if __name__ == "__main__":
    try:
        report = run(sys.argv[1:])
    except (Exception, KeyboardInterrupt):
        report = {"status": "refused"}
    print(json.dumps(report, sort_keys=True))
    sys.exit({"passed": 0, "offline": 0, "refused": 2, "failed": 1}[report["status"]])
