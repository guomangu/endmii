#!/usr/bin/env python3
"""Client GUUU et dépôt facultatif de liens opaques. Une requête par connexion."""
from collections import deque
from contextlib import closing
import base64
import gzip
import hashlib
from functools import lru_cache
import json
import secrets
import sqlite3
import stat
import argparse
import http.client
import ipaddress
import os
from pathlib import Path
import re
import socket
import socketserver
import sys
import threading
import time

POLICY = (
    "Permissions-Policy: microphone=()\r\n"
    "Connection: close\r\nCache-Control: no-store\r\n"
    "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"
    "Cross-Origin-Resource-Policy: same-origin\r\nX-Frame-Options: DENY\r\n"
    "Content-Security-Policy: default-src 'self'; img-src 'self' blob: data:; "
    "media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; "
    "object-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'\r\n"
)


PORTABLE_POLICY = POLICY.replace(
    "default-src 'self';", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https:;").replace(
    "frame-src 'none'", "frame-src blob:").replace("worker-src 'none'", "worker-src 'self'")
MEDIA_SW = "/portable/media-sw.js"
WORKER_POLICY = POLICY.split("Content-Security-Policy:")[0] + (
    "Content-Security-Policy: default-src 'none'; script-src 'none'; connect-src 'none'; worker-src 'none'\r\n"
)
portable = Path(__file__).resolve().parent / "portable"
if not portable.exists():
    portable = portable.parent.parent / "portable"


def accepts_gzip(value):
    # Opt in only on an explicit gzip offer with a positive quality.
    for offer in value.lower().split(","):
        parts = offer.strip().split(";")
        if parts[0].strip() == "gzip":
            if len(parts) == 1:
                return True
            if len(parts) == 2:
                q = re.fullmatch(r"q=(0(?:[.][0-9]{0,3})?|1(?:[.]0{0,3})?)", parts[1].strip())
                return bool(q and float(q[1]) > 0)
            return False
    return False


@lru_cache(maxsize=64)
def compressed_asset(target, version):
    # Version comes from stat, never from customer input or URL parameters.
    return gzip.compress(target.read_bytes(), compresslevel=5, mtime=0)


LINK = "/portable/links"
READ = LINK + "/read"
UPDATE = LINK + "/update"
REVOKE = LINK + "/revoke"
PAIR = LINK + "/pair"
POLL = PAIR + "/poll"
ANSWER = PAIR + "/answer"
ACCEPT = PAIR + "/accept"
DELIVER = PAIR + "/deliver"
CANCEL = PAIR + "/cancel"
PAIR_ROUTES = {PAIR, POLL, ANSWER, ACCEPT, DELIVER, CANCEL}
PAIR_LIMIT = 16384
PAIR_ROWS = 128
MAX_BOX = 4_194_304
MAX_BYTES = 256 * 1024**2
MAX_ROWS = 10_000
# Date maximum JS, distinguished from any time-limited authorization.
PERMANENT = 8_640_000_000_000
PERMANENT_ROWS = 1000
PERMANENT_BYTES = 64 * 1024**2
KEY = re.compile(r"[0-9a-f]{64}")


DEFAULT_ORIGIN = "https://guuu.fr"
ANDROID_HOST = "appassets.androidplatform.net"
RESERVED = frozenset("localhost local internal home lan corp private intranet localdomain "
                     "arpa onion alt test invalid example".split())
DNS_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


def public_origin(value):
    # Configuration only. Never infer the public endpoint from request headers.
    if not value.isascii() or not value.lower().startswith("https://"):
        raise ValueError("Invalid public HTTPS origin")
    host = value.lower()[8:].removesuffix("/")
    labels = host.split(".")
    if (len(host) > 253 or len(labels) < 2 or not all(DNS_LABEL.fullmatch(s) for s in labels)
            or not re.fullmatch("[a-z]{2,63}", labels[-1]) or labels[-1] in RESERVED
            or host == ANDROID_HOST or host.endswith("." + ANDROID_HOST)):
        raise ValueError("Invalid public hostname")
    return "https://" + host


