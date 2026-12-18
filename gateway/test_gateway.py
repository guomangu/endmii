"""Vérification locale du site et du dépôt de liens opaques."""
import http.client
import socket
import socketserver
import sys
import sqlite3
from contextlib import closing
import os
from types import SimpleNamespace
from io import BytesIO
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile
import time
from unittest.mock import patch
from guuu import Server, Handler, Links, digest, LINK, READ, UPDATE, REVOKE, PAIR, POLL, ANSWER, ACCEPT, DELIVER, CANCEL

class GatewayCase(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, GUUU_PUBLIC_ORIGIN="https://guuu.fr", GUUU_ALLOWED_ORIGINS="")
        env.start()
        os.environ.pop("GUUU_TCP_MAXSEG", None)
        self.addCleanup(env.stop)


class TcpMaxSeg(GatewayCase):
    def bind_events(self, value, events):
        if value is not None:
            os.environ["GUUU_TCP_MAXSEG"] = value
        server = Server.__new__(Server)
        server.socket = SimpleNamespace(setsockopt=lambda *args: events.append(args))
        with patch.object(socketserver.TCPServer, "server_bind", lambda self: events.append("bind")):
            server.server_bind()

    def test_default(self):
        events = []
        self.bind_events(None, events)
        self.assertEqual(events, ["bind"])

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux TCP_MAXSEG")
    def test_bounds_and_order(self):
        for value in (88, 1200, 32767):
            with self.subTest(value=value):
                events = []
                self.bind_events(str(value), events)
                self.assertEqual(events, [(socket.IPPROTO_TCP, socket.TCP_MAXSEG, value), "bind"])

    def test_invalid_before_bind(self):
        for value in ("", " ", "0", "87", "32768", "01200", "088", "+1200", "-1200",
                      "1200 ", " 1200", "1200\n", "1_200", "12.0", "１２３４", "١٢٠٠", "9"*5000):
            with self.subTest(value=value[:32]):
                events = []
                with self.assertRaisesRegex(ValueError, "GUUU_TCP_MAXSEG"):
                    self.bind_events(value, events)
                self.assertFalse(events)

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux TCP_MAXSEG")
    def test_loopback_listener(self):
        os.environ["GUUU_TCP_MAXSEG"] = "1200"
        with Server(("127.0.0.1", 0), Handler) as server:
            self.assertEqual(server.socket.getsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG), 1200)


