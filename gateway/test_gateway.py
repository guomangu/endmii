"""Loopback HTTP tests only. No user credentials, storage provider or external network."""
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from guuu import Handler, Server, portable


class Gateway(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        env = patch.dict(os.environ, GUUU_PROFILE_DIR=str(self.root))
        env.start()
        self.addCleanup(env.stop)
        self.server = Server(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": .025},
                         daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, path, body=None, origin="https://guuu.fr"):
        headers = {"Host": "guuu.fr", "Origin": origin, "X-Forwarded-Proto": "https",
                   "Content-Type": "text/plain"}
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            connection.request("POST" if body else "GET", path, body, headers)
            reply = connection.getresponse()
            self.assertEqual(reply.getheader("Cache-Control"), "no-store")
            return reply.status, reply.read()
        finally:
            connection.close()

    def test_assets_and_private_routes(self):
        for file in portable.iterdir():
            if file.suffix in (".html", ".js", ".css"):
                self.assertEqual(self.call("/portable/"+file.name), (200, file.read_bytes()))
        self.assertEqual(self.call("/portable/"), (200, (portable/"index.html").read_bytes()))
        for path in ("../guuu.py", "tests/form.mjs", "profiles.sqlite3", "%2e%2e/app.js"):
            self.assertEqual(self.call("/portable/"+path)[0], 404)
        self.assertEqual(self.call("/client")[0], 403)
        self.assertEqual(self.call("/api/portable_part", "{}")[0], 403)

    def test_pair(self):
        sock = Mock()
        sock.getsockname.return_value = ("192.0.2.4", 8888)
        client = ("192.0.2.1", 1234)
        self.assertFalse(self.server.verify_request(sock, client))
        self.server.proxy_pair = ("192.0.2.1", "192.0.2.4")
        self.assertTrue(self.server.verify_request(sock, client))
        self.assertFalse(self.server.verify_request(sock, ("192.0.2.2", 1234)))
        sock.getsockname.return_value = ("192.0.2.3", 8888)
        self.assertFalse(self.server.verify_request(sock, client))

    def test_profile(self):
        token = os.urandom(32)
        box = base64.b64encode(os.urandom(128)).decode()
        def send(action, value="", origin="https://guuu.fr", key=token):
            data = json.dumps(dict(id=key.hex(), box=value, action=action))
            return self.call("/portable/profile", data, origin)
        self.assertEqual(send("save", box, "https://example.org")[0], 403)
        self.assertEqual(send("save", "bad")[0], 400)
        self.assertEqual(send("open")[0], 404)
        self.assertEqual(send("save", box)[0], 200)
        self.assertEqual(send("open", key=os.urandom(32))[0], 404)
        for origin in ("https://appassets.androidplatform.net", "http://127.0.0.1:50000"):
            self.assertEqual(send("open", origin=origin), (200, box.encode()))
        db = (self.root/"profiles.sqlite3").read_bytes()
        self.assertNotIn(token.hex().encode(), db)
        self.assertIn(hashlib.sha256(token).digest(), db)
        self.assertEqual(send("forget")[0], 200)
        self.assertEqual(send("open")[0], 404)


if __name__ == "__main__":
    unittest.main()
