"""Dedicated publication relay, only behind a TLS proxy. No source credentials."""
import base64
from collections import Counter
from contextlib import contextmanager, closing
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from urllib.parse import urlsplit

PREFIX = '/portable/publications/v1/'
MAX_BODY = 1048576
LIMITS = dict(objects=1000000, drafts=64, bytes=1 << 40, links=8, ips=32)


class Error(Exception):
    def __init__(self, status):
        self.status = status


def require(value, status=400):
    if not value:
        raise Error(status)


def digest(data):
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')


def hash_token(role, pid, token):
    return digest(f'pub1:{role}:{pid}:{token}'.encode())


def valid(value, length=16):
    require(type(value) is str and len(value) == (length*8+5)//6)
    require(re.fullmatch('[A-Za-z0-9_-]+', value))
    raw = base64.urlsafe_b64decode(value + '==')
    require(base64.urlsafe_b64encode(raw).decode().rstrip('=') == value)
    return value


def fields(obj, names):
    require(type(obj) is dict and set(obj) == set(names.split()))


def integer(n, low=0, high=2147483647):
    require(type(n) is int and low <= n <= high)
    return n


SCHEMA = """
CREATE TABLE publications(id TEXT PRIMARY KEY,owner TEXT,read_hash TEXT,manage_hash TEXT,
 version INTEGER DEFAULT 0,revoked INTEGER DEFAULT 0);
CREATE TABLE attempts(id TEXT PRIMARY KEY,pid TEXT REFERENCES publications,base INTEGER,
 state TEXT,updated INTEGER,stamp TEXT);
CREATE TABLE objects(pid TEXT REFERENCES publications,oid TEXT,size INTEGER,digest TEXT,
 role TEXT,verified INTEGER DEFAULT 0,PRIMARY KEY(pid,oid));
CREATE TABLE pages(a TEXT REFERENCES attempts,page INTEGER,hash TEXT,PRIMARY KEY(a,page));
CREATE TABLE membership(a TEXT,page INTEGER,pos INTEGER,pid TEXT,oid TEXT,checked INTEGER DEFAULT 0,
 PRIMARY KEY(a,oid),FOREIGN KEY(pid,oid) REFERENCES objects,
 FOREIGN KEY(a,page) REFERENCES pages);
CREATE INDEX ordered ON membership(a,page,pos);
CREATE INDEX by_object ON membership(pid,oid);
CREATE TABLE revisions(pid TEXT REFERENCES publications,version INTEGER,a TEXT REFERENCES attempts,
 root TEXT,PRIMARY KEY(pid,version),FOREIGN KEY(pid,root) REFERENCES objects);
CREATE INDEX by_attempt ON revisions(a);
CREATE TABLE requests(owner TEXT,op TEXT,rid TEXT,hash TEXT,result TEXT,
 PRIMARY KEY(owner,op,rid));
"""


class Registry:
    def __init__(self, directory, reader, owners, *, creation=True, suspended=False,
                 limits=None, clock=time.time, witness=None, destination_hash=None):
        directory = Path(directory)
        self.db = directory/'registry.sqlite'
        self.witness = Path(witness) if witness else directory/'witness.sqlite'
        self.destination_hash = destination_hash
        self.reader, self.owners, self.clock = reader, owners, clock
        self.creation, self.suspended = creation, suspended
        self.limits = LIMITS | (limits or {})
        self.lock = threading.Lock()
        self.counts = Counter()
        self.jobs = {}
        self.missing = {}
        if not directory.exists():
            directory.mkdir(mode=0o700)
            require(not self.witness.exists(), 503)
            with self.transaction() as db:
                db.executescript(SCHEMA)
                db.execute('CREATE TABLE guard.head(pid TEXT PRIMARY KEY,version INTEGER,revoked INTEGER)')
        require(directory.stat().st_mode & 0o077 == 0 and self.db.is_file()
                and self.witness.is_file(), 503)
        with self.transaction() as db:
            if 'checked' not in {r[1] for r in db.execute('PRAGMA table_info(membership)')}:
                db.execute('ALTER TABLE membership ADD COLUMN checked INTEGER DEFAULT 0')
                db.execute("UPDATE attempts SET stamp=NULL WHERE state='draft'")
            for left, right in [('publications','guard.head'), ('guard.head','publications')]:
                require(not db.execute(f'SELECT {"id" if left=="publications" else "pid"},version,revoked FROM {left} EXCEPT SELECT {"pid" if right=="guard.head" else "id"},version,revoked FROM {right} LIMIT 1').fetchone(), 503)

    @contextmanager
    def transaction(self):
        with closing(sqlite3.connect(self.db, timeout=2)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('ATTACH DATABASE ? AS guard', (str(self.witness),))
            db.execute('BEGIN IMMEDIATE')
            yield db

    def backup(self, path):
        require(not Path(path).exists())
        with closing(sqlite3.connect(self.db)) as src, closing(sqlite3.connect(path)) as dst:
            src.backup(dst)

    @contextmanager
    def slot(self, key, limit):
        with self.lock:
            require(self.counts[key] < limit, 429)
            self.counts[key] += 1
        try:
            yield
        finally:
            with self.lock:
                self.counts[key] -= 1
                if not self.counts[key]:
                    del self.counts[key]

    def load(self, row):
        data = self.reader(f"permanent/v1/{row['pid']}/{row['oid']}", row['size'])
        require(len(data) == row['size'] and digest(data) == row['digest'], 503)
        return data

    def authorized_owner(self, token):
        try:
            valid(token,32)
        except Error:
            raise Error(404)
        owner = hash_token('owner','',token)
        require(sum(hmac.compare_digest(owner,x) for x in self.owners)>0,404)
        return owner

    def call(self, op, body, token=''):
        require(not self.suspended, 503)
        require(op in ('capabilities','create','begin','catalog','verify','commit','status','open','object','abort','revoke','renew'),404)
        if op == 'capabilities':
            if body:
                fields(body, "destinationHash")
                self.authorized_owner(token)
                require(self.destination_hash and self.destination_hash==body["destinationHash"],404)
            else:
                fields(body, "")
            return dict(enabled=True, creation=self.creation, versions=[1], maxPage=1000)
        require(type(body) is dict)
        pid = valid(body.get('id'))
        role = 'read' if op in ('object','open') else 'manage'
        try:
            valid(token, 32)
        except Error:
            raise Error(404)
        now = int(self.clock())
        with self.transaction() as db:
            q = db.execute
            pub = q('SELECT * FROM publications WHERE id=?',(pid,)).fetchone()
            if op == 'create':
                owner = self.authorized_owner(token)
                require(not pub or (pub['owner']==owner and not pub['revoked']),404)
            else:
                require(pub and hmac.compare_digest(pub[role+'_hash'], hash_token(role,pid,token)),404)
                if role=='manage' and op not in ('revoke','status','abort'):
                    require(sum(hmac.compare_digest(pub['owner'],x) for x in self.owners)>0,404)
                require(not pub['revoked'] or op=='revoke',404)
                owner = pub['owner']
            if op in ('create','begin','commit','revoke'):
                rid = valid(body.get('requestId'))
                request = (owner,op,rid)
                fingerprint = digest(json.dumps(body,sort_keys=True,separators=(',',':')).encode())
                old = q('SELECT hash,result FROM requests WHERE owner=? AND op=? AND rid=?',request).fetchone()
                if old:
                    require(old[0]==fingerprint,409)
                    return json.loads(old[1])

                def save(result):
                    q('INSERT INTO requests VALUES(?,?,?,?,?)',(*request,fingerprint,json.dumps(result)))
                    return result

            require(self.creation or op in ('object','open','status','abort','revoke'),503)
            if op=='create':
                fields(body,'id requestId readHash manageHash')
                require(not pub,409)
                require(body['readHash']!=body['manageHash'])
                require(q('SELECT count(*) FROM publications WHERE owner=? AND version=0 AND revoked=0',(owner,)).fetchone()[0]<self.limits['drafts'],429)
                q('INSERT INTO publications(id,owner,read_hash,manage_hash) VALUES(?,?,?,?)',
                  (pid,owner,valid(body['readHash'],32),valid(body['manageHash'],32)))
                q('INSERT INTO guard.head VALUES(?,0,0)',(pid,))
                return save(dict(version=0))
            version = pub['version']
            if op=='revoke':
                fields(body,'id requestId')
                require(not pub['revoked'],404)
                q('UPDATE publications SET revoked=? WHERE id=?',(now,pid))
                q('UPDATE guard.head SET revoked=? WHERE pid=?',(now,pid))
                q("UPDATE attempts SET state='aborted' WHERE pid=? AND state='draft'",(pid,))
                return save(dict(revoked=True))
            if role=='read':
                require(version,404)
                fields(body,'id' if op=='open' else 'id version objectId')
                rev = q('SELECT a,root FROM revisions WHERE pid=? AND version=?',(pid,version)).fetchone()
                if op=='object':
                    require(integer(body['version'])==version,409)
                oid = rev['root'] if op=='open' else valid(body['objectId'])
                row = q('SELECT o.* FROM membership m JOIN objects o USING(pid,oid) WHERE m.a=? AND m.oid=?',(rev['a'],oid)).fetchone()
                require(row,404)
                if op=='open':
                    return dict(version=version,rootId=oid,size=row['size'],digest=row['digest'])
            elif op=='begin':
                fields(body,'id expectedVersion requestId')
                require(integer(body['expectedVersion'])==version,409)
                require(q("SELECT count(*) FROM attempts a JOIN publications p ON p.id=a.pid WHERE owner=? AND state='draft' AND updated>?",(owner,now-86400)).fetchone()[0]<self.limits['drafts'],429)
                a = secrets.token_urlsafe(16)
                q("INSERT INTO attempts VALUES(?,?,?,'draft',?,NULL)",(a,pid,version,now))
                return save(dict(attempt=a,version=version+1,expiresAt=now+86400,
                                 limits={k:self.limits[k] for k in ('objects','bytes')}))
            else:
                if op=='status' and 'attempt' not in body:
                    fields(body,'id')
                    return dict(version=version,state='active' if version else 'draft')
                a = valid(body.get('attempt'))
                attempt = q('SELECT * FROM attempts WHERE id=? AND pid=?',(a,pid)).fetchone()
                require(attempt,404)
                active = attempt['state']=='draft' and attempt['updated']>now-86400
                if op=='status':
                    fields(body,'id attempt')
                    size,checked = q('SELECT coalesce(sum(size),0),coalesce(sum(size*checked),0) FROM membership JOIN objects USING(pid,oid) WHERE a=?',(a,)).fetchone()
                    return dict(version=version,state='expired' if not active and attempt['state']=='draft' else attempt['state'],
                                catalogDigest=attempt['stamp'],bytes=checked,total=size,expiresAt=attempt['updated']+86400)
                if op=='renew':
                    fields(body,'id attempt')
                    require(active and attempt['base']==version,409)
                    q('UPDATE attempts SET updated=? WHERE id=?',(now,a))
                    return dict(expiresAt=now+86400)
                require(active and attempt['base']==version,409)
                q('UPDATE attempts SET updated=? WHERE id=?',(now,a))
                if op=='abort':
                    fields(body,'id attempt')
                    q("UPDATE attempts SET state='aborted' WHERE id=?",(a,))
                    return dict(aborted=True)
                if op=='catalog':
                    return self.catalog(q,body,pid,a,owner,attempt['stamp'])
                if op=='verify':
                    fields(body,'id attempt')
                    return self.verify(q,a)
                require(op=='commit',404)
                fields(body,'id attempt rootId catalogDigest expectedVersion requestId')
                require(integer(body['expectedVersion'])==version and attempt['stamp']==valid(body['catalogDigest'],32),409)
                root = valid(body['rootId'])
                require(q("SELECT m.oid FROM membership m JOIN objects USING(pid,oid) WHERE a=? AND role='root'",(a,)).fetchone()[0]==root,409)
                require(q('UPDATE publications SET version=version+1 WHERE id=? AND version=? AND revoked=0',(pid,version)).rowcount==1,409)
                q('UPDATE guard.head SET version=version+1 WHERE pid=?',(pid,))
                q('INSERT INTO revisions VALUES(?,?,?,?)',(pid,version+1,a,root))
                q("UPDATE attempts SET state='committed' WHERE id=?",(a,))
                return save(dict(version=version+1))
        with self.slot(('link',pid),self.limits['links']):
            data = self.load(row)
            with self.transaction() as db:
                latest = db.execute('SELECT revoked,version FROM publications WHERE id=?',(pid,)).fetchone()
                require(not latest[0],404)
                require(latest[1]==version,409)
            return data

    def catalog(self,q,b,pid,a,owner,stamp):
        fields(b,'id attempt page objects')
        page = integer(b['page'])
        objects = b['objects']
        require(type(objects) is list and 1<=len(objects)<=1000,413)
        fingerprint = digest(json.dumps(objects,sort_keys=True).encode())
        existing = q('SELECT hash FROM pages WHERE a=? AND page=?',(a,page)).fetchone()
        if existing:
            require(existing[0]==fingerprint,409)
            return dict(page=page)
        require(not stamp and page==q('SELECT count(*) FROM pages WHERE a=?',(a,)).fetchone()[0],409)
        q('INSERT INTO pages VALUES(?,?,?)',(a,page,fingerprint))
        for pos,item in enumerate(objects):
            fields(item,'objectId size digest role')
            oid = valid(item['objectId'])
            role = item['role']
            require(role in ('data','root','page'))
            spec = (integer(item['size'],1,(4194304 if role=='data' else 524288)+256),valid(item['digest'],32),role)
            old = q('SELECT size,digest,role,verified FROM objects WHERE pid=? AND oid=?',(pid,oid)).fetchone()
            if old:
                require(old[3] and tuple(old[:3])==spec,409)
            else:
                q('INSERT INTO objects(pid,oid,size,digest,role) VALUES(?,?,?,?,?)',(pid,oid,*spec))
            try:
                q('INSERT INTO membership(a,page,pos,pid,oid) VALUES(?,?,?,?,?)',(a,page,pos,pid,oid))
            except sqlite3.IntegrityError:
                raise Error(409)
        count,total = q('SELECT count(*),sum(size) FROM objects JOIN publications ON id=pid WHERE owner=?',(owner,)).fetchone()
        require(count<=self.limits['objects'] and total<=self.limits['bytes'],429)
        return dict(page=page)

    def verify(self,q,a):
        join = ' FROM membership m JOIN objects o USING(pid,oid) WHERE a=?'
        with self.lock:
            if a in self.jobs:
                return dict(verified=False,missing=[],bytes=self.jobs[a],catalogDigest=None)
        pending = q('SELECT o.*'+join+' AND checked=0 LIMIT 128',(a,)).fetchall()
        total,roots = q("SELECT sum(size*checked),sum(role='root')"+join,(a,)).fetchone()
        require(roots==1,409)
        stamp = None
        if not pending:
            sha = hashlib.sha256()
            for row in q('SELECT o.*'+join+' ORDER BY page,pos',(a,)):
                sha.update('{oid}:{size}:{digest}:{role}\n'.format(**row).encode())
            stamp = base64.urlsafe_b64encode(sha.digest()).decode().rstrip('=')
            q('UPDATE attempts SET stamp=? WHERE id=?',(stamp,a))
        with self.lock:
            missing = self.missing.pop(a,[])
            if pending and a not in self.jobs:
                require(len(self.jobs)<4,429)
                self.jobs[a] = total
                threading.Thread(target=self.check_batch,args=(a,pending),daemon=True).start()
        return dict(verified=not pending,missing=missing,bytes=total,catalogDigest=stamp)

    def check_batch(self,a,rows):
        failed = []
        try:
            verified = []
            for row in rows:
                try:
                    self.load(row)
                except Exception:
                    failed.append(row['oid'])
                else:
                    verified.append((row['pid'],row['oid']))
                if len(verified)>=16 or row is rows[-1]:
                    with self.transaction() as db:
                        if not db.execute("SELECT 1 FROM attempts WHERE id=? AND state='draft'",(a,)).fetchone():
                            break
                        db.executemany('UPDATE objects SET verified=1 WHERE pid=? AND oid=?',verified)
                        db.executemany('UPDATE membership SET checked=1 WHERE a=? AND pid=? AND oid=?',
                                       [(a,pid,oid) for pid,oid in verified])
                        verified.clear()
        finally:
            with self.lock:
                self.jobs.pop(a,None)
                if failed and len(self.missing)<128:
                    self.missing[a] = failed


def unique(pairs):
    obj = dict(pairs)
    require(len(obj)==len(pairs))
    return obj


def serve(registry, origins, port=8091):
    class API(BaseHTTPRequestHandler):
        timeout = 15
        def log_message(self,*args):
            pass

        def do_POST(self):
            start = time.monotonic()
            origin = self.headers.get('Origin')
            status = 200
            data = {}
            try:
                require(not origin or origin in origins,404)
                require(self.path.startswith(PREFIX),404)
                require('Transfer-Encoding' not in self.headers and 'Cookie' not in self.headers)
                if self.command=='OPTIONS':
                    status = 204
                    data = b''
                else:
                    require(self.headers.get_content_type()=='application/json')
                    size = int(self.headers.get('Content-Length','-1'))
                    require(0<=size<=MAX_BODY,413)
                    auth = self.headers.get('Authorization','')
                    require(not auth or auth.startswith('Bearer '),404)
                    ip = self.headers.get('X-Real-IP',self.client_address[0])
                    with registry.slot(('ip',ip),registry.limits['ips']):
                        body = json.loads(self.rfile.read(size).decode(),object_pairs_hook=unique)
                        data = registry.call(self.path[len(PREFIX):],body,auth[7:])
            except Error as e:
                status = e.status
            except (ValueError,RecursionError):
                status = 400
            except Exception:
                status = 503
            binary = isinstance(data,bytes)
            payload = data if binary else json.dumps(data).encode()
            self.send_response(status)
            if origin in origins:
                self.send_header('Access-Control-Allow-Origin',origin)
                self.send_header('Access-Control-Allow-Headers','Authorization, Content-Type')
                self.send_header('Access-Control-Allow-Methods','POST')
                self.send_header('Access-Control-Expose-Headers','Retry-After')
            if status==429:
                self.send_header('Retry-After','2')
            self.send_header('Cache-Control','private, no-store')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Type','application/octet-stream' if binary else 'application/json')
            if status!=204:
                self.send_header('Content-Length',str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            print(json.dumps(dict(status=status,bytes=len(payload),ms=int((time.monotonic()-start)*1000))),flush=True)

        do_OPTIONS = do_POST

    class Relay(ThreadingHTTPServer):
        def handle_error(self,*args):
            pass

    return Relay(('127.0.0.1',port),API)


def sdk_reader(endpoint,bucket,region,creds):
    from boto3 import client
    from botocore.config import Config
    s3 = client('s3',endpoint_url=endpoint,region_name=region,
                aws_access_key_id=creds['access'],aws_secret_access_key=creds['secret'],
                config=Config(signature_version='s3v4',s3={'addressing_style':'path'},
                              retries={'total_max_attempts':1},connect_timeout=4,read_timeout=12))

    def pin(request,**kwargs):
        require(urlsplit(request.url).netloc==urlsplit(endpoint).netloc and request.url.startswith(endpoint+'/'),503)
    s3.meta.events.register('before-send.s3',pin)

    def read(key,size):
        result = s3.get_object(Bucket=bucket,Key=key)
        with closing(result['Body']) as stream:
            require(result['ContentLength']==size,503)
            return stream.read(size+1)
    return read


def main():
    os.umask(0o077)
    env = lambda key: os.environ['GUUU_PUBLICATIONS_'+key]
    require(env('ENABLED')=='1',503)
    path = Path(env('CREDENTIALS_FILE'))
    require(path.stat().st_mode & 0o777 == 0o600)
    creds = json.loads(path.read_text(),object_pairs_hook=unique)
    fields(creds,'access secret owners')
    require(all(type(creds[k]) is str and creds[k].strip() for k in ('access','secret')))
    require(type(creds['owners']) is list)
    endpoint = env('ENDPOINT')
    require(re.fullmatch(r'https://[a-zA-Z0-9.-]+',endpoint))
    bucket = env('BUCKET')
    require(re.fullmatch('[a-z0-9-]{3,63}',bucket))
    read = sdk_reader(endpoint,bucket,env('REGION'),creds)
    reg = Registry(env('DIR'),read,{valid(x,32) for x in creds['owners']},
                   creation=env('CREATE')=='1',suspended=env('SUSPENDED')!='0',
                   destination_hash=digest(f"{endpoint}/{bucket}".encode()), witness=env('WITNESS'),limits=json.loads(os.getenv('GUUU_PUBLICATIONS_LIMITS','{}')))
    serve(reg,set(env('ALLOWED_ORIGINS').split(','))).serve_forever()


if __name__=='__main__':
    main()
