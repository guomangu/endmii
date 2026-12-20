import test from 'node:test'
import assert from 'node:assert/strict'
import {createCatalog,openCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const identity={profileId:'device',prefix:'vault',origin:'localhost'}
function fixture(remote=null,db=createMemoryIndexBackend(),profile=identity){
  const controller=new AbortController(), ids=new Set(['a','b'])
  const session={access:'owner',signal:controller.signal,hasEntry:id=>ids.has(id),
    openMediaCatalog:()=>createCatalog(session,key,profile,remote,db)}
  return {open:()=>openCatalog(session),controller,db,ids}
}
const film={id:'a',title:'Private Title',manual:true}
test('encrypted resume, scoping, revocation and closure',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film],{cursor:1})
  await c.save([],{cursor:2})
  assert.equal((await f.db.keys()).length,3)
  for(const [k,value] of f.db._raw){
    assert.match(k,/^guuu.index.v1.[a-f0-9]{64}$/)
    assert.ok(!Buffer.from(value.active.cipher).includes(film.title))
  }
  c.close()
  const restored=await f.open()
  assert.deepEqual(await restored.load(),{rows:[film],state:{cursor:2}})
  const other=await fixture(null,f.db,{...identity,profileId:'other'}).open()
  assert.deepEqual((await other.load()).rows,[])
  f.ids.clear()
  assert.deepEqual((await restored.load()).rows,[])
  await assert.rejects(restored.save([film],{}))
  f.controller.abort()
  await assert.rejects(restored.load())
})
test('atomic publication and stale tabs',async()=>{
  const f=fixture(), a=await f.open(), b=await f.open()
  await b.load()
  await a.save([film],{cursor:1})
  await assert.rejects(b.save([],{cursor:0}),/ailleurs/)
  const set=f.db.set
  f.db.set=async(k,v)=>{if(f.db._raw.has(k)) throw Error('quota');await set(k,v)}
  await assert.rejects(a.save([{id:'b'}],{cursor:2}),/quota/)
  assert.deepEqual(await b.load(),{rows:[film],state:{cursor:1}})
  for(const r of f.db._raw.values()) r.active.cipher[14]^=1
  await assert.rejects(a.load())
})
test('explicit sync, divergent choices, resolution and private cursor',async()=>{
  const map=new Map(), remote={put:(k,v)=>map.set(k,v),get:k=>map.get(k),
    list:p=>{assert.equal(p,'catalog/v1/');return [...map.keys()].reverse()}}
  const a=await fixture(remote).open(), b=await fixture(remote).open()
  await a.save([film],{cursor:'local'})
  assert.equal(map.size,0)
  await a.sync()
  assert.deepEqual(await b.sync(),{rows:[film],state:{}})
  await a.save([{...film,title:'A'}])
  await b.save([{...film,title:'B'}])
  await b.sync()
  const conflict=(await a.sync()).rows[0]
  assert.equal(conflict.conflicts.length,1)
  await a.save([film])
  await a.sync()
  assert.deepEqual((await b.sync()).rows,[film])
  await b.save([{id:'a',removed:true}])
  await b.sync()
  assert.equal((await a.sync()).rows[0].removed,true)
})
test('previous validated generation is read-only after damaged publication',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film],{cursor:1})
  const head=(await f.db.keys()).at(-1)
  await c.save([{id:'b'}],{cursor:2})
  f.db._raw.get(head).active.cipher[14]^=1
  assert.deepEqual(await c.load(),{recovered:true,rows:[film],state:{cursor:1}})
  await assert.rejects(c.save([],{}),/lecture seule/)
})
