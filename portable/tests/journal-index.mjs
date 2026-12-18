import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {randomId,sha256} from '../crypto.js'
import {publishIndex,readIndex} from '../journal-index.js'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:randomId()}
const password=randomId()

test('Générations, delta ancien client, contrôles et repli intégral',async t=>{
  const objects=new Map(),reads=[],writes=[]
  let deny='',tags=true,mutate=false
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(deny===prefix) throw Object.assign(Error('Refus LIST'),{status:403})
    if(onPage){
      const sizes=paths.map(k=>objects.get(k).length)
      const etags=await Promise.all(paths.map(k=>tags?sha256(objects.get(k)):null))
      onPage(paths.length,paths,sizes,etags)
    }
    return paths
  })
  t.mock.method(S3.prototype,'get',async path=>{
    reads.push(path)
    if(deny===path) throw Error('Refus GET')
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(path===deny || objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    writes.push(path)
    objects.set(path,bytes.slice())
    if(mutate && path.includes('/parts/')) objects.set('journal/'+randomId(),new Uint8Array(50))
  })
  const first=await open(config,password,{create:true})
  for(const name of ['Été','Films','Privé'])await first.mkdir('',name)
  const expected=first.view()
  writes.length=0
  await assert.rejects(first.buildJournalIndex(),/Droits uniformes/)
  assert.equal(writes.length,0)
  Object.defineProperty(S3.prototype,'syntheticUniformIndex',{value:true,configurable:true})
  t.after(()=>delete S3.prototype.syntheticUniformIndex)
  assert.deepEqual(await first.buildJournalIndex(),{events:3,parts:1})
  assert.equal(writes.length,2)
  const [part,head]=writes
  delete S3.prototype.syntheticUniformIndex
  reads.length=0
  const restricted=await open({...config,syntheticUniformIndex:true},password)
  assert.equal(restricted.indexedEvents,0)
  assert.ok(!reads.some(path=>path.startsWith('journal-index-v1/')))
  deny='journal/'
  await assert.rejects(restricted.refresh(),/Refus LIST/)
  assert.ok(restricted.revoked && restricted.locked)
  assert.deepEqual(restricted.entries,[])
  deny=''
  Object.defineProperty(S3.prototype,'syntheticUniformIndex',{value:true,configurable:true})
  assert.match(part,/^journal-index-v1\/[a-f0-9]{64}\/parts\//)
  assert.ok(head.includes('/heads/'))
  for(const path of writes){
    const text=new TextDecoder().decode(objects.get(path))
    for(const word of ['Privé','Films',config.secretKey,expected.entries[0].id]) assert.ok(!text.includes(word))
  }
  first.lock()
  async function check(expectedView,indexed,options={},credentials=config){
    reads.length=0
    const session=await open(credentials,password,options)
    assert.equal(session.indexedEvents,indexed)
    assert.deepEqual(session.view(),expectedView)
    session.lock()
    assert.equal(session.indexedEvents,0)
    return reads.filter(k=>k.startsWith('journal/')).length
  }
  assert.equal(await check(expected,3),1)
  assert.equal(await check(expected,0,{skipIndex:true}),3)
  assert.equal(reads.some(k=>k.startsWith('journal-index-v1/')),false)
  for(const field of ['accessKey','secretKey']) await check(expected,0,{},{...config,[field]:randomId()})
  for(const path of [head,part]){
    const bytes=objects.get(path)
    bytes[bytes.length-1]^=1
    assert.equal(await check(expected,0),3)
    bytes[bytes.length-1]^=1
    objects.delete(path)
    assert.equal(await check(expected,0),3)
    objects.set(path,bytes)
  }
  tags=false
  await check(expected,0)
  tags=true
  const sources=[...objects.keys()].filter(k=>k.startsWith('journal/')).sort()
  deny=sources[0]
  await assert.rejects(open(config,password),/Refus GET/)
  deny='journal/'
  await assert.rejects(open(config,password),/Refus LIST/)
  deny=head
  await check(expected,0)
  deny=''
  const last=sources.at(-1),saved=objects.get(last)
  objects.delete(last)
  await assert.rejects(open(config,password),/absent/)
  objects.set(last,saved)
  saved[40]^=1
  await assert.rejects(open(config,password),/remplacé/)
  saved[40]^=1
  const writer=await open(config,password,{skipIndex:true})
  await writer.mkdir('','Après publication')
  assert.ok(await check(writer.view(),3)<=2)
  const fresh=await open(config,password)
  deny=last
  await assert.rejects(fresh.buildJournalIndex(),/Refus GET/)
  await assert.rejects(fresh.audit('check'))
  await assert.rejects(fresh.refresh(undefined,true),/Refus GET/)
  deny=''
  fresh.lock()
  const folder=writer.entries.find(e=>e.name==='Privé')
  await writer.trashEntries([folder.id],()=>true)
  const early=[]
  await check(writer.view(),3,{onFolder:e=>early.push(e)})
  assert.ok(!early.some(e=>e.id===folder.id))
  assert.equal(early.length,3)
  const rebuilt=await writer.buildJournalIndex()
  const indexed=await open(config,password)
  assert.equal(indexed.indexedEvents,rebuilt.events)
  assert.deepEqual(indexed.trash,writer.trash)
  await indexed.restoreEntries([folder.id],()=>true)
  await check(indexed.view(),rebuilt.events)
  assert.equal(indexed.entries.length,4)
  indexed.lock()
  mutate=true
  await assert.rejects(writer.buildJournalIndex(),/modifié/)
  assert.equal(writes.filter(path=>path.includes('/heads/')).length,2)
  writer.lock()
})

