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
function exchange(){
  const pages=new Map()
  const remote={
    list:prefix=>[...pages.keys()].filter(k=>k.startsWith(prefix)),
    get:path=>pages.get(path),put:(path,value)=>{assert.ok(!pages.has(path));pages.set(path,value)}
  }
  async function device(name,access='owner'){
    const session={id:'a',access,signal:new AbortController().signal}
    return createKnowledge(session,key,{...identity,origin:name},createMemoryIndexBackend(),remote)
  }
  return {pages,device,remote}
}
test('A03–04 encrypted owner exchange across isolated profiles without editorial access',async()=>{
  const {pages,device}=exchange()
  const a=await device('web'), b=await device('rpm')
  const search={...spec,url:'https://api.tvmaze.com/search/shows?q=Secret',kind:'series'}
  await a.resolve(spec,()=>fresh())
  await a.resolve(search,()=>Response.json([{show:series}]))
  assert.equal(pages.size,0)
  assert.deepEqual(await a.sync(),{exported:2,imported:0,purged:0})
  assert.equal(pages.size,1)
  for(const [path,value] of pages){
    assert.match(path,/^catalog\/knowledge-v1\/\d+\/[a-f0-9]{64}$/)
    assert.ok(!Buffer.from(value).includes('Private Name'))
  }
  assert.equal((await b.sync()).imported,2)
  assert.equal((await (await b.resolve(search,denied)).json())[0].show.id,123)
  assert.equal((await (await b.resolve(spec,denied)).json()).id,123)
  assert.equal((await b.readEpisodes(123,'a',()=>true)).length,2)
  assert.equal((await b.sync()).exported,0)
  assert.equal(pages.size,1)
  await a.purge('tvmaze')
  await a.sync()
  assert.equal((await b.sync()).purged,2)
  assert.deepEqual(await b.readEpisodes(123,'a',()=>true),[])
  const c=await device('pwa')
  assert.equal((await c.sync()).imported,0)
  const guest=await device('guest','reader')
  await assert.rejects(guest.sync(),{code:'denied'})
})
test('unshareable and expired projections never leave the device',async()=>{
  const {device,pages}=exchange()
  for(const [i,cc] of ['no-store','max-age=0','private','no-cache'].entries()){
    const db=await device('device'+i)
    await db.resolve(spec,()=>fresh({'cache-control':cc}))
    assert.equal((await db.sync()).exported,0)
  }
  const db=await device('other')
  await db.resolve({...spec,scope:'alternate'},()=>fresh())
  assert.equal((await db.sync()).exported,0)
  assert.equal(pages.size,0)
})

test('Wikidata · groupes issus du cache autorisé seul, origine et langue, sans fuite de profil',async()=>{
  const {localDetails}=await import('../catalog-online.js')
  const {configureOnline}=await import('../catalog-transport.js')
  const f=fixture(), db=await f.open()
  const session={id:'a',signal:f.controller.signal,openCatalogKnowledge:()=>db}
  configureOnline(session,{enabled:false})
  const item={provider:'Wikidata',id:'Q1'}
  assert.equal(await localDetails(session,item,()=>true),undefined)
  const record=(id,value)=>({id,labels:{fr:{value}}})
  const claims={}
  for(const [key,id] of [['P1080','Q2'],['P272','Q3']])
    claims[key]=[{mainsnak:{datavalue:{value:{id}}}}]
  const root={...record('Q1','Orbite'),claims}
  for(const entities of [{Q1:root},{Q2:record('Q2','Confins'),Q3:record('Q3','Studio A')}]){
    const params=new URLSearchParams({action:'wbgetentities',ids:Object.keys(entities).join('|'),languages:'fr|en',
      props:(entities.Q1?'claims|':'')+'labels|descriptions',format:'json',origin:'*'})
    await db.resolve({...spec,provider:'wikidata',url:'https://www.wikidata.org/w/api.php?'+params},()=>Response.json({entities}))
  }
  const data=await localDetails(session,item,()=>true)
  assert.deepEqual(data.universes,['Confins'])
  assert.deepEqual(data.studios,['Studio A'])
  assert.deepEqual(data.facts[0],{id:'Q2',property:'P1080',role:'Univers',value:'Confins',language:'fr'})
  session.id='other'
  assert.equal(await localDetails(session,item,()=>true),undefined)
  f.controller.abort()
})

test('Wikidata · libellés mul dans une projection publique non rejouable, sans stockage du corps',async()=>{
  const {provider}=await import('../catalog-online.js')
  const f=fixture(), db=await f.open()
  const headers={'cache-control':'private, must-revalidate, max-age=0',vary:'Accept-Encoding,Cookie,Authorization,User-Agent'}
  const api=provider(async(url,init,meta)=>{
    assert.match(new URL(url).searchParams.get('languages'),/mul/)
    const entities=new URL(url).searchParams.get('ids')==='Q1'?
      {Q1:{id:'Q1',labels:{fr:{value:'Film'}},claims:{P57:[{mainsnak:{datavalue:{value:{id:'Q2'}}}}]}}}:
      {Q2:{id:'Q2',labels:{mul:{value:'Ada'}}}}
    return db.resolve({...spec,...meta,url},()=>Response.json({entities},{headers}))
  },async()=>{},true)
  const data=await api.details({id:'Q1',provider:'Wikidata'})
  assert.deepEqual(data.directors,['Ada'])
  assert.equal(data.facts[0].language,'mul')
  assert.equal(api.canSave(),true)
  assert.deepEqual(await f.db.keys(),[])
  api.close()
})

test('Échange par phases · une seule lecture, consentement par service et révocation',async()=>{
  const {device,remote}=exchange()
  const a=await device('web'),b=await device('mobile')
  let lists=0
  const read=remote.list
  remote.list=path=>{lists++;return read(path)}
  const providers=['tvmaze']
  await a.sync({mode:'import',providers})
  await a.resolve(spec,()=>fresh())
  assert.equal((await a.sync({mode:'export',providers})).exported,1)
  assert.equal((await a.sync({mode:'export',providers})).exported,0)
  assert.equal(lists,2)
  assert.equal((await b.sync({mode:'import',providers:[]})).imported,0)
  assert.equal((await b.sync({mode:'import',providers})).imported,1)
  await assert.rejects(a.sync({mode:'export',allowed:()=>false,providers}),{name:'AbortError'})
})

test('Wikidata · la projection conserve les autres candidats sans inventer de libellé',async()=>{
  const db=await fixture().open()
  const lookup={...spec,kind:'film',provider:'wikidata',url:'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Orbite'}
  const item={id:'Q7',label:'Orbite',description:'film'}
  const result=await db.resolve(lookup,()=>Response.json({search:[{id:'Q1'},item]}))
  assert.deepEqual((await result.json()).search,[item])
  await assert.rejects(db.resolve({...lookup,url:lookup.url+'s'},()=>Response.json({search:[{id:'x'},item]})),{code:'invalid'})
  db.close()
})

test('Wikidata · conserver seulement le libellé de correspondance utile dans le cache',async()=>{
  const f=fixture(), c=await f.open()
  const request={...spec,provider:'wikidata',url:'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Example'}
  const row={id:'Q22',label:'Exemple',description:'film de 1985'}
  await c.resolve(request,()=>Response.json({text:'hors projection',search:[
    {...row,match:{text:'Example',language:'en',extra:'hors projection'}},
    {...row,id:'Q23',match:{text:'X'.repeat(141)}}]}))
  assert.deepEqual(await (await c.resolve(request,denied)).json(),{search:[
    {...row,match:{text:'Example'}},{...row,id:'Q23'}]})
})
