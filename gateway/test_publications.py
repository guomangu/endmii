import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from publications import Registry, Error, digest, hash_token, serve, Path, time, secrets

def uid():
    return secrets.token_urlsafe(16)


class TestPublication(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name)/'state'
        self.data = {}
        self.now = int(time.time())
        self.owner,self.read,self.manage = [secrets.token_urlsafe(32) for i in range(3)]
        self.pid = uid()
        self.reg = self.start()
        self.reg.call('create',dict(id=self.pid,requestId=uid(),
            readHash=hash_token('read',self.pid,self.read),
            manageHash=hash_token('manage',self.pid,self.manage)),self.owner)

    def start(self):
        return Registry(self.path,lambda k,n:self.data[k],{hash_token('owner','',self.owner)},clock=lambda:self.now)

    def call(self,op,**body):
        return self.reg.call(op,dict(id=self.pid,**body),self.read if op in ('open','object') else self.manage)

    def draft(self,v=0):
        a = self.call('begin',expectedVersion=v,requestId=uid())['attempt']
        oid = uid()
        key = f'permanent/v1/{self.pid}/{oid}'
        data = self.data[key] = secrets.token_bytes(500)
        obj = dict(objectId=oid,size=len(data),digest=digest(data),role='root')
        self.call('catalog',attempt=a,page=0,objects=[obj])
        self.call('catalog',attempt=a,page=0,objects=[obj])
        for _ in range(100):
            result = self.call('verify',attempt=a)
            if result['verified']:
                break
            time.sleep(.01)
        self.assertTrue(result['verified'])
        return dict(attempt=a,expectedVersion=v,rootId=oid,requestId=uid(),catalogDigest=result['catalogDigest'])

    def test_concurrency(self):
        def activate(b):
            try:
                return self.call('commit',**b)['version']
            except Error as exc:
                return exc.status
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sorted(pool.map(activate,[self.draft(),self.draft()])),[1,409])
        self.assertEqual(self.call('open')['version'],1)

    def test_restart_restore(self):
        commit = self.draft()
        self.call('commit',**commit)
        self.now += 365*86400
        self.reg = self.start()
        self.assertEqual(self.call('commit',**commit)['version'],1)
        oid = self.call('open')['rootId']
        self.assertEqual(self.call('object',version=1,objectId=oid),next(iter(self.data.values())))
        with self.assertRaises(Error):
            self.reg.call('status',dict(id=self.pid),self.read)
        with self.assertRaises(Error):
            self.call('object',version=1,objectId=uid())
        backup = self.path/'old'
        self.reg.backup(backup)
        revoke = uid()
        self.call('revoke',requestId=revoke)
        self.assertTrue(self.call('revoke',requestId=revoke)['revoked'])
        with self.assertRaises(Error):
            self.call('open')
        backup.replace(self.reg.db)
        with self.assertRaises(Error):
            self.start()

    def test_expire(self):
        b = self.draft()
        self.now += 86401
        with self.assertRaises(Error):
            self.call('commit',**b)

    def test_server(self):
        with serve(self.reg,set(),0) as server:
            self.assertEqual(server.server_address[0],'127.0.0.1')

    def test_inventory(self):
        from publication_inventory import inventory, Decimal, json
        self.call('commit',**self.draft())
        backup = self.path/'inventory'
        self.reg.backup(backup)
        lines = [json.dumps(dict(key=k,size=len(v))) for k,v in self.data.items()]
        self.assertEqual(inventory(backup,lines,Decimal(1))['active']['bytes'],500)

        with self.assertRaises(ValueError):
            inventory(backup,[],Decimal(1))
        with self.assertRaises(ValueError):
            inventory(backup,[lines[0].replace('500}', '501}')],Decimal(1))
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError):
            inventory(backup,lines+lines,Decimal(1))
        from publication_backup import snapshot
        copy = self.path/'snapshot'
        snapshot(self.reg.db, copy)
        self.assertEqual(copy.stat().st_mode & 0o777,0o600)
        with self.assertRaises(FileExistsError):
            snapshot(self.reg.db, copy)
        self.assertEqual(inventory(copy,lines,Decimal(1))['active']['objects'],1)
