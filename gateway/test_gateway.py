"""Contrôle du site statique, sans service d’identité ni relais de données."""
import http.client
import threading
import unittest
from guuu import Server, Handler

class Static(unittest.TestCase):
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
