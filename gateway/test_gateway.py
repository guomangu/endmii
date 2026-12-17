"""Vérification locale du site et du dépôt de liens opaques."""
import http.client
from io import BytesIO
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile
import time
from unittest.mock import patch
from guuu import Server, Handler, Links, LINK, READ, REVOKE

class Static(unittest.TestCase):
    def test_worker(self):
        def headers(path, worker=False):
            marker = "Service-Worker: script\r\n" if worker else ""
            request = f"HEAD {path} HTTP/1.1\r\nHost: guuu.fr\r\nX-Forwarded-Proto: https\r\n{marker}\r\n"
            h = Handler.__new__(Handler)
            h.rfile, h.wfile = BytesIO(request.encode()), BytesIO()
            h.request_once()
            return h.wfile.getvalue().decode("ascii")

        page = headers("/portable/")
        self.assertIn("worker-src 'self'", page)
        self.assertIn("media-src 'self' blob:", page)
        self.assertIn("worker-src 'none'", headers("/"))
        self.assertIn("200 OK", headers("/portable/media-range.js"))
        sw = headers("/portable/media-sw.js", True)
        self.assertIn("200 OK", sw)
        self.assertIn("Content-Type: text/javascript", sw)
        self.assertIn("connect-src 'none'", sw)
        self.assertIn("Cache-Control: no-store", sw)
        self.assertIn("403 Forbidden", headers("/portable/app.js", True))
        self.assertIn("404 Not Found", headers("/portable/__media/" + "a"*64))

    def test_routes(self):
        with Server(('127.0.0.1',0),Handler) as server:
            task=threading.Thread(target=server.serve_forever,daemon=True)
            task.start()
            try:
                for method,path,status in [
                    ('GET','/',302),('GET','/portable/',200),('HEAD','/portable/app.js',200),
                    ('GET','/portable/../guuu.py',404),('GET','/api/ping',404),
                    ('POST','/portable/profile',405),('POST','/api/end',405)]:
                    with self.subTest(path=path):
                        c=http.client.HTTPConnection(*server.server_address,timeout=3)
                        c.request(method,path,headers={'Host':'guuu.fr','X-Forwarded-Proto':'https'})
                        r=c.getresponse()
                        self.assertEqual(r.status,status)
                        if status==302:self.assertEqual(r.getheader('Location'),'/portable/')
                        r.read()
                        c.close()
            finally:
                server.shutdown()
                task.join()


class LinkAPI(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        server = self.server = Server(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        server.links = Links(self.temp.name)
        task = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
        task.start()
        self.addCleanup(task.join)
        self.addCleanup(server.shutdown)

    def call(self, path, body=None, origin="https://guuu.fr", method="POST", **headers):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        fields = {"Host": "guuu.fr", "X-Forwarded-Proto": "https", "Content-Type": "application/json"}
        if origin is not None:
            fields["Origin"] = origin
        try:
            conn.request(method, path, json.dumps(body) if isinstance(body, dict) else body, {**fields, **headers})
            response = conn.getresponse()
            data = response.read()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return response.status, json.loads(data) if data else {}, dict(response.getheaders())
        finally:
            conn.close()

    def create(self, once=False):
        status, item, _ = self.call(LINK, {"box": "YWJj", "ttl": 604800, "once": once})
        self.assertEqual(status, 200)
        self.assertEqual(set(item), {"id", "token", "readKey"})
        self.assertEqual(len(set(item.values())), 3)
        for key in item.values():
            self.assertRegex(key, "^[0-9a-f]{64}$")
        return {"id": item["id"], "readKey": item["readKey"]}, {"id": item["id"], "token": item["token"]}

    def test_origins_and_redirect(self):
        for origin in ["https://guuu.fr", "http://127.0.0.1:49152", "https://appassets.androidplatform.net"]:
            status, _, headers = self.call(LINK, method="OPTIONS", origin=origin, **{
                "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})
            self.assertEqual(status, 204)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
            self.assertNotIn("Access-Control-Allow-Credentials", headers)
        for origin in [None, "null", "https://guuu.fr.other.invalid", "http://127.0.0.1:65536",
                       "http://127.0.0.1:0", "https://guuu.fr/"]:
            self.assertEqual(self.call(LINK, {}, origin)[0], 403)
        self.assertEqual(self.call("/s/", method="GET")[2]["Location"], "/portable/")
        self.assertEqual(self.call(LINK, method="GET")[0], 404)

    def test_revoke_and_hashes(self):
        read, revoke = self.create()
        db = self.server.links.path
        self.assertEqual(db.stat().st_mode & 0o777, 0o600)
        for secret in [read["readKey"], revoke["token"]]:
            self.assertNotIn(secret.encode(), db.read_bytes())
        self.assertEqual(self.call(READ, {**read, "readKey": revoke["token"]})[0], 404)
        self.assertEqual(self.call(REVOKE, {**revoke, "token": read["readKey"]})[0], 404)
        for _ in range(2):
            self.assertEqual(self.call(READ, read)[:2], (200, {"box": "YWJj"}))
        self.assertEqual(self.call(REVOKE, revoke)[:2], (200, {"ok": True}))
        self.assertEqual(self.call(READ, read)[0], 404)
        self.assertEqual(self.call(REVOKE, revoke)[0], 404)

    def test_confirm_once(self):
        read, _ = self.create(True)
        self.assertEqual(self.call(READ, read)[:2], (409, {}))
        self.assertEqual(self.call(READ, {**read, "confirm": 1})[0], 400)
        self.assertEqual(self.call(READ, {**read, "confirm": False})[0], 409)
        barrier = threading.Barrier(2)
        def consume(_):
            barrier.wait(timeout=2)
            return self.call(READ, {**read, "confirm": True})[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(consume, range(2))), [200, 404])

    def test_expiry_and_limits(self):
        valid = {"box": "YWJj", "ttl": 60, "once": False}
        for change in [{"ttl": True}, {"ttl": 0}, {"ttl": 604801}, {"once": 0}, {"box": "a"},
                       {"box": "YQ=="}, {"box": []}, {"box": "a+b/"}, {"extra": "x"}]:
            self.assertEqual(self.call(LINK, {**valid, **change})[0], 400)
        self.assertEqual(self.call(LINK, '{"box":"YQ","box":"Yg","ttl":1,"once":true}')[0], 400)
        self.assertEqual(self.call(LINK, valid, **{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.call(READ, b"x"*1025)[0], 413)
        read, _ = self.create()
        with patch("guuu.MAX_BYTES", 4):
            self.assertEqual(self.call(LINK, valid)[0], 429)
        with patch("guuu.MAX_ROWS", 1):
            self.assertEqual(self.call(LINK, valid)[0], 429)
        with patch("guuu.time.time", return_value=time.time()+604801):
            self.assertEqual(self.call(READ, read)[0], 404)
            self.server.links.next_cleanup = 0
            self.server.links.cleanup()
        self.assertEqual(self.call(READ, read)[0], 404)
        for _ in range(240):
            self.server.links.allow(False)
        self.assertEqual(self.call(READ, read)[0], 429)

    def test_maximum_box(self):
        value = {"box": "x"*4194304, "ttl": 1, "once": False}
        self.assertEqual(self.call(LINK, value)[0], 200)
        value["box"] += "xxxx"
        self.assertEqual(self.call(LINK, value)[0], 400)

    def test_unsafe_database(self):
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            (directory/"links.sqlite3").symlink_to(self.server.links.path)
            with self.assertRaises(OSError):
                Links(directory)
            directory.chmod(0o755)
            with self.assertRaises(ValueError):
                Links(directory)