def allowed_origin(origin, origins):
    if origin in origins or origin == "https://" + ANDROID_HOST:
        return True
    match = re.fullmatch(r"http://127[.]0[.]0[.]1:([1-9][0-9]{0,4})", origin)
    return bool(match and int(match[1]) <= 65535)


def digest(key):
    return hashlib.sha256(key.encode("ascii")).digest()


def unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError()
    return result


def validate_box(box, limit):
    if (not isinstance(box, str) or not 1 <= len(box) <= limit
            or not re.fullmatch("[a-zA-Z0-9_-]+", box)):
        raise ValueError()
    raw = base64.urlsafe_b64decode(box + "=" * (-len(box) % 4))
    if base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii") != box:
        raise ValueError()


def decode_request(path, data):
    # These flat messages never require nested objects or arrays.
    if data.count(b"{") != 1 or b"[" in data or data.count(b'"') > 16:
        raise ValueError()
    fields = json.loads(data.decode("utf-8"), object_pairs_hook=unique_fields)
    if not isinstance(fields, dict):
        raise ValueError()
    if path == LINK:
        if set(fields) != {"box", "ttl", "once"}:
            raise ValueError()
        box, ttl = fields["box"], fields["ttl"]
        if type(fields["once"]) is not bool:
            raise ValueError()
        if ttl is None:
            if fields["once"]:
                raise ValueError()
        elif type(ttl) is not int or not 1 <= ttl <= 604800:
            raise ValueError()
        validate_box(box, MAX_BOX)
    elif path == PAIR:
        if set(fields) != {"offer"}:
            raise ValueError()
        validate_box(fields["offer"], PAIR_LIMIT)
    elif path in PAIR_ROUTES:
        required = {"id", "key"} if path in (POLL, CANCEL) else {"id", "key", "box"}
        if set(fields) != required or any(
                not isinstance(fields[key], str) or not KEY.fullmatch(fields[key])
                for key in ("id", "key")):
            raise ValueError()
        if "box" in required:
            validate_box(fields["box"], PAIR_LIMIT)
    else:
        required = {"id", "readKey" if path == READ else "token"}
        if path == UPDATE:
            version = fields.get("version")
            if type(version) is not int or not 1 <= version < 2**53 - 1:
                raise ValueError()
            validate_box(fields.get("box"), MAX_BOX)
            required.update(("version", "box"))
        if path == READ and "confirm" in fields:
            if type(fields["confirm"]) is not bool:
                raise ValueError()
            required.add("confirm")
        if set(fields) != required or any(
                not isinstance(fields[key], str) or not KEY.fullmatch(fields[key])
                for key in required - {"confirm", "box", "version"}):
            raise ValueError()
    return fields


