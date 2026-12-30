import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash,sign} from 'node:crypto'
import {chmodSync,existsSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'
import {backup,verifyArchive} from './browser-backup.mjs'
import {readHistory} from './browser-history.mjs'

const script=name=>fileURLToPath(new URL('./browser-'+name+'.mjs',import.meta.url))
async function fixture(t,tamper){
  const root=mkdtempSync(join(tmpdir(),'history-team-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state'),archive=join(root,'archive')
  execFileSync(process.execPath,[script('kits'),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const state=browserState({directory,create:true,port:18765,selective:true})
  const store=openStore(state.path,state)
  const kit=read('alice-1.json')
  const ring=async entries=>new Map([[1,await crypto.subtle.importKey('raw',
    Buffer.from(entries[0][1],'base64'),'AES-GCM',false,['encrypt','decrypt'])]])
  const client=teamClient({...kit,keys:await ring(kit.keys),commentKeys:await ring(kit.commentKeys),
    request:(route,token,body)=>store[route](token,body)})
  try{
    for(const {selective,...seed} of read('relay.json')) store.seed(seed)
    state.ready()
    await client.insert(0,'Note privée')
    await client.sync()
    const id=await client.comment(0,4,'Avis privé')
    await client.reply(id,'Réponse privée')
    await client.replace(0,4,'Copie')
    await client.sync()
  }finally{client.close();store.close()}
  backup('save',kits,directory,archive)
  if(tamper){
    // A valid outer signature must never replace verification of each author.
    const image=join(archive,'archive.sqlite'),manifest=join(archive,'manifest.json')
    const db=new DatabaseSync(image)
    try{db.exec(tamper)}finally{db.close()}
    const {signature,...fields}=JSON.parse(readFileSync(manifest))
    fields.digest=createHash('sha256').update(readFileSync(image)).digest('hex')
    const signed=Buffer.from(JSON.stringify(['GUUU-team-backup-v1',fields]))
    fields.signature=sign(null,signed,read('admin-1.json').privateKey).toString('base64')
    writeFileSync(manifest,JSON.stringify(fields))
    verifyArchive(kits,archive)
  }
  const cli=(...args)=>spawnSync(process.execPath,[script('history'),kits,archive,...args],{encoding:'utf8'})
  return {kits,archive,root,cli}
}

test('Révision zéro, ancre et réponse, remplacement, intégrité et bornes',async t=>{
  const {kits,archive}=await fixture(t)
  const zero=await readHistory(kits,archive,0)
  assert.equal(zero.text,'')
  assert.equal(zero.comments[0].detached,true)
  const first=await readHistory(kits,archive,1)
  assert.equal(first.text,'Note privée')
  assert.equal(first.comments[0].start,0)
  assert.equal(first.comments[0].end,4)
  assert.equal(first.comments[0].replies[0].text,'Réponse privée')
  const last=await readHistory(kits,archive)
  assert.equal(last.revision,2)
  assert.equal(last.text,'Copie privée')
  assert.equal(last.comments[0].detached,true)
  const image=join(archive,'archive.sqlite')
  assert.equal(last.digest,createHash('sha256').update(readFileSync(image)).digest('hex'))
  for(const n of [-1,3,0.5,'1',null]) await assert.rejects(readHistory(kits,archive,n))
  writeFileSync(image,'corrompu')
  await assert.rejects(readHistory(kits,archive))
})

test('CLI privé, liste sans contenu, TXT et JSON sans écrasement',async t=>{
  const {kits,archive,root,cli}=await fixture(t)
  const listed=cli('--list')
  const data=await readHistory(kits,archive,1)
  assert.deepEqual(JSON.parse(listed.stdout),{total:2,digest:data.digest,revisions:[0,1,2]})
  const txt=join(root,'note.txt'),json=join(root,'note.json')
  assert.equal(cli(txt,'1').status,0)
  assert.equal(cli(txt).status,1)
  assert.equal(readFileSync(txt,'utf8'),data.text)
  chmodSync(root,0o755)
  assert.equal(cli(json).status,1)
  chmodSync(root,0o700)
  assert.equal(cli(json,'-1').status,1)
  assert.equal(existsSync(json),false)
  assert.equal(cli(json,'1').status,0)
  assert.deepEqual(JSON.parse(readFileSync(json)),data)
  for(const path of [txt,json]) assert.equal(statSync(path).mode&0o777,0o600)
})

for(const sql of [
  "UPDATE messages SET signature='invalid' WHERE channel='text' AND seq=2",
  "UPDATE messages SET signature='invalid' WHERE channel='comment' AND seq=2",
  "UPDATE devices SET role='reader' WHERE device='alice'"
]) test('Refus même pour la première révision après '+sql,async t=>{
  const {kits,archive}=await fixture(t,sql)
  await assert.rejects(readHistory(kits,archive,1))
})
