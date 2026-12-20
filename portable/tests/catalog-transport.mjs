import test from 'node:test'
import assert from 'node:assert/strict'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {configureOnline,onlineRequest,onlineStats} from '../catalog-transport.js'
import {scopedProvider} from '../catalog-online.js'

async function context(){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend()
  const controller=new AbortController()
  const session={id:crypto.randomUUID(),signal:controller.signal,access:'owner',
    openCatalogKnowledge:()=>createKnowledge(session,key,{profileId:'synthetic',origin:'localhost',prefix:'test'},db)}
  const spec={provider:'tvmaze',operation:'search',taskId:'selection',groupId:'series',allowed:()=>true,
    url:'https://api.tvmaze.com/search/shows?q=Nord'}
  return {session,db,spec,controller}
}
const config={enabled:true,profile:'standard',providers:['tvmaze']}
const result=[{show:{name:'Nord',id:10}}]

test('A11 · inactive by default, forbidden origin and no-store candidate',async t=>{
  const {session,db,spec,controller}=await context()
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json(result,{headers:{'Cache-Control':'no-store'}}))
  await assert.rejects(onlineRequest(session,spec),{code:'denied'})
  configureOnline(session,config)
  await assert.rejects(onlineRequest(session,{...spec,url:'https://example.invalid/'}),{code:'invalid'})
  assert.equal(fetch.mock.callCount(),0)
  const api=scopedProvider(session,spec)
  assert.equal((await api.search('Nord'))[0].name,'Nord')
  assert.equal(api.canSave(),false)
  assert.equal(db._raw.size,0)
  assert.equal(fetch.mock.callCount(),1)
  controller.abort()
})
test('A14 · one withdrawal preserves shared lookup, revoking the vault cancels it for all',async t=>{
  const {session,db,spec,controller}=await context()
  configureOnline(session,config)
  const arrived=Promise.withResolvers(), complete=Promise.withResolvers()
  t.mock.method(globalThis,'fetch',async(url,{signal})=>{
    arrived.resolve(signal)
    await complete.promise
    return Response.json(result)
  })
  const single=new AbortController()
  const a=onlineRequest(session,{...spec,signal:single.signal})
  const b=onlineRequest(session,spec)
  const signal=await arrived.promise
  single.abort()
  await assert.rejects(a,{code:'cancelled'})
  assert.equal(signal.aborted,false)
  assert.equal(onlineStats(session).merged,1)
  configureOnline(session,{enabled:false})
  await assert.rejects(b,{code:'cancelled'})
  assert.equal(signal.aborted,true)
  complete.resolve()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(db._raw.size,0)
  controller.abort()
})