class Static(GatewayCase):
    def test_compressed_portable_assets(self):
        import gzip

        def read(method, encoding, path="/portable/app.js"):
            request = (f"{method} {path} HTTP/1.1\r\nHost: guuu.fr\r\nX-Forwarded-Proto: https\r\n"
                       f"Accept-Encoding: {encoding}\r\n\r\n")
            handler = Handler.__new__(Handler)
            handler.server = SimpleNamespace(public_host="guuu.fr")
            handler.rfile, handler.wfile = BytesIO(request.encode()), BytesIO()
            handler.request_once()
            return handler.wfile.getvalue().split(b"\r\n\r\n", 1)

        plain, original = read("GET", "gzip;q=0, br")
        self.assertNotIn(b"Content-Encoding", plain)
        for offer in ("br, GZip", "gzip;q=0.5"):
            head, body = read("GET", offer)
            self.assertIn(b"Content-Encoding: gzip", head)
            self.assertIn(b"Cache-Control: no-store", head)
            self.assertIn(b"Vary: Accept-Encoding", head)
            self.assertIn(f"Content-Length: {len(body)}".encode(), head)
            self.assertEqual(gzip.decompress(body), original)
            self.assertLess(len(body), len(original))
            self.assertEqual(read("HEAD", offer), [head, b""])
        for path in ("/portable/guuu-192.png", "/portable/links", "/portable/nope.js"):
            self.assertNotIn(b"Content-Encoding", read("GET", "gzip", path)[0])

    def test_worker(self):
        def headers(path, worker=False):
            marker = "Service-Worker: script\r\n" if worker else ""
            request = f"HEAD {path} HTTP/1.1\r\nHost: guuu.fr\r\nX-Forwarded-Proto: https\r\n{marker}\r\n"
            h = Handler.__new__(Handler)
            h.server = SimpleNamespace(public_host="guuu.fr")
            h.rfile, h.wfile = BytesIO(request.encode()), BytesIO()
            h.request_once()
            return h.wfile.getvalue().decode("ascii")

        page = headers("/portable/")
        for response in (page, headers("/"), headers("/portable/index.html")):
            self.assertIn("\r\nPermissions-Policy: microphone=()\r\n", response)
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

    def test_web_install(self):
        def get(name):
            h = Handler.__new__(Handler)
            h.server = SimpleNamespace(public_host="guuu.fr")
            h.rfile = BytesIO(f"GET /portable/{name} HTTP/1.1\r\nHost: guuu.fr\r\nX-Forwarded-Proto: https\r\n\r\n".encode())
            h.wfile = BytesIO()
            h.request_once()
            return h.wfile.getvalue().split(b"\r\n\r\n", 1)

        headers, body = get("manifest.webmanifest")
        self.assertIn(b"Content-Type: application/manifest+json", headers)
        manifest = json.loads(body)
        for key in ("id", "scope", "start_url"):
            self.assertEqual(manifest[key], "./")
        self.assertEqual(manifest["display"], "standalone")
        self.assertEqual({i["sizes"] for i in manifest["icons"]}, {"192x192", "512x512"})
        for icon in manifest["icons"]:
            headers, data = get(icon["src"].removeprefix("./"))
            self.assertIn(b"Content-Type: image/png", headers)
            self.assertTrue(data.startswith(b"\x89PNG"))
            self.assertEqual(icon["sizes"], "x".join(str(int.from_bytes(data[i:i+4],"big")) for i in (16,20)))
        self.assertIn(b"404 Not Found", get("guuu-999.png")[0])

    def test_landing(self):
        def request(path, method="GET", extra=""):
            h = Handler.__new__(Handler)
            h.server = SimpleNamespace(public_host="guuu.fr")
            h.rfile = BytesIO(f"{method} {path} HTTP/1.1\r\nHost: guuu.fr\r\nX-Forwarded-Proto: https\r\n{extra}\r\n".encode() + (b"{}" if method=="POST" else b""))
            h.wfile = BytesIO()
            h.request_once()
            return h.wfile.getvalue()
        root = request("/")
        self.assertNotIn(b"Location:", root)
        self.assertNotIn(b"Clear-Site-Data", root)
        self.assertIn(b'href="/portable/index.html"', root)
        self.assertIn(b'href="/portable/style.css"', root)
        self.assertEqual(root.count(b"/portable/entry.js"), 1)
        self.assertIn(b"location.replace('/portable/index.html' + location.hash)", request("/portable/entry.js"))
        self.assertNotIn(b"entry.js", request("/portable/index.html"))
        self.assertIn(b"diagnostic.js", request("/portable/diagnostic.html"))
        self.assertNotIn(b"Clear-Site-Data", request("/portable/diagnostic.js"))
        url = "/portable/diagnostic/cache"
        hdr = "X-GUUU-Action: clear-cache\r\nContent-Length: 2\r\n"
        self.assertNotIn(b"Clear-Site-Data", request(url))
        self.assertIn(b"403 Forbidden", request(url, "POST", hdr))
        self.assertIn(b"403 Forbidden", request(url, "POST", hdr+"Origin: https://example.org\r\n"))
        self.assertIn(b'Clear-Site-Data: "cache"\r\n', request(url, "POST", hdr+"Origin: https://guuu.fr\r\n"))

    def test_routes(self):
        with Server(('127.0.0.1',0),Handler) as server:
            task=threading.Thread(target=server.serve_forever,daemon=True)
            task.start()
            try:
                for method,path,status in [
                    ('GET','/',200),('HEAD','/',200),('GET','/portable/index.html',200),
                    ('GET','/portable',302),('GET','/s/',302),('GET','/portable/',200),('HEAD','/portable/app.js',200),
                    ('GET','/portable/../guuu.py',404),('GET','/api/ping',404),
                    ('POST','/portable/profile',405),('POST','/api/end',405)]:
                    with self.subTest(path=path):
                        c=http.client.HTTPConnection(*server.server_address,timeout=3)
                        c.request(method,path,headers={'Host':'guuu.fr','X-Forwarded-Proto':'https'})
                        r=c.getresponse()
                        self.assertEqual(r.status,status)
                        if status==302:
                            self.assertEqual(r.getheader('Location'),'/portable/')
                            self.assertEqual(r.getheader('Cache-Control'),'no-store')
                            self.assertIn('text/html',r.getheader('Content-Type'))
                        r.read()
                        c.close()
            finally:
                server.shutdown()
                task.join()


