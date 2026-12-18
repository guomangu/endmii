import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open,openInvited,trashCapacity} from '../engine.js'
import {S3} from '../s3.js'
import {randomId,sha256} from '../crypto.js'
import {decodeInvitation} from '../invitation.js'
import {legacyReader} from './legacy-invitation.mjs'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
const password=randomId(), yes=async()=>true
async function setup(t,version=1){
  const files=new Map(),state={}
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,page)=>{
    const paths=[...files.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(page) page(paths.length,paths,paths.map(k=>files.get(k).length),await Promise.all(paths.map(k=>sha256(files.get(k)))))
    if(visit){for(const path of paths) visit(path,files.get(path).length);return []}
    return paths
  })
  t.mock.method(S3.prototype,'get',async path=>files.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(files.has(path)) throw Object.assign(Error(),{code:'exists'})
    files.set(path,bytes.slice())
    if(--state.remaining===0) throw Error('Réponse perdue')
  })
  const a=await open(config,password,{create:true,version})
  t.after(()=>a.lock())
  const reopen=opts=>open({...config,reference:a.reference},password,opts)
  return {a,files,state,reopen}
}

for(const version of [1,2]) test('Corbeille v'+version+' · projection, restauration, audit et index',async t=>{
  const {a,files,reopen}=await setup(t,version)
  const folder=await a.mkdir('','Archives')
  await a.upload(folder,[new File(['test'],'note.txt')])
  const file=a.entries.find(e=>!e.folder).id
  await a.playlist('Liste',file,true)
  await a.resume(file,1)
  await a.favorite(file,true)
  const before=a.view(),objects=new Map(files)
  assert.equal(await a.trashEntries([folder],()=>false),null)
  assert.equal(files.size,objects.size)
  const plan=await a.trashEntries([file,folder],async plan=>{
    assert.deepEqual(plan,{ids:[folder],count:2,files:1,folders:1,bytes:4})
    plan.ids.length=0
    return true
  })
  assert.equal(plan.count,2)
  assert.equal(files.size,objects.size+1)
  for(const [path,bytes] of objects) assert.equal(files.get(path),bytes)
  assert.equal(a.hasEntry(file),false)
  assert.deepEqual(a.entries,[])
  assert.deepEqual(a.history,[])
  assert.deepEqual(a.playlists,[])
  assert.deepEqual(a.backupSnapshot().entries,[])
  assert.ok(!('trash' in a.backupSnapshot()))
  await assert.rejects(a.read(file))
  await assert.rejects(a.favorite(file,true))
  await assert.rejects(a.mkdir(folder,'test'))
  await assert.rejects(a.paste('copy',[file],''))
  await assert.rejects(a.shareLink([file],{ttl:60}))
  assert.equal((await a.audit('check')).bytes,4)
  const previews=[]
  await assert.rejects(a.buildJournalIndex(),/Droits uniformes/)
  const b=await reopen({onFolder:f=>previews.push(f)})
  t.after(()=>b.lock())
  assert.equal(b.indexedEvents,0)
  assert.deepEqual(previews,[])
  assert.deepEqual(a.trash,b.trash)
  await b.restoreEntries([folder],yes)
  await a.refresh()
  assert.deepEqual(a.view(),before)
  assert.equal(await (await a.read(file)).text(),'test')
})

test('Vue modifiée pendant confirmation, lot partiel et récupération',async t=>{
  const {a,reopen,state}=await setup(t)
  const one=await a.mkdir('','Un'),two=await a.mkdir('','Deux')
  const b=await reopen()
  t.after(()=>b.lock())
  await assert.rejects(a.trashEntries([one],async()=>{await b.mkdir('','Trois');return true}),/changé/)
  assert.equal(a.trash.length,0)
  state.remaining=2
  await assert.rejects(a.trashEntries([one,two],yes),/Actualisez/)
  assert.equal(a.trash.length,1)
  await a.refresh()
  assert.equal(a.trash.length,2)
  await a.restoreEntries([one,two],yes)
  assert.equal(a.entries.length,3)
})

test('Lecteur invité sans corbeille ni droits de modification',async t=>{
  const {a,files}=await setup(t)
  const folder=await a.mkdir('','Privé')
  await a.trashEntries([folder],yes)
  const phrase=randomId()
  const blob=await legacyReader(a.coordinates,files.get('account.key'),password,phrase)
  const {space}=await decodeInvitation(blob,phrase)
  const reader=await openInvited(config,phrase,space,'reader')
  t.after(()=>reader.lock())
  assert.deepEqual(reader.entries,[])
  assert.deepEqual(reader.trash,[])
  await assert.rejects(reader.trashEntries([folder],yes))
  await assert.rejects(reader.restoreEntries([folder],yes))
})

test('Réserver les dernières places de restauration avant tout ajout',()=>{
  assert.equal(trashCapacity(99999,0,1,false),false)
  assert.equal(trashCapacity(99998,0,1,false),true)
  assert.equal(trashCapacity(99998,1,1,false),false)
  assert.equal(trashCapacity(99996,0,2,false),true)
  assert.equal(trashCapacity(99999,1,1,true),true)
  assert.equal(trashCapacity(100000,1,1,true),false)
})

test('Un déplacement et une annulation pendant la confirmation ne publient rien',async t=>{
  const {a}=await setup(t)
  const one=await a.mkdir('','Un'),two=await a.mkdir('','Deux')
  const controller=new AbortController()
  await assert.rejects(a.trashEntries([one],async()=>{controller.abort();return true},controller.signal),{name:'AbortError'})
  await assert.rejects(a.trashEntries([one],async()=>{await a.paste('move',[one],two);return true}),/changé/)
  assert.deepEqual(a.trash,[])
  assert.equal(a.entries.find(e=>e.id===one).parent,two)
  await a.trashEntries([two],yes)
  assert.equal(a.trash[0].count,2)
  await a.restoreEntries([two],yes)
  assert.equal(a.entries.find(e=>e.id===one).parent,two)
})

test('Une suppression distante invalide un partage et une copie en attente',async t=>{
  const {a,reopen}=await setup(t)
  const folder=await a.mkdir('','Un')
  const b=await reopen()
  t.after(()=>b.lock())
  await b.trashEntries([folder],yes)
  await assert.rejects(a.shareLink([folder],{ttl:60}),/changé/)
  assert.equal(fetch.mock.callCount(),0)
  await assert.rejects(a.paste('copy',[folder],''))
  assert.deepEqual(a.entries,[])
})
