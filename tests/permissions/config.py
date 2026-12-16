"""Entrées explicites pour la qualification des droits S3. Aucun client à l'import."""
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import stat
import subprocess

ROLES = ("owner", "reader", "depositor", "contributor")
FILES = {"plan.json", "reader.json", "depositor.json", "contributor.json"}


def _require(ok):
    if not ok:
        raise ValueError("Configuration de qualification invalide.")


def _unique(pairs):
    result = dict(pairs)
    _require(len(result) == len(pairs))
    return result


def _validate(plan):
    _require(type(plan) is dict and set(plan) == {"version", "bucket", "endpoint", "region", "ids"})
    _require(type(plan["version"]) is int and plan["version"] == 1)
    ids = plan["ids"]
    _require(type(ids) is dict and set(ids) == {"space", "depositor", "contributor", "outside"})
    _require(all(type(v) is str and re.fullmatch("[a-f0-9]{64}", v) and int(v, 16) for v in ids.values()))
    _require(len(set(ids.values())) == 4)
    _require(all(type(plan[k]) is str for k in ("bucket", "region", "endpoint")))
    _require(re.fullmatch("[a-z][a-z0-9-]{0,61}[a-z0-9]", plan["region"]))
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    bucket = plan["bucket"]
    _require(3 <= len(bucket) <= 63 and all(re.fullmatch(label, s) for s in bucket.split(".")))
    _require(not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", bucket))
    endpoint = plan["endpoint"]
    _require(endpoint.startswith("https://") and len(endpoint) <= 261)
    parts = endpoint[8:].split(".")
    _require(len(parts) >= 2 and re.fullmatch("[a-z]{2,63}", parts[-1]))
    _require(all(re.fullmatch(label, s) for s in parts))


def load_plan(path, sha256):
    try:
        _require(type(sha256) is str and re.fullmatch("[a-f0-9]{64}", sha256))
        root = Path(path)
        _require(".." not in root.parts)
        root = root.absolute()
        _require(root.resolve(strict=True) == root and root.is_dir())
        _require({item.name for item in root.iterdir()} == FILES)
        for name in FILES:
            info = (root / name).lstat()
            _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= 65536)
        raw = (root / "plan.json").read_bytes()
        _require(hashlib.sha256(raw).hexdigest() == sha256)
        plan = json.loads(raw.decode("utf8"), object_pairs_hook=_unique)
        _validate(plan)
        result = subprocess.run(
            ["node", str(Path(__file__).with_name("plan.mjs").absolute()), "--check", str(root)],
            check=True, timeout=15, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, env={"PATH": os.getenv("PATH") or os.defpath},
        )
        _require(result.stdout == sha256.encode("ascii") + b"\n")
        _require((root / "plan.json").read_bytes() == raw)
        return plan
    except Exception:
        raise ValueError("Plan de qualification refusé.") from None


def credentials():
    result = {}
    seen = set()
    for role in ROLES:
        prefix = "GUUU_QA_" + role.upper() + "_"
        values = {}
        for suffix, key in (("ACCESS_KEY", "aws_access_key_id"),
                            ("SECRET_KEY", "aws_secret_access_key"),
                            ("SESSION_TOKEN", "aws_session_token")):
            value = os.getenv(prefix + suffix)
            if value is None and suffix == "SESSION_TOKEN":
                continue
            _require(value and re.fullmatch(r"[!-~]{1,8192}", value) and value not in seen)
            if suffix == "ACCESS_KEY":
                _require(re.fullmatch(r"[A-Za-z0-9._-]{1,256}", value))
            seen.add(value)
            values[key] = value
        result[role] = values
    return result


def clients(plan):
    _validate(plan)
    keys = credentials()
    origin = plan["endpoint"]

    def guard(request, **kwargs):
        _require(request.url.startswith(origin + "/"))

    def prevent_redirect(request_dict, **kwargs):
        # Botocore's S3 region redirector can otherwise override max_attempts.
        request_dict["context"].setdefault("s3_redirect", {})["redirected"] = True

    try:
        for name in ("boto3", "botocore", "urllib3", "s3transfer"):
            logging.getLogger(name).setLevel(logging.CRITICAL + 1)
            for child in list(logging.root.manager.loggerDict):
                if child.startswith(name + "."):
                    logging.getLogger(child).disabled = True
        import boto3
        import botocore.session
        from botocore.config import Config

        options = Config(signature_version="s3v4", s3={"addressing_style": "path"},
                         proxies={}, connect_timeout=8, read_timeout=20,
                         retries={"total_max_attempts": 1, "mode": "standard"},
                         ignore_configured_endpoint_urls=True)
        result = {}
        for role, auth in keys.items():
            session = botocore.session.Session()
            for field in ("config_file", "credentials_file"):
                session.set_config_variable(field, os.devnull)
            session.set_config_variable("profile", None)
            client = boto3.Session(botocore_session=session).client(
                "s3", endpoint_url=origin, region_name=plan["region"],
                config=options, use_ssl=True, verify=True, **auth)
            client.meta.events.register_first("before-send.s3", guard)
            client.meta.events.register_first("needs-retry.s3", prevent_redirect)
            result[role] = client
        return result
    except Exception:
        raise ValueError("Initialisation des clients de qualification impossible.") from None
