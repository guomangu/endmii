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

    def test_rotation_suspension_and_revocation_during_read(self):
        self.call('commit',**self.draft())
        oid = self.call('open')['rootId']
        attempt = self.draft(1)
        first = self.reg.reader
        self.reg.reader = lambda key,n: bytes(first(key,n))
        self.assertEqual(len(self.call('object',version=1,objectId=oid)),500)
        self.reg.suspended = True
        with self.assertRaises(Error) as block:
            self.call('open')
        self.assertEqual(block.exception.status,503)
        self.reg.suspended = False
        self.reg.creation = False
        self.assertEqual(self.call('open')['version'],1)
        with self.assertRaises(Error):
            self.call('commit',**attempt)
        self.reg.creation = True
        def revoke(key,n):
            self.call('revoke',requestId=uid())
            return first(key,n)
        self.reg.reader = revoke
        with self.assertRaises(Error) as denied:
            self.call('object',version=1,objectId=oid)
        self.assertEqual(denied.exception.status,404)
        with self.assertRaises(Error):
            self.call('commit',**attempt)
        self.reg=self.start()
        with self.assertRaises(Error):
            self.call('open')

    def test_renew_and_owner_disabled(self):
        body=self.draft()
        a=body['attempt']
        self.now+=86399
        self.assertEqual(self.call('renew',attempt=a)['expiresAt'],self.now+86400)
        self.now+=120
        self.assertEqual(self.call('status',attempt=a)['bytes'],500)
        self.reg.owners=set()
        with self.assertRaises(Error):
            self.call('commit',**body)
        self.assertTrue(self.call('revoke',requestId=uid())['revoked'])

    def test_corruption_and_stale_request(self):
        self.call('commit',**self.draft())
        oid=self.call('open')['rootId']
        self.data[next(iter(self.data))]=bytes(500)
        with self.assertRaises(Error) as corrupted:
            self.call('object',version=1,objectId=oid)
        self.assertEqual(corrupted.exception.status,503)
        self.call('commit',**self.draft(1))
        with self.assertRaises(Error) as stale:
            self.call('object',version=1,objectId=oid)
        self.assertEqual(stale.exception.status,409)
        with self.assertRaises(Error):
            self.call('object',version=2,objectId=oid)

    def test_separate_owner_and_publication(self):
        self.call('commit',**self.draft())
        pid=uid()
        second=secrets.token_urlsafe(32)
        self.reg.owners.add(hash_token('owner','',second))
        create=dict(id=pid,readHash=hash_token('read',pid,self.read),
                    manageHash=hash_token('manage',pid,self.manage),requestId=uid())
        self.reg.call('create',create,second)
        for op,body,token in [
                ('create',create,self.owner),
                ('open',dict(id=self.pid),hash_token('read',self.pid,self.read)),
                ('open',dict(id=self.pid),self.manage),
                ('revoke',dict(id=self.pid,requestId=uid()),self.read),
                ('object',dict(id=self.pid,version=1,objectId=uid()),self.read)]:
            with self.assertRaises(Error) as denied:
                self.reg.call(op,body,token)
            self.assertEqual(denied.exception.status,404)
        self.assertEqual(self.call('open')['version'],1)

    def test_quota_abort_and_replay(self):
        self.call('commit',**self.draft())
        rid=uid()
        b=self.call('begin',expectedVersion=1,requestId=rid)
        self.assertEqual(b,self.call('begin',expectedVersion=1,requestId=rid))
        with self.assertRaises(Error) as collision:
            self.call('begin',expectedVersion=0,requestId=rid)
        self.assertEqual(collision.exception.status,409)
        self.reg.limits['bytes']=501
        with self.assertRaises(Error) as full:
            self.call('catalog',attempt=b['attempt'],page=0,
                      objects=[dict(objectId=uid(),role='root',size=500,digest=digest(b'test'))])
        self.assertEqual(full.exception.status,429)
        self.assertEqual(self.call('status',attempt=b['attempt'])['total'],0)
        self.call('abort',attempt=b['attempt'])
        self.assertEqual(self.call('open')['version'],1)