class Links:
    def __init__(self, directory):
        root = Path(directory)
        if not root.is_absolute() or root.resolve() != root:
            raise ValueError("Invalid links directory")
        root.mkdir(parents=True, mode=0o700, exist_ok=True)
        info = root.lstat()
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError("Invalid links directory permissions")
        self.path = root / "links.sqlite3"
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
                raise ValueError("Invalid links database")
        finally:
            os.close(fd)
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(4)
        self.requests = deque()
        self.creations = deque()
        self.polls = deque()
        self.poll_keys = {}
        self.next_cleanup = 0
        with closing(self.connect()) as db:
            db.executescript("""
                BEGIN IMMEDIATE;
                CREATE TABLE IF NOT EXISTS links (
                    id TEXT PRIMARY KEY, read_hash BLOB NOT NULL, revoke_hash BLOB NOT NULL,
                    expires REAL NOT NULL, once_only INTEGER NOT NULL, box BLOB NOT NULL
                );
                CREATE INDEX IF NOT EXISTS links_expiry ON links(expires);
                CREATE TABLE IF NOT EXISTS pairs (
                    id_hash BLOB PRIMARY KEY, sender_hash BLOB NOT NULL,
                    receiver_hash BLOB NOT NULL, expires REAL NOT NULL,
                    offer TEXT NOT NULL, answer TEXT, acceptance TEXT, delivery TEXT
                );
            """)
            # Shared by fresh installations and existing databases, including active links.
            if not any(row[1] == "version" for row in db.execute("PRAGMA table_info(links)")):
                db.execute("ALTER TABLE links ADD COLUMN version INTEGER NOT NULL DEFAULT 1")
            db.commit()
        self.cleanup()

    def connect(self):
        db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        db.execute("PRAGMA secure_delete=ON")
        return db

    def cleanup(self):
        if time.monotonic() >= self.next_cleanup:
            self.next_cleanup = time.monotonic() + 60
            with closing(self.connect()) as db:
                now = time.time()
                db.execute("DELETE FROM links WHERE expires<=?", (now,))
                db.execute("DELETE FROM pairs WHERE expires<=?", (now,))

    def allow(self, creating):
        with self.lock:
            now = time.monotonic()
            for queue in (self.requests, self.creations):
                while queue and queue[0] <= now - 60:
                    queue.popleft()
            if len(self.requests) >= 240:
                return False
            self.requests.append(now)
            if creating:
                if len(self.creations) >= 60:
                    return False
                self.creations.append(now)
            return True

    def allow_poll(self):
        # Bound unauthenticated traffic separately from publication and reading.
        with self.lock:
            now = time.monotonic()
            while self.polls and self.polls[0] <= now - 60:
                self.polls.popleft()
            if len(self.polls) >= 2400:
                return False
            self.polls.append(now)
            return True

    def allow_poll_key(self, fingerprint):
        with self.lock:
            now = time.monotonic()
            while self.poll_keys:
                first = next(iter(self.poll_keys))
                if self.poll_keys[first][-1] > now - 60:
                    break
                del self.poll_keys[first]
            calls = self.poll_keys.pop(fingerprint, deque())
            while calls and calls[0] <= now - 60:
                calls.popleft()
            self.poll_keys[fingerprint] = calls
            if len(calls) >= 150:
                return False
            calls.append(now)
            return True

    def pair(self, db, path, fields, now):
        if path == PAIR:
            db.execute("DELETE FROM pairs WHERE expires<=?", (now,))
            if db.execute("SELECT count(*) FROM pairs").fetchone()[0] >= PAIR_ROWS:
                return 429, {}
            result = {key: secrets.token_hex(32) for key in ("id", "sender", "receiver")}
            db.execute("INSERT INTO pairs(id_hash,sender_hash,receiver_hash,expires,offer) VALUES (?,?,?,?,?)",
                       (digest(result["id"]), digest(result["sender"]), digest(result["receiver"]),
                        now + 120, fields["offer"]))
            return 200, result

        identifier, key = digest(fields["id"]), digest(fields["key"])
        row = db.execute(
            "SELECT sender_hash,receiver_hash,offer,answer,acceptance,delivery "
            "FROM pairs WHERE id_hash=? AND expires>?", (identifier, now)).fetchone()
        if not row:
            return 404, {}
        sender = secrets.compare_digest(key, row[0])
        receiver = secrets.compare_digest(key, row[1])
        if not (sender or receiver):
            return 404, {}
        offer, answer, acceptance, delivery = row[2:]
        if path == POLL:
            if not self.allow_poll_key(key):
                return 429, {}
            if sender:
                reply = {}
                if answer:
                    reply["answer"] = answer
                if acceptance:
                    reply["accept"] = acceptance
                return 200, reply
            if not delivery:
                return 200, {"offer": offer}
            # Delete and commit before sending any bytes to the receiving device.
            db.execute("DELETE FROM pairs WHERE id_hash=?", (identifier,))
            return 200, {"box": delivery}
        if path == CANCEL:
            db.execute("DELETE FROM pairs WHERE id_hash=?", (identifier,))
        elif path == ANSWER and receiver and not answer:
            db.execute("UPDATE pairs SET answer=? WHERE id_hash=?", (fields["box"], identifier))
        elif path == ACCEPT and receiver and answer and not acceptance:
            db.execute("UPDATE pairs SET acceptance=? WHERE id_hash=?", (fields["box"], identifier))
        elif path == DELIVER and sender and acceptance and not delivery:
            db.execute("UPDATE pairs SET delivery=? WHERE id_hash=?", (fields["box"], identifier))
        else:
            return 409, {}
        return 200, {"ok": True}

    @staticmethod
    def permanent_fits(db, size, exclude=""):
        count, used = db.execute(
            "SELECT count(*), coalesce(sum(length(box)),0) FROM links WHERE expires=? AND id<>?",
            (PERMANENT, exclude)).fetchone()
        return count < PERMANENT_ROWS and used + size <= PERMANENT_BYTES

    def execute(self, path, fields):
        with closing(self.connect()) as db:
            # Take the writer lock before checking expiry and one-time use.
            db.execute("BEGIN IMMEDIATE")
            now = time.time()
            if path in PAIR_ROUTES:
                status, result = self.pair(db, path, fields, now)
                db.commit()
                return status, result
            if path == LINK:
                db.execute("DELETE FROM links WHERE expires<=?", (now,))
                count, used = db.execute(
                    "SELECT count(*), coalesce(sum(length(box)),0) FROM links").fetchone()
                box = fields["box"].encode("ascii")
                if count >= MAX_ROWS or used + len(box) > MAX_BYTES:
                    return 429, {}
                permanent = fields["ttl"] is None
                if permanent and not self.permanent_fits(db, len(box)):
                    return 429, {}
                result = {key: secrets.token_hex(32) for key in ("id", "token", "readKey")}
                db.execute("INSERT INTO links(id,read_hash,revoke_hash,expires,once_only,box) VALUES (?,?,?,?,?,?)", (
                    result["id"], digest(result["readKey"]), digest(result["token"]),
                    PERMANENT if permanent else now + fields["ttl"], fields["once"], box))
            else:
                identifier = fields["id"]
                row = db.execute(
                    "SELECT read_hash,revoke_hash,once_only,version,expires FROM links WHERE id=? AND expires>?",
                    (identifier, now)).fetchone()
                key = "readKey" if path == READ else "token"
                if not row or not secrets.compare_digest(row[0 if path == READ else 1], digest(fields[key])):
                    return 404, {}
                if path == READ:
                    if row[2] and not fields.get("confirm"):
                        return 409, {}
                    box, = db.execute("SELECT box FROM links WHERE id=?", (identifier,)).fetchone()
                    result = {"box": box.decode("ascii"), "version": row[3], "expires": int(row[4]*1000)}
                elif path == UPDATE:
                    if row[2] or row[3] != fields["version"]:
                        return 409, {}
                    box = fields["box"].encode("ascii")
                    db.execute("DELETE FROM links WHERE expires<=?", (now,))
                    used, = db.execute(
                        "SELECT coalesce(sum(length(box)),0) FROM links WHERE id<>?",
                        (identifier,)).fetchone()
                    if used + len(box) > MAX_BYTES:
                        return 429, {}
                    if row[4] == PERMANENT and not self.permanent_fits(db, len(box), identifier):
                        return 429, {}
                    # No other writer can change the version under BEGIN IMMEDIATE.
                    changed = db.execute(
                        "UPDATE links SET box=?,version=version+1 WHERE id=? AND version=? AND expires>?",
                        (box, identifier, fields["version"], time.time()))
                    if not changed.rowcount:
                        return 404, {}
                    result = {"ok": True, "version": row[3]+1, "expires": int(row[4]*1000)}
                else:
                    result = {"ok": True}
                if path == REVOKE or row[2]:
                    db.execute("DELETE FROM links WHERE id=?", (identifier,))
            db.commit()
            return 200, result


