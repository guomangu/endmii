import test from 'node:test'
import assert from 'node:assert/strict'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'

const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const identity={profileId:'a',prefix:'test',origin:'localhost'}
const series={id:123,name:'Private Name',tracking:'never',_embedded:{episodes:[
  {season:1,number:1,name:'First',airdate:'2020-01-01',id:10},
  {season:1,number:2,name:'Second',id:11},
  {season:2,number:3,name:'ambiguous'},
  {season:2,number:3,name:'duplicate'}]}}
const spec={url:'https://api.tvmaze.com/shows/123?embed%5B%5D=episodes',provider:'tvmaze',kind:'details',scope:'a',allowed:()=>true}
const fresh=(headers={})=>Response.json(series,{headers})
const denied=()=>assert.fail('unexpected request')
function fixture(){
  const controller=new AbortController(), db=createMemoryIndexBackend()
  return {db,controller,open:()=>createKnowledge({signal:controller.signal,access:'owner'},key,identity,db)}
}
test('A02–04 shared encrypted episodes, fresh links, attribution and purge',async()=>{
  const f=fixture(), a=await f.open(), b=await f.open()
  const first=await a.resolve(spec,()=>fresh({'Set-Cookie':'private'}))
  assert.equal(first.headers.has('set-cookie'),false)
  assert.equal((await first.clone().json()).tracking,undefined)
  a.close()
  assert.equal((await (await b.resolve({...spec,taskId:'other'},denied)).json()).id,123)
  const episodes=await b.readEpisodes(123,'a',()=>true)
  assert.deepEqual(episodes.map(e=>e.number),[1,2])
  assert.equal(episodes[0].source,'https://www.tvmaze.com/shows/123')
  assert.deepEqual(await b.readEpisodes(123,'different',()=>true),[])
  assert.equal(b.stats().hits,1)
  for(const [id,value] of f.db._raw){
    assert.match(id,/^guuu\.index\.v1\.[a-f0-9]{64}$/)
    assert.equal(Buffer.from(value.active.cipher).includes(series.name),false)
  }
  await b.purge('tvmaze')
  assert.deepEqual(await b.readEpisodes(123,'a',()=>true),[])
})
test('A10 revalidate once, 304 uses encrypted body or one unconditional retry',async()=>{
  const c=await fixture().open()
  await c.resolve(spec,()=>fresh({'cache-control':'no-cache',etag:'"v1"'}))
  const result=await c.resolve(spec,h=>{
    assert.equal(h['If-None-Match'],'"v1"')
    return new Response(null,{status:304,headers:{'cache-control':'max-age=90'}})
  })
  assert.equal((await result.json()).name,series.name)
  await c.resolve(spec,denied)
  const other=await fixture().open()
  let calls=0
  await other.resolve(spec,()=>++calls===1?new Response(null,{status:304}):fresh())
  assert.equal(calls,2)
})
test('no-store, vary, throttling and failed business responses are not saved',async()=>{
  const f=fixture(), c=await f.open()
  for(const h of [{'cache-control':'no-store'},{vary:'*'}]){
    const response=await c.resolve(spec,()=>fresh(h))
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.equal((await response.json()).id,123)
  }
  assert.equal((await c.resolve(spec,()=>new Response(null,{status:429}))).status,429)
  await assert.rejects(c.resolve(spec,()=>Response.json({error:'x'})),{code:'invalid'})
  assert.deepEqual(await f.db.keys(),[])
})
test('A12 storage and consent failures stop writes and later reads',async()=>{
  const f=fixture(), c=await f.open()
  f.db.set=async()=>{throw Error('quota')}
  await assert.rejects(c.resolve(spec,()=>fresh()),{code:'storage'})
  let enabled=true
  await assert.rejects(c.resolve({...spec,allowed:()=>enabled},()=>{enabled=false;return fresh()}),{name:'AbortError'})
  f.controller.abort()
  await assert.rejects(c.resolve(spec,denied),{name:'AbortError'})
})
test('Wikimedia sitelinks, namespace, backlink and business errors survive transport',async()=>{
  const f=fixture(), c=await f.open()
  const wd={...spec,provider:'wikidata',url:'https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q22'}
  for(const payload of [{error:{code:'maxlag'}},{warnings:{test:'x'},search:[]}]){
    const res=await c.resolve(wd,()=>Response.json(payload))
    assert.deepEqual(await res.json(),payload)
    assert.equal(res.headers.get('cache-control'),'no-store')
    assert.deepEqual(await f.db.keys(),[])
  }
  const wp={...spec,provider:'wikipedia',url:'https://fr.wikipedia.org/w/api.php?titles=Exemple'}
  const page={pageid:41,ns:0,pageprops:{wikibase_item:'Q22',disambiguation:''},extract:'Exemple'}
  for(const [request,payload] of [[wd,{entities:{Q22:{id:'Q22',sitelinks:{frwiki:{title:'Exemple'}}}}}],[wp,{query:{pages:[page]}}]]){
    await c.resolve(request,()=>Response.json(payload))
    assert.deepEqual(await (await c.resolve(request,denied)).json(),payload)
  }
})
