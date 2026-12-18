import {test} from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open,accountId,projection} from '../engine.js'
import {createKeys,seal,randomId} from '../crypto.js'

test('Ouverture froide simulée · 500 films de 4 Go dans 10 dossiers',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const prefix='guuu-portable-v1/'+await accountId(config)+'/'
  const password=randomId()
  const {key,envelope}=await createKeys(password,prefix)
  const objects=new Map([['account.key',envelope]])
  const utf8=new TextEncoder()
  async function add(parent,name,folder){
    const id=randomId(),path='journal/'+id
    const event={v:1,op:'add',clock:objects.size,id,parent,name,folder,modified:123,
      size:folder?0:4_000_000_000,type:folder?'':'video/x-matroska',secret:folder?'':randomId()}
    objects.set(path,await seal(key,utf8.encode(JSON.stringify(event)),prefix+path))
    return id
  }
  for(let i=0;i<10;i++){
    const parent=await add('','Films '+i,true)
    for(let j=0;j<50;j++) await add(parent,'Film '+j+'.mkv',false)
  }
  const old=Object.getOwnPropertyDescriptor(globalThis,'matchMedia')
  Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:true})})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'matchMedia',old)
    else delete globalThis.matchMedia
  })
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  let active=0,peak=0,lists=0
  const seen=new Set()
  const delay=()=>new Promise(resolve=>setTimeout(resolve,100))
  t.mock.method(S3.prototype,'list',async prefix=>{
    lists++
    await delay()
    const keys=[...objects.keys()].filter(k=>k.startsWith(prefix))
    // Simulate sparse additions across the lexicographically sorted inventory.
    if(keys.length===518){
      const fresh=keys.splice(510)
      fresh.forEach((key,i)=>keys.splice(i*64,0,key))
    }
    return keys
  })
  t.mock.method(S3.prototype,'get',async path=>{
    assert.ok(objects.has(path) && !seen.has(path))
    seen.add(path)
    peak=Math.max(peak,++active)
    await delay()
    active--
    return objects.get(path).slice()
  })
  let journal,stats
  const start=performance.now()
  let session=await open(config,password,{onDiagnostics:value=>{stats=value;throw Error('Observer')},onProgress:m=>{if(m.startsWith('Inventaire')) journal=performance.now()}})
  const root=session.folderView()
  const end=performance.now()
  assert.equal(root.entries.length,10)
  assert.ok(root.entries.every(e=>root.childCounts.get(e.id)===50))
  assert.equal(session.entries.reduce((n,e)=>n+e.size,0),2_000_000_000_000)
  assert.ok(peak>16 && peak<=32)
  assert.equal(stats.outcome,'ready')
  assert.equal(stats.events,510)
  assert.equal(stats.gets,510)
  assert.equal(stats.peak,peak)
  assert.ok(stats.totalMs>=stats.indexedMs && stats.indexedMs>=stats.keyReadyMs)
  assert.ok(Object.values(stats).every(value=>value==='ready'||Number.isFinite(value)))
  assert.equal(lists,2)
  assert.equal(seen.size,511)
  t.diagnostic('Durée '+Math.round(end-start)+' ms, journal '+Math.round(end-journal)+' ms, pic '+peak+' GET')
  const anchor=await session.journalAnchor()
  assert.equal(await session.journalAnchor(),anchor)
  const expected=session.entries
  const samples=[]
  for(let i=0;i<Number(process.env.GUUU_REOPEN_RUNS||1);i++){
    session.lock()
    seen.clear()
    session=await open(config,password,{journalAnchor:anchor,onDiagnostics:value=>{stats=value}})
    assert.deepEqual(session.entries,expected)
    assert.deepEqual(await session.journalAnchor(),anchor)
    assert.equal(stats.gets,510)
    assert.equal(stats.retries,0)
    assert.equal(stats.indexed,0)
    samples.push(stats.totalMs)
  }
  samples.sort((a,b)=>a-b)
  t.diagnostic('Réouvertures strictes '+samples.length+' · médiane '+samples[Math.floor(samples.length/2)]+' ms · p95 '+samples[Math.ceil(samples.length*.95)-1]+' ms')
  for(let i=0;i<8;i++) await add('','Nouveau '+i,true)
  peak=0
  const refreshStart=performance.now()
  await session.refresh()
  t.diagnostic('Actualisation dispersée '+Math.round(performance.now()-refreshStart)+' ms, pic '+peak+' GET')
  assert.equal(peak,4)
  assert.equal(seen.size,519)
  assert.equal(session.folderView().entries.length,18)
  assert.equal((await session.journalAnchor()).count,518)
  session.lock()
})

test('Projection : profondeur maximale et parent obligatoirement dossier',()=>{
  const events=[]
  let parent=''
  for(let clock=1;clock<=65;clock++){
    const id=randomId()
    events.push({v:1,op:'add',id,clock,parent,folder:true,size:0,type:'',modified:0,secret:'',name:'Dossier'})
    parent=id
  }
  assert.equal(projection(events.slice(0,64)).length,64)
  assert.throws(()=>projection(events))
  assert.throws(()=>projection(events.slice(1,3)))
  assert.throws(()=>projection([{...events[0],folder:false,secret:randomId()},events[1]]))
})