LANDING_HTML = """<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GUUU · Mon Drive</title>
<script src="/portable/entry.js"></script>
<link rel="stylesheet" href="/portable/style.css"></head>
<body><main id="access"><div class="intro"><h1>GUUU</h1>
<p><a href="/portable/index.html">Ouvrir mon Drive</a></p>
<a href="/portable/diagnostic.html">Diagnostic de connexion</a></div></main></body></html>""".encode()

# A real document navigation is needed for the /portable/ worker to control
# media requests. Never forward a fragment to another origin.
ENTRY_JS = b"""if (location.pathname === '/') {
  location.replace('/portable/index.html' + location.hash)
}"""

DIAGNOSTIC_HTML = """<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>GUUU · Diagnostic de connexion</title>
<link rel="stylesheet" href="/portable/style.css">
<script defer src="/portable/diagnostic.js"></script></head>
<body><main id="access"><div class="intro"><h1>Diagnostic GUUU</h1>
<p>Ce test ne demande aucun identifiant et ne contacte pas votre stockage S3.</p>
<a href="/portable/index.html">Ouvrir directement mon Drive</a></div>
<section class="card"><h2>Accès au site</h2>
<p id="network" role="status">Vérification en cours…</p>
<p id="worker"></p>
<p>Si l’accueil reste inaccessible, demandez au navigateur de vider uniquement le cache HTTP de ce site. Vos comptes, vos cookies et votre historique GUUU sont conservés.</p>
<button type="button" class="primary" id="clear">Vider le cache HTTP</button>
<p id="result" role="status"></p><a href="/">Réessayer l’accueil</a></section></main></body></html>""".encode()

