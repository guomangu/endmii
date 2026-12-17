#!/usr/bin/env python3
"""Fichiers statiques du client autonome sur guuu.fr. Une requête par connexion."""
import argparse
import http.client
import ipaddress
import os
from pathlib import Path
import re
import socketserver
import threading
import time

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
    "frame-src 'none'", "frame-src blob:").replace("worker-src 'none'", "worker-src 'self'")
MEDIA_SW = "/portable/media-sw.js"
WORKER_POLICY = POLICY.split("Content-Security-Policy:")[0] + (
    "Content-Security-Policy: default-src 'none'; script-src 'none'; connect-src 'none'; worker-src 'none'\r\n"
)
portable = Path(__file__).resolve().parent / "portable"
if not portable.exists():
    portable = portable.parent.parent / "portable"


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
        if headers.get("host") != "guuu.fr" or headers.get("x-forwarded-proto") != "https":
            return self.reply(403)
        if method not in ("GET","HEAD"):
            return self.reply(405)
        if "service-worker" in headers and path != MEDIA_SW:
            return self.reply(403)
        if path in ("/", "/portable"):
            return self.reply(302, extra="Location: /portable/\r\n")
        if path.startswith("/portable/") and method in ("GET", "HEAD"):
            name = path[10:] or "index.html"
            if not re.fullmatch(r"[a-zA-Z0-9_-]+[.](js|css)|index[.]html", name):
                return self.reply(404)
            target = portable / name
            if target.is_symlink() or not target.is_file():
                return self.reply(404)
            mime = {".html":"text/html", ".js":"text/javascript", ".css":"text/css"}[target.suffix]
            data = target.read_bytes()
            self.reply(200, len(data), mime+"; charset=utf-8", policy=WORKER_POLICY if path == MEDIA_SW else PORTABLE_POLICY)
            if method == "GET":
                self.wfile.write(data)
            return
        self.reply(404)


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
