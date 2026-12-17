"""Contrôle du site statique, sans service d’identité ni relais de données."""
import http.client
from io import BytesIO
import threading
import unittest
from guuu import Server, Handler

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