DIAGNOSTIC_JS = """const el = id => document.getElementById(id)
async function probe(url){
  try{
    const response = await fetch(url, {method:'HEAD', cache:'no-store', redirect:'manual',
      signal:AbortSignal.timeout(12000)})
    return response.type==='opaqueredirect' ? 'redirection' : 'HTTP '+response.status
  }catch{return 'échec réseau'}
}
Promise.all([probe('/'),probe('/portable/index.html')]).then(([home,drive])=>{
  el('network').textContent='Accueil · '+home+' — Drive · '+drive
})
if(navigator.serviceWorker){
  navigator.serviceWorker.getRegistration('/').then(registration=>{
    el('worker').textContent=registration ?
      'Un service web est enregistré à la racine. Le service GUUU actuel utilise uniquement /portable/.' :
      'Aucun service web enregistré à la racine.'
  }).catch(()=>{el('worker').textContent='État des services web indisponible.'})
}
el('clear').onclick=async()=>{
  el('clear').disabled=true
  try{
    const response=await fetch('/portable/diagnostic/cache',{method:'POST',
      body:'{}',headers:{'X-GUUU-Action':'clear-cache','Content-Type':'application/json'},cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(12000)})
    if(!response.ok) throw Error()
    el('result').textContent='Demande envoyée au navigateur. Fermez les anciens onglets GUUU puis réessayez l’accueil.'
  }catch{el('result').textContent='Demande impossible. Utilisez le lien direct.'}
  finally{el('clear').disabled=false}
}""".encode()


