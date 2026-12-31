import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,chmodSync,readFileSync,writeFileSync,rmSync,symlinkSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {createVault,archive,witness,readArchive} from './recovery-vault.mjs'

const hash=data=>createHash('sha256').update(data).digest()
function setup(t){
  const root=mkdtempSync(join(tmpdir(),'guuu-vault-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=root+'/authority',file=root+'/backup.guuu'
  createVault(dir)
  const org='demo',space='one',doc='note',device='person'
  const content=randomBytes(200),digest=hash(content),signature=randomBytes(64)
  const context=['GUUU-object-snapshot-v1',org,space,doc,1,'text',1,1,device,[...signature],[...digest]]
  const key='snapshots/'+hash(JSON.stringify(context)).toString('hex')+'.bin'
  const dump={rights:hash('initial').toString('hex'),tables:{
    organizations:[{org}],spaces:[{org,space,epoch:1}],devices:[],members:[],oidc_identities:[],
    documents:[{org,space,doc,generation:1,head:1,comment_head:0}],document_logins:[],
    drive_spaces:[],drive_documents:[],drive_used_keys:[],messages:[{org,space,doc,seq:1}],
    snapshots:[{org,space,doc,device,channel:'text',generation:1,epoch:1,frontier:1,
      signature:'\\x'+signature.toString('hex'),object_sha256:'\\x'+digest.toString('hex'),payload:null}]
  }}
  return {dir,file,dump,objects:[{key,body:content.toString('base64')}]}
}

test('Coffre privé, inventaire exhaustif, aucune substitution ni réécriture',t=>{
  const {dir,file,dump,objects}=setup(t)
  assert.throws(()=>createVault(dir))
  for(const invalid of [[],objects.concat(objects),[{...objects[0],key:'../outside'}],
    [{...objects[0],body:randomBytes(200).toString('base64')}]]){
    assert.throws(()=>archive(dir,file,dump,invalid))
  }
  const missing=structuredClone(dump)
  delete missing.tables.members
  assert.throws(()=>archive(dir,file,missing,objects))
  archive(dir,file,dump,objects)
  assert.equal(statSync(file).mode&0o777,0o600)
  assert.throws(()=>archive(dir,file,dump,objects))
  assert.throws(()=>readArchive(dir,file))
  witness(dir,dump)
  assert.deepEqual(readArchive(dir,file),{dump,objects})
  const raw=readFileSync(file)
  assert(!raw.includes(objects[0].body) && !raw.includes(dump.rights))
  symlinkSync(file,file+'.link')
  assert.throws(()=>readArchive(dir,file+'.link'))
  chmodSync(file,0o644)
  assert.throws(()=>readArchive(dir,file))
  chmodSync(file,0o600)
  raw[raw.length-1]^=1
  writeFileSync(file,raw)
  assert.throws(()=>readArchive(dir,file))
})

test('Témoin indépendant et refus de restauration après retrait, rejeu ou expiration',t=>{
  const {dir,file,dump,objects}=setup(t)
  archive(dir,file,dump,objects)
  witness(dir,dump)
  const old=readFileSync(dir+'/current.json')
  const next=structuredClone(dump)
  next.tables.spaces[0].epoch++
  next.tables.members.push({org:'demo',space:'one',device:'former',revoked:true})
  next.rights=hash('revoked').toString('hex')
  archive(dir,file+'.new',next,objects)
  assert.throws(()=>readArchive(dir,file+'.new'))
  witness(dir,next)
  assert.throws(()=>readArchive(dir,file))
  assert.throws(()=>witness(dir,dump))
  const stale=structuredClone(next)
  stale.tables.members[0].revoked=false
  assert.throws(()=>witness(dir,stale))
  assert.deepEqual(readArchive(dir,file+'.new'),{dump:next,objects})
  const now=Date.now()
  const clock=t.mock.method(Date,'now',()=>now+86400001)
  assert.throws(()=>readArchive(dir,file+'.new'))
  clock.mock.mockImplementation(()=>now-60000)
  assert.throws(()=>readArchive(dir,file+'.new'))
  clock.mock.restore()
  const current=readFileSync(dir+'/current.json')
  current[5]^=1
  writeFileSync(dir+'/current.json',current)
  assert.throws(()=>readArchive(dir,file+'.new'))
  writeFileSync(dir+'/current.json',old)
  assert.throws(()=>readArchive(dir,file))
})
