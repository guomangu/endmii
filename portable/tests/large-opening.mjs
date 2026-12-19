import {test} from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open,accountId,projection} from '../engine.js'
import {createKeys,seal,randomId} from '../crypto.js'

for(const native of [false,true]) test('4 748 événements paginés · '+(native?'pont Linux simulé':'Web simulé'),async t=>{
  t.mock.getter(S3.prototype,'nativeJournal',()=>native)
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
  for(let i=0;i<4748;i++) await add('','Films '+i,true)
  const old=Object.getOwnPropertyDescriptor(globalThis,'matchMedia')
  Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:true})})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'matchMedia',old)
    else delete globalThis.matchMedia
  })
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  let active=0,peak=0,lists=0
  const seen=new Set()
  const delay=()=>new Promise(resolve=>setTimeout(resolve,50))
  t.mock.method(S3.prototype,'list',async (prefix,visit,onPage)=>{
    lists++
    await delay()
    const keys=[...objects.keys()].filter(k=>k.startsWith(prefix))
    for(let i=0;i<keys.length;i+=1000){
      onPage?.(Math.min(i+1000,keys.length),keys.slice(i,i+1000))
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
  assert.equal(root.entries.length,4748)
  assert.equal(stats.gets,4748)
  assert.equal(seen.size,4749)
  t.diagnostic('Journal '+Math.round(end-journal)+' ms, pic '+peak+' GET')
  assert.ok(peak>32 && peak<=(native?48:64))
  session.lock()
})