class Handler(socketserver.StreamRequestHandler):
    timeout = 10
    started = False

    def reply(self, status, size=0, mime="application/octet-stream", extra="", policy=POLICY):
        self.started = True
        reason = http.client.responses.get(status, "Error")
        self.wfile.write((
            f"HTTP/1.1 {status} {reason}\r\n{policy}{extra}"
            f"Content-Type: {mime}\r\nContent-Length: {size}\r\n\r\n"
        ).encode("ascii"))

    def handle(self):
        try:
            self.request_once()
        except (ValueError, RecursionError, OverflowError):
            if not self.started:
                self.reply(400)
        except (OSError, http.client.HTTPException):
            if not self.started:
                self.reply(502)

    def links_request(self, method, path, headers, deadline):
        origin = headers.get("origin", "")
        if not allowed_origin(origin, self.server.origins):
            return self.reply(403)
        cors = f"Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n"
        links = self.server.links
        allowed = links.allow_poll() if path == POLL else links.allow(method == "POST" and path in (LINK, UPDATE, PAIR))
        if not allowed:
            return self.reply(429, extra=cors)
        if method == "OPTIONS":
            if (headers.get("access-control-request-method") != "POST"
                    or headers.get("access-control-request-headers", "").lower() not in ("", "content-type")):
                return self.reply(403)
            return self.reply(204, extra=cors + "Access-Control-Allow-Methods: POST\r\n"
                              "Access-Control-Allow-Headers: Content-Type\r\nAccess-Control-Max-Age: 300\r\n")
        if not re.fullmatch(r"application/json(?:; *charset=utf-8)?", headers.get("content-type", "").lower()):
            return self.reply(415, extra=cors)
        raw_size = headers.get("content-length", "")
        if not re.fullmatch("[0-9]{1,10}", raw_size):
            return self.reply(411, extra=cors)
        size = int(raw_size)
        limit = MAX_BOX if path in (LINK, UPDATE) else PAIR_LIMIT if path in (PAIR, ANSWER, ACCEPT, DELIVER) else 0
        if size > limit + 1024:
            return self.reply(413, extra=cors)
        if not links.slots.acquire(False):
            return self.reply(429, extra=cors)
        try:
            data = bytearray()
            while len(data) < size:
                part = self.rfile.read1(min(size - len(data), 65536))
                if not part or time.monotonic() > deadline:
                    return self.reply(400, extra=cors)
                data.extend(part)
            status, result = links.execute(path, decode_request(path, data))
            body = json.dumps(result, separators=(",", ":")).encode("ascii")
            self.reply(status, len(body), "application/json", cors)
            self.wfile.write(body)
        except (ValueError, OverflowError, RecursionError):
            if not self.started:
                self.reply(400, extra=cors)
        except sqlite3.Error:
            if not self.started:
                self.reply(503, extra=cors)
        finally:
            links.slots.release()

    def request_once(self):
        deadline = time.monotonic() + 15
        line = self.rfile.readline(2049)
        match = re.fullmatch(rb"(GET|HEAD|POST|OPTIONS) (/[!-~]*) HTTP/1\.[01]\r\n", line)
        if not match:
            return self.reply(405)
        method, path = (v.decode("ascii") for v in match.groups())
        headers = {}
        remaining = 16384 - len(line)
        while True:
            line = self.rfile.readline(remaining + 1)
            remaining -= len(line)
            if remaining < 0 or time.monotonic() > deadline:
                return self.reply(431)
            if line == b"\r\n":
                break
            match = re.fullmatch(rb"([A-Za-z0-9-]+):([\t -~]*)\r\n", line)
            if not match:
                return self.reply(400)
            key = match[1].decode("ascii").lower()
            if key in headers or key in {
                "transfer-encoding", "upgrade", "expect", "trailer", "content-encoding",
            }:
                return self.reply(400)
            headers[key] = match[2].decode("ascii").strip()
        if headers.get("host") != self.server.public_host or headers.get("x-forwarded-proto") != "https":
            return self.reply(403)
        if "service-worker" in headers and path != MEDIA_SW:
            return self.reply(403)
        if path == "/portable/diagnostic/cache" and method == "POST":
            if (headers.get("origin") != "https://" + self.server.public_host
                    or headers.get("x-guuu-action") != "clear-cache"
                    or headers.get("content-length") != "2" or self.rfile.read(2) != b"{}"):
                return self.reply(403)
            return self.reply(200, mime="text/plain", extra='Clear-Site-Data: "cache"\r\n')
        if method not in ("GET", "HEAD"):
            if (path in (LINK, READ, UPDATE, REVOKE) or path in PAIR_ROUTES) and self.server.links is not None:
                return self.links_request(method, path, headers, deadline)
            return self.reply(405)
        if path == "/.well-known/assetlinks.json" and self.server.public_host == "guuu.fr":
            body = json.dumps([{
                "relation": ["delegate_permission/common.handle_all_urls"],
                "target": {
                    "namespace": "android_app",
                    "package_name": "app.guuu.android",
                    "sha256_cert_fingerprints": ["DB:FD:BE:46:07:2F:7B:C4:85:30:C2:E1:D1:D7:B8:12:8E:8E:AB:5B:C0:B2:03:52:BA:8A:A2:9F:7B:43:BD:7B"],
                },
            }]).encode("ascii")
            self.reply(200, len(body), "application/json")
            if method == "GET":
                self.wfile.write(body)
            return
        if path in ("/portable", "/s/"):
            return self.reply(302, mime="text/html; charset=utf-8", extra="Location: /portable/\r\n")
        helper = {
            "/": (LANDING_HTML, "text/html"),
            "/portable/entry.js": (ENTRY_JS, "text/javascript"),
            "/portable/diagnostic.html": (DIAGNOSTIC_HTML, "text/html"),
            "/portable/diagnostic.js": (DIAGNOSTIC_JS, "text/javascript"),
        }.get(path)
        if helper:
            data, mime = helper
            self.reply(200, len(data), mime+"; charset=utf-8", policy=POLICY if path == "/" else PORTABLE_POLICY)
            if method == "GET":
                self.wfile.write(data)
            return
        if path.startswith("/portable/"):
            name = path[10:] or "index.html"
            if not re.fullmatch(r"[a-zA-Z0-9_-]+[.](js|css)|index[.]html|manifest[.]webmanifest|guuu-(192|512)[.]png", name):
                return self.reply(404)
            target = portable / name
            if target.is_symlink() or not target.is_file():
                return self.reply(404)
            mime = {".html":"text/html", ".js":"text/javascript", ".css":"text/css",
                    ".webmanifest":"application/manifest+json", ".png":"image/png"}[target.suffix]
            info = target.stat()
            compressible = target.suffix != ".png" and 1024 <= info.st_size <= 4 * 1024**2
            extra = "Vary: Accept-Encoding\r\n" if compressible else ""
            if compressible and accepts_gzip(headers.get("accept-encoding", "")):
                data = compressed_asset(target, (info.st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size))
                extra += "Content-Encoding: gzip\r\n"
            else:
                data = target.read_bytes()
            self.reply(200, len(data), (mime if target.suffix==".png" else mime+"; charset=utf-8"),
                       extra=extra, policy=WORKER_POLICY if path == MEDIA_SW else PORTABLE_POLICY)
            if method == "GET":
                self.wfile.write(data)
            return
        self.reply(404)


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True
    slots = threading.BoundedSemaphore(16)

    proxy_pair = None
    links = None

    def __init__(self, *args, **kwargs):
        public = public_origin(os.getenv("GUUU_PUBLIC_ORIGIN", DEFAULT_ORIGIN))
        self.public_host = public[8:]
        extra = os.getenv("GUUU_ALLOWED_ORIGINS", "")
        self.origins = frozenset([public] + [
            public_origin(value.strip()) for value in extra.split(",") if extra
        ])
        super().__init__(*args, **kwargs)

    def server_bind(self):
        value = os.getenv("GUUU_TCP_MAXSEG")
        if value is not None:
            if not re.fullmatch(r"[1-9][0-9]{1,4}", value) or not 88 <= int(value) <= 32767:
                raise ValueError("GUUU_TCP_MAXSEG doit être un entier ASCII de 88 à 32767 sans zéro initial.")
            if sys.platform != "linux" or not hasattr(socket, "TCP_MAXSEG"):
                raise RuntimeError("GUUU_TCP_MAXSEG nécessite Linux et TCP_MAXSEG.")
            self.socket.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, int(value))
        super().server_bind()

    def service_actions(self):
        if self.links is not None:
            try:
                self.links.cleanup()
            except sqlite3.Error:
                pass  # The transactional expiry check still applies to every read.

    def verify_request(self, request, client_address):
        return (ipaddress.ip_address(client_address[0]).is_loopback
                or self.proxy_pair == (client_address[0], request.getsockname()[0]))

    def process_request(self, request, client_address):
        if not self.slots.acquire(False):
            return self.shutdown_request(request)
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8888)
    args = parser.parse_args()
    with Server(("0.0.0.0", args.port), Handler) as server:
        if directory := os.getenv("GUUU_LINKS_DIR"):
            server.links = Links(directory)
        if pair := os.getenv("GUUU_PROXY_PAIR"):
            peer, local = pair.split(",")
            server.proxy_pair = (str(ipaddress.IPv4Address(peer)), str(ipaddress.IPv4Address(local)))
        if not args.port:
            print(server.server_address[1], flush=True)
        server.serve_forever()
