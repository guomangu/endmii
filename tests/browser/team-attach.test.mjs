import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import {openStore} from '../team/store.mjs'
import {browserState} from '../team/browser-state.mjs'
import {backup} from '../team/browser-backup.mjs'
import {openSyncStore} from './sync-store.mjs'
import {attachTeam} from './sync-lab.mjs'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'attach-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const personal=join(root,'personal'),file=join(personal,'sync.sqlite')
  const local=openSyncStore({directory:personal,port:18765,create:true})
  const {space,prefix}=local
  local.createEnvelope(Buffer.concat([Buffer.from('GUK2'),Buffer.alloc(180,7)]))
  local.close()
  function team(name,port=18766,forcedDoc){
    const kits=join(root,name+'-kits'),directory=join(root,name)
    execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),'--selective',kits])
    const rows=JSON.parse(readFileSync(join(kits,'relay.json')))
    const state=browserState({directory,create:true,port,selective:true})
    const store=openStore(state.path,state)
    try{
      for(const {selective,...seed} of rows)store.seed({...seed,doc:forcedDoc??seed.doc})
      state.ready()
      const tool=fileURLToPath(new URL('../team/browser-identity.mjs',import.meta.url))
      const expected=state.doc+':'+state.identity.fingerprint
      if(!forcedDoc)assert.equal(execFileSync(process.execPath,[tool,join(kits,'admin-1.json')],{encoding:'utf8'}).trim(),expected)
      return {kits,directory,doc:state.doc,identity:state.identity,expected}
    }finally{store.close()}
  }
  function inspect(fn){
    const db=new DatabaseSync(file)
    try{return fn(db)}finally{db.close()}
  }
  return {root,personal,file,space,prefix,team,inspect}
}

test('Rattachement explicite, idempotent, épinglé au port et à la clé administrateur',async t=>{
  const {team,personal,file,inspect}=fixture(t)
  const {directory,doc,expected,identity}=team('target')
  const bytes=readFileSync(file)
  const manifest=()=>inspect(db=>db.prepare('SELECT * FROM manifest').get())
  const before=manifest()
  await assert.rejects(async()=>attachTeam(personal,directory,'0'.repeat(64)+':'+identity.fingerprint))
  assert(readFileSync(file).equals(bytes))
  const substituted=team('substitution',18766,doc)
  await assert.rejects(async()=>attachTeam(personal,substituted.directory,expected))
  assert(readFileSync(file).equals(bytes))
  const relay=readFileSync(join(directory,'team.sqlite'))
  await attachTeam(personal,directory,expected)
  assert.deepEqual(manifest(),before)
  const attached=readFileSync(file)
  await attachTeam(personal,directory,expected)
  assert(readFileSync(file).equals(attached))
  assert(readFileSync(join(directory,'team.sqlite')).equals(relay))
  const other=team('other'),changed=team('changed',18766,doc)
  for(const target of [other,changed])
    await assert.rejects(async()=>attachTeam(personal,target.directory,target.expected))
  assert(readFileSync(file).equals(attached))
  const store=openSyncStore({directory:personal,create:false})
  try{
    assert.throws(()=>store.bindTeam({...identity,port:18767},false))
    await assert.rejects(async()=>attachTeam(personal,directory,expected))
  }finally{store.close()}
  inspect(db=>db.exec('DROP TABLE team_binding'))
  await assert.rejects(async()=>attachTeam(personal,directory,expected))
  openSyncStore({directory:personal,create:false}).close()
})

test('Quarantaine et corruption refusées avant toute écriture',async t=>{
  const {root,personal,team,file}=fixture(t)
  const {directory,kits,expected}=team('target')
  const bytes=readFileSync(file)
  const archive=join(root,'archive'),dest=join(root,'restored')
  backup('save',kits,directory,archive)
  backup('restore',kits,archive,dest)
  await assert.rejects(async()=>attachTeam(personal,dest,expected))
  writeFileSync(join(directory,'team.sqlite'),'invalid')
  await assert.rejects(async()=>attachTeam(personal,directory,expected))
  assert(readFileSync(file).equals(bytes))
})

test('Ancien reçu conservé, refus de réaffectation à une origine différente',async t=>{
  const {personal,team,file,space,prefix,inspect}=fixture(t)
  const {doc,directory,expected}=team('legacy',18765)
  const checksum=createHash('sha256').update(JSON.stringify(['team-binding-v1',18765,space,prefix,doc])).digest('hex')
  inspect(db=>{
    db.exec('CREATE TABLE team_binding(id INTEGER PRIMARY KEY CHECK(id=1),doc TEXT NOT NULL,checksum TEXT NOT NULL) STRICT')
    db.prepare('INSERT INTO team_binding VALUES(1,?,?)').run(doc,checksum)
  })
  const before=readFileSync(file)
  await attachTeam(personal,directory,expected)
  const other=team('other',18766,doc)
  await assert.rejects(async()=>attachTeam(personal,other.directory,other.expected))
  assert(readFileSync(file).equals(before))
})
