import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {localObjects,objects} from './objects.mjs'
import {captureObjects,restoreObjects} from './recovery-objects.mjs'

const bytea=bytes=>'\\x'+bytes.toString('hex')
function fixture(doc){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const bytes=Buffer.alloc(64,23),body=bytes.toString('base64')
  const hash=createHash('sha256').update(bytes).digest()
  const message=['GUUU-team-snapshot-v1','org','space',doc,'admin',2,1,8,'text',1,body]
  const signature=sign(null,Buffer.from(JSON.stringify(message)),privateKey)
  const context=['GUUU-object-snapshot-v1','org','space',doc,1,'text',2,8,'admin',[...signature],[...hash]]
  const key='snapshots/'+createHash('sha256').update(JSON.stringify(context)).digest('hex')+'.bin'
  const row={org:'org',space:'space',doc,device:'admin',epoch:2,generation:1,frontier:8,channel:'text',version:1,
    signature:bytea(signature),public_key:bytea(Buffer.from(publicKey.export({format:'jwk'}).x,'base64url')),
    object_sha256:bytea(hash),payload:null}
  return {row,bytes,entry:{key,body}}
}

test('S3 local arrêté, sélection PG, contrôles avant insertion et reprise identique',async t=>{
  async function offline(){
    const server=await objects([],()=>{})
    t.after(()=>server.close())
    await server.close()
    return server
  }
  const source=await offline(),target=await offline()
  const a=fixture('first'),b=fixture('second'),c=fixture('inline')
  const dump={tables:{snapshots:[a.row,b.row,{...c.row,payload:bytea(c.bytes),object_sha256:null}]}}
  await assert.rejects(captureObjects(source,dump))
  for(const item of [a,b,c])localObjects(source).insert(item.entry.key,item.bytes)
  const archive=await captureObjects(source,dump)
  assert.deepEqual(archive,[a.entry,b.entry])
  for(const last of [a.entry,{...b.entry,key:'../bad'},{...b.entry,body:b.entry.body+'='},
    {...b.entry,body:Buffer.alloc(64).toString('base64')},{...b.entry,body:'a'.repeat(900001)}]){
    await assert.rejects(restoreObjects(target,dump,[a.entry,last]))
  }
  await assert.rejects(restoreObjects(target,dump,archive.slice(1)))
  await assert.rejects(restoreObjects(source,dump,archive))
  assert.equal(localObjects(target).keys().length,0)
  localObjects(target).insert(a.entry.key,a.bytes)
  await restoreObjects(target,dump,archive)
  await restoreObjects(target,dump,archive)
  assert.deepEqual(await captureObjects(target,dump),archive)
  const invalid=await offline()
  localObjects(invalid).insert(a.entry.key,Buffer.alloc(64))
  await assert.rejects(restoreObjects(invalid,dump,archive))
  await assert.rejects(captureObjects(invalid,dump))
  assert.equal(localObjects(invalid).keys().length,1)
  const modified=structuredClone(dump)
  modified.tables.snapshots[0].public_key=b.row.public_key
  await assert.rejects(captureObjects(source,modified))
  modified.tables.snapshots[0]={...a.row,epoch:3}
  await assert.rejects(captureObjects(source,modified))
})