class LinkAPI(GatewayCase):
    def setUp(self):
        super().setUp()
        self.start_server()

    def start_server(self):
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

    def test_android_association(self):
        path = "/.well-known/assetlinks.json"
        status, statements, headers = self.call(path, method="GET", origin=None)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(statements, [{
            "relation": ["delegate_permission/common.handle_all_urls"],
            "target": {"namespace": "android_app", "package_name": "app.guuu.android",
                       "sha256_cert_fingerprints": ["DB:FD:BE:46:07:2F:7B:C4:85:30:C2:E1:D1:D7:B8:12:8E:8E:AB:5B:C0:B2:03:52:BA:8A:A2:9F:7B:43:BD:7B"]},
        }])
        self.assertEqual(self.call(path, method="HEAD"), (200, {}, headers))
        self.assertEqual(self.call(path)[0], 405)
        self.assertEqual(self.call(path + "?x", method="GET")[0], 404)

    def test_custom_domain(self):
        custom = "https://links.example.org"
        host = "links.example.org"
        payload = {"box": "YWJj", "ttl": 120, "once": False}
        with patch.dict(os.environ, GUUU_PUBLIC_ORIGIN="https://Links.Example.org/"):
            self.start_server()
        self.assertEqual(self.call("/.well-known/assetlinks.json", method="GET", Host=host)[0], 404)
        self.assertEqual(self.call(LINK, payload, custom)[0], 403)
        self.assertEqual(self.call(LINK, payload, Host=host)[0], 403)
        for origin in [custom, "https://appassets.androidplatform.net", "http://127.0.0.1:1234"]:
            status, _, headers = self.call(LINK, payload, origin, Host=host)
            self.assertEqual(status, 200)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
        self.assertEqual(self.call("/s/", method="GET", Host=host)[2]["Location"], "/portable/")
        self.assertEqual(self.call("/portable/", method="HEAD")[0], 403)
        self.assertEqual(self.call("/portable/", method="HEAD", Host=host)[0], 200)
        with patch.dict(os.environ, GUUU_PUBLIC_ORIGIN=custom,
                        GUUU_ALLOWED_ORIGINS="https://guuu.fr, https://client.example.org"):
            self.start_server()
        for origin in ("https://guuu.fr", "https://client.example.org", custom):
            status, _, headers = self.call(LINK, origin=origin, Host=host, method="OPTIONS", **{
                "Access-Control-Request-Method": "POST"})
            self.assertEqual(status, 204)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
        self.assertEqual(self.call(LINK, payload, "https://other.example.org", Host=host)[0], 403)
        self.assertEqual(self.call(LINK, payload, custom, Host="client.example.org")[0], 403)

    def test_invalid_configuration(self):
        for value in ["*", "http://example.org", "https://a.example.org:443", "https://a.example.org//",
                      "https://appassets.androidplatform.net", "https://sub.appassets.androidplatform.net",
                      "https://demo.local", "https://localhost", "https://127.0.0.1", "https://[::1]",
                      "https://a.lan", "https://a.onion", "https://a.example.org#x", "https://a.example.org?x",
                      "https://a.example.org/path", "https://login@example.org", "https://é.example.org",
                      "https://-demo.example.org", "https://a..org", "https://a.example.org."]:
            for name in ("GUUU_PUBLIC_ORIGIN", "GUUU_ALLOWED_ORIGINS"):
                with self.subTest(value=value, variable=name), patch.dict(os.environ, {name: value}):
                    with self.assertRaises(ValueError):
                        Server(("127.0.0.1", 0), Handler, bind_and_activate=False)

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
            status, item, _ = self.call(READ, read)
            self.assertEqual((status, item["box"], item["version"]), (200, "YWJj", 1))
            self.assertGreater(item["expires"], time.time()*1000)
        self.assertEqual(self.call(REVOKE, revoke)[:2], (200, {"ok": True}))
        self.assertEqual(self.call(READ, read)[0], 404)
        self.assertEqual(self.call(REVOKE, revoke)[0], 404)

    def test_migrate_active_links(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "links.sqlite3"
            path.touch(mode=0o600)
            expiry = int(time.time()) + 120
            with closing(sqlite3.connect(path)) as db:
                db.execute("CREATE TABLE links(id TEXT PRIMARY KEY, read_hash BLOB NOT NULL, "
                           "revoke_hash BLOB NOT NULL, expires REAL NOT NULL, once_only INTEGER NOT NULL, "
                           "box BLOB NOT NULL)")
                db.execute("INSERT INTO links VALUES (?,?,?,?,?,?)",
                           ("1"*64, digest("2"*64), digest("3"*64), expiry, 0, b"YWJj"))
                db.commit()
            read = {"id": "1"*64, "readKey": "2"*64}
            links = Links(root)
            self.assertEqual(links.execute(READ, read), (200, {"box": "YWJj", "version": 1, "expires": expiry*1000}))
            self.assertEqual(links.execute(UPDATE, {"id": "1"*64, "token": "3"*64, "box": "YQ", "version": 1}),
                             (200, {"ok": True, "version": 2, "expires": expiry*1000}))
            self.assertEqual(Links(root).execute(READ, read), (200, {"box": "YQ", "version": 2, "expires": expiry*1000}))

    def test_update_compare_and_swap(self):
        read, revoke = self.create()
        expiry = self.call(READ, read)[1]["expires"]
        barrier = threading.Barrier(2)
        def publish(box):
            barrier.wait(timeout=2)
            return self.call(UPDATE, {**revoke, "box": box, "version": 1})[:2]
        boxes = ("YQ", "Yg")
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(publish, boxes))
        self.assertCountEqual(outcomes, [(409, {}), (200, {"ok": True, "version": 2, "expires": expiry})])
        winner = boxes[outcomes.index((409, {})) ^ 1]
        self.assertEqual(self.call(READ, read)[1], {"box": winner, "version": 2, "expires": expiry})
        update = {**revoke, "box": "Yw", "version": 2}
        with ThreadPoolExecutor(max_workers=2) as pool:
            task = pool.submit(self.call, UPDATE, update)
            self.assertEqual(self.call(REVOKE, revoke)[0], 200)
            self.assertIn(task.result()[0], (200, 404))
        self.assertEqual(self.call(UPDATE, update)[0], 404)
        self.assertEqual(self.call(READ, read)[0], 404)

    def test_update_guards(self):
        once, token = self.create(True)
        self.assertEqual(self.call(UPDATE, {**token, "box": "YQ", "version": 1})[0], 409)
        self.assertEqual(self.call(READ, {**once, "confirm": True})[1]["box"], "YWJj")
        read, revoke = self.create()
        update = {**revoke, "box": "YQ", "version": 1}
        for change in [{"version": v} for v in (0, True, 1.0, "1", 2**53)] + [{"box": "a"}, {"ttl": 1}]:
            self.assertEqual(self.call(UPDATE, {**update, **change})[0], 400)
        self.assertEqual(self.call(UPDATE, update, origin="https://other.example.org")[0], 403)
        self.assertEqual(self.call(UPDATE, {**update, "token": read["readKey"]})[0], 404)
        with patch("guuu.time.time", return_value=time.time()+604801):
            self.assertEqual(self.call(UPDATE, update)[0], 404)
        self.create()
        with patch("guuu.MAX_BYTES", 6):
            self.assertEqual(self.call(UPDATE, {**update, "box": "YWJj"})[0], 429)
            self.assertEqual(self.call(UPDATE, update)[0], 200)
        for _ in range(60):
            self.server.links.allow(True)
        self.assertEqual(self.call(UPDATE, {**update, "version": 2})[0], 429)
        self.assertEqual(self.call(READ, read)[1]["version"], 2)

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

    def test_permanent(self):
        payload = {"box": "YWJj", "ttl": None, "once": False}
        self.assertEqual(self.call(LINK, {**payload, "once": True})[0], 400)
        status, item, _ = self.call(LINK, payload)
        self.assertEqual(status, 200)
        read = {"id": item["id"], "readKey": item["readKey"]}
        owner = {"id": item["id"], "token": item["token"]}
        with patch("guuu.PERMANENT_ROWS", 1):
            self.assertEqual(self.call(LINK, payload)[0], 429)
            self.assertEqual(self.call(LINK, {**payload, "ttl": 1})[0], 200)
        with patch("guuu.PERMANENT_BYTES", 3):
            self.assertEqual(self.call(UPDATE, {**owner, "version": 1, "box": "YWJj"})[0], 429)
        with patch("guuu.time.time", return_value=time.time()+365*86400):
            self.assertEqual(self.call(READ, read)[1]["expires"], 8640000000000000)
            self.assertEqual(self.call(UPDATE, {**owner, "version": 1, "box": "YQ"})[0], 200)
            self.assertEqual(self.call(REVOKE, owner)[0], 200)
            self.assertEqual(self.call(READ, read)[0], 404)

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

    def pairing(self):
        status, pair, _ = self.call(PAIR, {"offer": "YWJj"})
        self.assertEqual(status, 200)
        self.assertEqual(set(pair), {"id", "sender", "receiver"})
        self.assertEqual(len(set(pair.values())), 3)
        contents = self.server.links.path.read_bytes()
        for value in pair.values():
            self.assertRegex(value, "^[0-9a-f]{64}$")
            self.assertNotIn(value.encode(), contents)
        return tuple({"id": pair["id"], "key": pair[role]} for role in ("sender", "receiver"))

    def test_pair_custom_domain_and_return_to_default(self):
        host = "links.example.org"
        custom = "https://" + host
        web = "https://client.example.org"
        android = "https://appassets.androidplatform.net"
        desktop = "http://127.0.0.1:49152"
        with patch.dict(os.environ, GUUU_PUBLIC_ORIGIN=custom, GUUU_ALLOWED_ORIGINS=web):
            self.start_server()

        def post(path, body, origin):
            code, result, headers = self.call(path, body, origin, Host=host)
            self.assertEqual(headers.get("Access-Control-Allow-Origin"), origin)
            self.assertEqual(headers.get("Vary"), "Origin")
            self.assertNotIn("Access-Control-Allow-Credentials", headers)
            self.assertEqual(code, 200)
            return result

        for origin in [custom, web, desktop, android]:
            for path in [PAIR, POLL, ANSWER, ACCEPT, DELIVER, CANCEL]:
                code, _, headers = self.call(path, origin=origin, method="OPTIONS", Host=host, **{
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type"})
                self.assertEqual(code, 204)
                self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
                self.assertEqual(headers["Access-Control-Allow-Methods"], "POST")

        for origin in ["https://guuu.fr", "https://client.example.org.evil.org", "null"]:
            code, _, headers = self.call(PAIR, {"offer": "YWJj"}, origin, Host=host)
            self.assertEqual(code, 403)
            self.assertNotIn("Access-Control-Allow-Origin", headers)
        self.assertEqual(self.call(PAIR, {"offer": "YWJj"}, custom)[0], 403)
        self.assertEqual(self.call("/s/", method="GET", Host=host)[2]["Location"], "/portable/")
        policy = self.call("/portable/", method="HEAD", Host=host)[2]["Content-Security-Policy"]
        self.assertIn("connect-src 'self' https:;", policy)

        for source, target in [(web, custom), (desktop, android), (android, desktop)]:
            pair = post(PAIR, {"offer": "YWJj"}, source)
            sender = {"id": pair["id"], "key": pair["sender"]}
            receiver = {"id": pair["id"], "key": pair["receiver"]}
            self.assertEqual(post(POLL, receiver, target), {"offer": "YWJj"})
            post(ANSWER, {**receiver, "box": "ZGVm"}, target)
            post(ACCEPT, {**receiver, "box": "Z2hp"}, target)
            self.assertEqual(post(POLL, sender, source), {"answer": "ZGVm", "accept": "Z2hp"})
            post(DELIVER, {**sender, "box": "MTIz"}, source)
            self.assertEqual(post(POLL, receiver, target), {"box": "MTIz"})
            self.assertEqual(self.call(POLL, receiver, target, Host=host)[0], 404)

        self.start_server()
        self.assertEqual(self.call(PAIR, {"offer": "YWJj"}, custom)[0], 403)
        self.assertEqual(self.call(PAIR, {"offer": "YWJj"}, custom, Host=host)[0], 403)
        self.pairing()

    def test_pair_roles_and_replay(self):
        sender, receiver = self.pairing()
        a, b = {**sender, "box": "ZGVm"}, {**receiver, "box": "Z2hp"}
        self.assertEqual(self.call(POLL, sender)[:2], (200, {}))
        self.assertEqual(self.call(POLL, receiver)[:2], (200, {"offer": "YWJj"}))
        self.assertEqual(self.call(POLL, {**sender, "key": "0"*64})[0], 404)
        for route, fields in [(ANSWER, a), (ACCEPT, b), (DELIVER, a)]:
            self.assertEqual(self.call(route, fields)[0], 409)
        self.assertEqual(self.call(ANSWER, b)[:2], (200, {"ok": True}))
        self.assertEqual(self.call(ANSWER, b)[0], 409)
        self.assertEqual(self.call(POLL, sender)[1], {"answer": "Z2hp"})
        self.assertEqual(self.call(ACCEPT, a)[0], 409)
        self.assertEqual(self.call(DELIVER, a)[0], 409)
        self.assertEqual(self.call(ACCEPT, {**receiver, "box": "MTIz"})[0], 200)
        self.assertEqual(self.call(ACCEPT, b)[0], 409)
        self.assertEqual(self.call(POLL, sender)[1], {"answer": "Z2hp", "accept": "MTIz"})
        self.assertEqual(self.call(DELIVER, b)[0], 409)
        self.assertEqual(self.call(DELIVER, a)[0], 200)
        self.assertEqual(self.call(DELIVER, a)[0], 409)
        barrier = threading.Barrier(2)
        def consume(_):
            barrier.wait(timeout=2)
            return self.call(POLL, receiver)[:2]
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(consume, range(2))), [(200, {"box": "ZGVm"}), (404, {})])
        self.assertEqual(self.call(POLL, sender)[0], 404)

    def test_pair_cancel_expiry_quotas(self):
        for role in (0, 1):
            pair = self.pairing()
            self.assertEqual(self.call(CANCEL, pair[role])[:2], (200, {"ok": True}))
            self.assertEqual(self.call(POLL, pair[1-role])[0], 404)
            self.assertEqual(self.call(CANCEL, pair[role])[0], 404)
        sender, receiver = self.pairing()
        with patch("guuu.PAIR_ROWS", 1):
            self.assertEqual(self.call(PAIR, {"offer": "YWJj"})[0], 429)
        with patch("guuu.time.time", return_value=time.time()+120):
            self.assertEqual(self.call(POLL, receiver)[0], 404)
            self.assertEqual(self.call(CANCEL, sender)[0], 404)
            self.server.links.next_cleanup = 0
            self.server.links.cleanup()
        self.assertEqual(self.call(POLL, sender)[0], 404)
        self.assertEqual(self.call(PAIR, {"offer": "A"*16384})[0], 200)
        self.assertEqual(self.call(PAIR, {"offer": "A"*16388})[0], 400)
        self.assertEqual(self.call(PAIR, {"offer": "AA", "ttl": 123})[0], 400)
        sender, receiver = self.pairing()
        for _ in range(150):
            self.assertEqual(self.server.links.execute(POLL, sender)[0], 200)
        self.assertEqual(self.call(POLL, sender)[0], 429)
        self.assertEqual(self.call(POLL, receiver)[0], 200)
        for _ in range(2400):
            self.server.links.allow_poll()
        self.assertEqual(self.call(POLL, receiver)[0], 429)
        self.assertEqual(self.call(CANCEL, receiver)[0], 200)