test('Fragments multiples, changement de compte, arrêt avant le manifeste',async()=>{
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const data=new Map(),controller=new AbortController()
  const store={origin:config.url,syntheticUniformIndex:true,async list(prefix){return [...data.keys()].filter(k=>k.startsWith(prefix))},
    async put(k,v){assert.ok(!data.has(k));data.set(k,v)},async get(k){return data.get(k)}}
  const opts={store,key,signal:controller.signal,config,prefix:'synthetic/'}
  const records=new Map()
  for(let i=0;i<105;i++) records.set('journal/'+randomId(),{tag:String(i),size:16384,bytes:new Uint8Array(16384).fill(i)})
  const result=await publishIndex(opts,records,()=>{},async()=>{})
  assert.equal(result.parts,2)
  assert.deepEqual(await readIndex(opts),records)
  assert.equal(await readIndex({...opts,prefix:'other/'}),null)
  await assert.rejects(publishIndex(opts,records,()=>{},async()=>controller.abort()),{name:'AbortError'})
  assert.equal([...data.keys()].filter(k=>k.includes('/heads/')).length,1)
})

test('Domaine ordinaire refusé même si le transport annonce un banc synthétique',async()=>{
  for(const origin of ['https://demo.s3.example.org','https://demo.invalid.example.org']){
    const store={origin,syntheticUniformIndex:true}
    await assert.rejects(readIndex({store}),/Index chiffré indisponible/)
    await assert.rejects(publishIndex({store},new Map()),/Index chiffré indisponible/)
  }
})

test('Deux générations simultanées restent indépendantes',async()=>{
  const data=new Map()
  const store={origin:config.url,syntheticUniformIndex:true,
    async list(prefix){return [...data.keys()].filter(k=>k.startsWith(prefix))},
    async put(k,v){assert.ok(!data.has(k));data.set(k,v)},async get(k){return data.get(k)}}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const options={store,key,signal:new AbortController().signal,config,prefix:'synthetic/'}
  const records=new Map([['journal/'+randomId(),{tag:'tag',size:64,bytes:new Uint8Array(64)}]])
  await Promise.all([1,2].map(()=>publishIndex(options,records,()=>{},async()=>{})))
  assert.equal([...data.keys()].filter(k=>k.includes('/heads/')).length,2)
  assert.deepEqual(await readIndex(options),records)
})
