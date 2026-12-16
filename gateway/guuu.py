#!/usr/bin/env python3
"""Relais local pour le frontal HTTPS guuu.fr. Une requête par connexion."""
import argparse
import sqlite3
import hashlib
import fcntl
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import socketserver
import stat
import threading
import time

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/gate.js": ("gate.js", "text/javascript; charset=utf-8"),
    "/gate.css": ("gate.css", "text/css; charset=utf-8"),
}
POLICY = (
    "Connection: close\r\nCache-Control: no-store\r\n"
    "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"
    "Cross-Origin-Resource-Policy: same-origin\r\nX-Frame-Options: DENY\r\n"
    "Content-Security-Policy: default-src 'self'; img-src 'self' blob: data:; "
    "media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; "
    "object-src 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'\r\n"
)


PORTABLE_POLICY = POLICY.replace(
    "default-src 'self';", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https:;").replace(
    "frame-src 'none'", "frame-src blob:")
portable = Path(__file__).resolve().parent / "portable"
if not portable.exists():
    portable = portable.parent.parent / "portable"


# A secret 256-bit capability in the request body, never in URLs or logs.
# The same capability authorizes read, write and deletion.
def dispatch(payload):
    if not isinstance(payload, dict) or set(payload) != {"action", "id", "box"}:
        return 400, b""
    action, key, box = (payload[k] for k in ("action", "id", "box"))
    if not all(isinstance(v, str) for v in (action, key, box)):
        return 400, b""
    if not re.fullmatch("[0-9a-f]{64}", key) or action not in ("open", "save", "forget"):
        return 400, b""
    if action == "save":
        if not re.fullmatch("[a-zA-Z0-9+/]{64,8192}={0,2}", box):
            return 400, b""
    elif box:
        return 400, b""
    digest = hashlib.sha256(bytes.fromhex(key)).digest()
    root = Path(os.environ.get("GUUU_PROFILE_DIR", Path.home()/".local/share/guuu-gateway"))
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
        return 503, b""
    db = sqlite3.connect(root / "profiles.sqlite3", timeout=3)
    try:
        db.execute("PRAGMA secure_delete=ON")
        db.execute("CREATE TABLE IF NOT EXISTS boxes (id BLOB PRIMARY KEY, box TEXT, created INTEGER)")
        if action == "open":
            row = db.execute("SELECT box FROM boxes WHERE id=?", (digest,)).fetchone()
            return (200, row[0].encode("ascii")) if row else (404, b"")
        with db:
            db.execute("BEGIN IMMEDIATE")
            if action == "forget":
                db.execute("DELETE FROM boxes WHERE id=?", (digest,))
            elif not db.execute("UPDATE boxes SET box=? WHERE id=?", (box, digest)).rowcount:
                now = int(time.time())
                total, recent = db.execute("SELECT count(*),sum(created>?) FROM boxes", (now-3600,)).fetchone()
                if total >= 4096 or (recent or 0) >= 128:
                    return 429, b""
                db.execute("INSERT INTO boxes VALUES (?,?,?)", (digest, box, now))
        return 200, b""
    except sqlite3.Error:
        return 503, b""
    finally:
        db.close()


