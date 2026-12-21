"""Exercise the real S3 SDK against an ephemeral loopback-only TLS service."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import secrets
import socket
import ssl
from subprocess import run, DEVNULL
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from unittest.mock import patch
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'gateway'))
from publications import sdk_reader, Error


class SDK(unittest.TestCase):
    def test_rotation(self):
        observed=[]
        payload=secrets.token_bytes(125)
        path='permanent/v1/'+secrets.token_urlsafe(16)+'/'+secrets.token_urlsafe(16)
        class Storage(BaseHTTPRequestHandler):
            def log_message(self,*args):
                pass

            def do_GET(self):
                auth=self.headers.get('Authorization','')
                observed.append((self.path,'/s3/aws4_request' in auth,
                                 'Credential=reader-a/' in auth, 'Credential=reader-b/' in auth))
                self.send_response(200)
                self.send_header('Content-Length',str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        with TemporaryDirectory() as folder, ThreadingHTTPServer(('127.0.0.1',0),Storage) as server:
            cert,key=[str(Path(folder)/f) for f in ('local.pem','local.key')]
            run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1',
                 '-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],stderr=DEVNULL,check=True)
            ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(cert,key)
            server.socket=ctx.wrap_socket(server.socket,server_side=True)
            thread=Thread(target=server.serve_forever,daemon=True)
            thread.start()
            lookup=socket.getaddrinfo
            def local(host,*args,**kwargs):
                self.assertEqual(host,'127.0.0.1')
                return lookup(host,*args,**kwargs)
            try:
                with patch.dict(os.environ,dict(HOME=folder,AWS_CA_BUNDLE=cert,AWS_EC2_METADATA_DISABLED='true'),clear=True), patch.object(socket,'getaddrinfo',local):
                    for alias in ('reader-a','reader-b'):
                        read=sdk_reader('https://127.0.0.1:'+str(server.server_port),'copies','eu-west-1',
                                        dict(access=alias,secret=secrets.token_hex(32)))
                        self.assertEqual(read(path,len(payload)),payload)
                        with self.assertRaises(Error):
                            read(path,len(payload)-1)
            finally:
                server.shutdown()
                thread.join()
        self.assertEqual(observed,[('/copies/'+path,True,True,False)]*2+[('/copies/'+path,True,False,True)]*2)


if __name__=='__main__':
    unittest.main()
