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
    return [...objects.keys()].filter(k=>k.startsWith(prefix))
  })
  t.mock.method(S3.prototype,'get',async path=>{
    assert.ok(objects.has(path) && !seen.has(path))
    seen.add(path)
    peak=Math.max(peak,++active)
    await delay()
    active--
    return objects.get(path).slice()
  })
  let journal
  const start=performance.now()
  const session=await open(config,password,{onProgress:m=>{if(m.startsWith('Inventaire')) journal=performance.now()}})
  const root=session.folderView()
  const end=performance.now()
  assert.equal(root.entries.length,10)
  assert.ok(root.entries.every(e=>root.childCounts.get(e.id)===50))
  assert.equal(session.entries.reduce((n,e)=>n+e.size,0),2_000_000_000_000)
  assert.ok(peak>16 && peak<=32)
  assert.equal(lists,2)
  assert.equal(seen.size,511)
  t.diagnostic('Durée '+Math.round(end-start)+' ms, journal '+Math.round(end-journal)+' ms, pic '+peak+' GET')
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
