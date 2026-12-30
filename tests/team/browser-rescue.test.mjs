import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {chmodSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'
import {backup,verifyArchive,verifyRescueArchive} from './browser-backup.mjs'
import {readHistory} from './browser-history.mjs'
import {saveRescue,openRescue} from './browser-rescue.mjs'

async function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'team-rescue-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state'),archive=join(root,'archive')
  const file=join(root,'secours.guuu'),password=randomBytes(18).toString('base64')
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const state=browserState({directory,create:true,port:18765,selective:true})
  const store=openStore(state.path,state)
  const kit=read('admin-1.json')
  const ring=async entries=>new Map([[1,await crypto.subtle.importKey('raw',
    Buffer.from(entries[0][1],'base64'),'AES-GCM',false,['encrypt','decrypt'])]])
  const client=teamClient({...kit,keys:await ring(kit.keys),commentKeys:await ring(kit.commentKeys),
    request:(route,token,body)=>store[route](token,body)})
  try{
    for(const {selective,...seed} of read('relay.json')) store.seed(seed)
    state.ready()
    await client.insert(0,'Essai privé')
    await client.sync()
    await client.comment(0,5,'Remarque')
  }finally{client.close();store.close()}
  backup('save',kits,directory,archive)
  await saveRescue(kits,archive,file,password)
  return {root,kits,archive,directory,file,password,kit}
}

test('Secours privé minimal, historique et commentaires sans kits ni relais',async t=>{
  const {kits,archive,directory,file,password,kit}=await fixture(t)
  const original=await readHistory(kits,archive)
  const encrypted=readFileSync(file)
  assert.equal(statSync(file).mode&0o777,0o600)
  for(const secret of [password,kit.keys[0][1],kit.commentKeys[0][1],kit.token,kit.privateKey]) assert(!encrypted.includes(secret))
  await assert.rejects(saveRescue(kits,archive,file,password))
  assert.deepEqual(readFileSync(file),encrypted)
  for(const dir of [kits,directory]) rmSync(dir,{recursive:true})
  const {admin}=await openRescue(file,archive,password)
  const allowed=['org','space','doc','device','role','epoch','authors','keys','commentKeys','members']
  assert(Object.keys(admin).every(key=>allowed.includes(key)))
  assert.deepEqual(await readHistory(file,archive,undefined,password),original)
  const initial=await readHistory(file,archive,0,password)
  assert.equal(initial.text,'')
  assert.equal(initial.comments[0].detached,true)
})

test('Refus secret erroné, substitution, permissions et altération',async t=>{
  const {root,kits,archive,directory,file,password}=await fixture(t)
  const other=join(root,'other')
  backup('save',kits,directory,other)
  const {bytes,publicKey,manifestBase64}=verifyArchive(kits,archive)
  assert(verifyRescueArchive(archive,publicKey,manifestBase64).bytes.equals(bytes))
  assert.throws(()=>verifyRescueArchive(other,publicKey,manifestBase64))
  assert.throws(()=>verifyRescueArchive(archive,publicKey,manifestBase64+' '))
  assert.throws(()=>verifyRescueArchive(archive,'invalid',manifestBase64))
  await assert.rejects(openRescue(file,other,password))
  await assert.rejects(openRescue(file,archive,randomBytes(18).toString('base64')))
  chmodSync(file,0o644)
  await assert.rejects(openRescue(file,archive,password))
  chmodSync(file,0o600)
  const encrypted=readFileSync(file)
  encrypted[Math.floor(encrypted.length/2)]^=1
  writeFileSync(file,encrypted)
  await assert.rejects(openRescue(file,archive,password))
  bytes[0]^=1
  writeFileSync(join(archive,'archive.sqlite'),bytes)
  assert.throws(()=>verifyRescueArchive(archive,publicKey,manifestBase64))
})