def route():
    runtime = os.environ.get("XDG_RUNTIME_DIR", "")
    if not os.path.isabs(runtime):
        raise ValueError
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
    directory = os.open(os.path.join(runtime, "guuu-gateway"), flags | os.O_DIRECTORY)
    try:
        info = os.fstat(directory)
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError
        fd = os.open("route", flags | os.O_NONBLOCK, dir_fd=directory)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
                raise ValueError
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                pass
            else:
                raise ValueError
            line = os.read(fd, 128).decode("ascii")
        finally:
            os.close(fd)
    finally:
        os.close(directory)
    match = re.fullmatch(r"([1-9][0-9]{0,4}) ([0-9a-f]{64})\n?", line)
    if not match or int(match[1]) > 65535:
        raise ValueError
    return int(match[1]), match[2]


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

    def request_once(self):
        deadline = time.monotonic() + 15
        line = self.rfile.readline(2049)
        match = re.fullmatch(rb"(GET|HEAD|POST) (/[!-~]*) HTTP/1\.[01]\r\n", line)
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
        origin = headers.get("origin")
        if headers.get("host") != "guuu.fr" or headers.get("x-forwarded-proto") != "https":
            return self.reply(403)
        if path == "/portable/profile" and method == "POST":
            if origin not in ("https://guuu.fr", "https://appassets.androidplatform.net") and not re.fullmatch(
                    r"http://127[.]0[.]0[.]1:[0-9]{1,5}", origin or ""):
                return self.reply(403)
            length = headers.get("content-length", "")
            if not re.fullmatch("[0-9]{1,4}", length) or not headers.get("content-type","").startswith("text/plain"):
                return self.reply(400)
            data = self.rfile.read(int(length))
            if len(data) != int(length):
                return self.reply(400)
            status, result = dispatch(json.loads(data.decode("utf8")))
            self.reply(status, len(result), "text/plain", f"Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n")
            self.wfile.write(result)
            return
        if (method == "POST" or origin is not None) and origin != "https://guuu.fr":
            return self.reply(403)
        if path.startswith("/portable/") and method in ("GET", "HEAD"):
            name = path[10:] or "index.html"
            if not re.fullmatch(r"[a-zA-Z0-9_-]+[.](js|css)|index[.]html", name):
                return self.reply(404)
            target = portable / name
            if target.is_symlink() or not target.is_file():
                return self.reply(404)
            mime = {".html":"text/html", ".js":"text/javascript", ".css":"text/css"}[target.suffix]
            data = target.read_bytes()
            self.reply(200, len(data), mime+"; charset=utf-8", policy=PORTABLE_POLICY)
            if method == "GET":
                self.wfile.write(data)
            return
        outgoing = {}
        body = None
        length = headers.get("content-length", "0")
        media = re.fullmatch(r"/media/[a-f0-9]{64}", path)
        if method == "POST":
            if not re.fullmatch(r"/api/[a-z0-9_]+", path):
                return self.reply(404)
            auth = headers.get("authorization", "")
            if not re.fullmatch(r"Bearer [a-f0-9]{64}", auth):
                return self.reply(403)
            if "range" in headers or not re.fullmatch(
                r"application/json(?:; *charset=utf-8)?", headers.get("content-type", ""), re.I
            ):
                return self.reply(415)
            if not re.fullmatch(r"[0-9]{1,10}", length):
                return self.reply(400)
            if int(length) > 1 << 20:
                return self.reply(413)
            body = self.rfile.read(int(length))
            if len(body) != int(length) or not isinstance(json.loads(body.decode("utf8")), dict):
                return self.reply(400)
            outgoing.update({"Authorization": auth, "Content-Type": "application/json"})
        elif length != "0":
            return self.reply(400)
        elif path in STATIC:
            name, mime = STATIC[path]
            data = Path(__file__).with_name(name).read_bytes()
            self.reply(200, len(data), mime)
            if method == "GET":
                self.wfile.write(data)
            return
        elif path == "/client":
            if not re.fullmatch(r"Bearer [a-f0-9]{64}", headers.get("authorization", "")):
                return self.reply(403)
            path = "/"
        elif media:
            if "range" in headers:
                if not re.fullmatch(r"bytes=(?:[0-9]{1,20}-[0-9]{0,20}|-[0-9]{1,20})", headers["range"]):
                    return self.reply(416)
                outgoing["Range"] = headers["range"]
        elif not re.fullmatch(r"/assets/[A-Za-z0-9_-]+\.(?:js|css|woff2)", path):
            return self.reply(404)
        try:
            port, secret = route()
        except (OSError, ValueError):
            return self.reply(503)
        host = f"127.0.0.1:{port}"
        outgoing.update({"Host": host, "Origin": "http://" + host,
                         "X-Guuu-Relay": secret, "Connection": "close"})
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        try:
            conn.connect()
            # Le port a pu être réattribué entre la lecture et la connexion.
            # Vérifier le verrou avant d’émettre les en-têtes sur cette socket.
            try:
                if route() != (port, secret):
                    return self.reply(503)
            except (OSError, ValueError):
                return self.reply(503)
            conn.request(method, path, body, outgoing)
            response = conn.getresponse()
            size = response.getheader("Content-Length", "")
            mime = response.getheader("Content-Type", "application/octet-stream")
            if (response.status not in {200, 206, 400, 401, 403, 404, 405, 413, 415, 416, 422, 429, 500, 503}
                    or response.getheader("Transfer-Encoding") is not None
                    or response.getheader("Content-Encoding") is not None
                    or not re.fullmatch(r"[0-9]{1,16}", size)
                    or int(size) > (50 << 30 if media else 256 << 20)
                    or not re.fullmatch(r"[A-Za-z0-9.+/-]+(?:; *charset=utf-8)?", mime, re.I)):
                return self.reply(502)
            extra = ""
            if media:
                extra = "Accept-Ranges: bytes\r\n"
                span = response.getheader("Content-Range")
                if span is not None:
                    if not re.fullmatch(r"bytes (?:[0-9]+-[0-9]+|\*)/[0-9]+", span):
                        return self.reply(502)
                    extra += f"Content-Range: {span}\r\n"
            self.reply(response.status, int(size), mime, extra)
            left = int(size) if method != "HEAD" else 0
            while left:
                chunk = response.read(min(65536, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)
        finally:
            conn.close()


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True
    slots = threading.BoundedSemaphore(16)

    proxy_pair = None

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
        if pair := os.getenv("GUUU_PROXY_PAIR"):
            peer, local = pair.split(",")
            server.proxy_pair = (str(ipaddress.IPv4Address(peer)), str(ipaddress.IPv4Address(local)))
        if not args.port:
            print(server.server_address[1], flush=True)
        server.serve_forever()
