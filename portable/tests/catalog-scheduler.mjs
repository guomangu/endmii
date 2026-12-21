import test from 'node:test'
import assert from 'node:assert/strict'
import {settings,dailyMax} from '../catalog-plan.js'
import {createScheduler,createMemoryLedger,dailyUsage} from '../catalog-scheduler.js'

const hosts={tvmaze:'api.tvmaze.com',wikidata:'www.wikidata.org',wikipedia:'fr.wikipedia.org',
  commons:'upload.wikimedia.org',musicbrainz:'musicbrainz.org'}
function spec(id=0,provider='tvmaze',options={}){
  return {url:'https://'+hosts[provider]+'/'+id,provider,operation:'search',taskId:'task',
    scope:'synthetic',groupId:String(id),allowed:()=>true,profile:'standard',...options}
}
function bench(){
  let time=Date.UTC(2026,1,1)
  const now=()=>time, advance=n=>{time+=n}
  const ledger=createMemoryLedger()
  const open=(options={})=>createScheduler({ledger,now,random:()=>0,wait:async n=>advance(n),...options})
  return {open,now,advance}
}
const ok=async()=>new Response('ok')
test('A02 single flight, indépendance des abonnés, en-têtes et absence de cache',async()=>{
  const {open}=bench(), scheduler=open(), controller=new AbortController()
  let calls=0
  const headers={'Cache-Control':'no-store','Vary':'Accept','Last-Modified':'test','ETag':'"a"','Retry-After':'4'}
  const send=async()=>{calls++;return new Response('body',{headers})}
  const cancel=scheduler.run(spec(0,'tvmaze',{signal:controller.signal}),send)
  const all=Array.from({length:80},()=>scheduler.run(spec(),send))
  controller.abort()
  await assert.rejects(cancel,{name:'AbortError'})
  const result=await Promise.all(all)
  assert.equal(calls,1)
  for(const response of result){
    for(const [name,value] of Object.entries(headers)) assert.equal(response.headers.get(name),value)
    assert.equal(await response.clone().text(),'body')
  }
  await scheduler.run(spec(),send)
  assert.equal(calls,2)
  assert.equal(scheduler.stats().merged,80)
})
test('A08 délai familial intersession, deux formats et en-tête absent',async()=>{
  for(const seconds of [63,'date',null]){
    const {open,now,advance}=bench(), start=now(), first=open()
    const headers=seconds?{'Retry-After':seconds==='date'?new Date(start+63000).toUTCString():'63'}:{}
    await first.run(spec(1,'wikidata'),async()=>new Response(null,{status:429,headers}))
    first.close()
    const next=open()
    await assert.rejects(next.run(spec(2,'wikipedia'),ok),{code:'limit',retryAt:start+(seconds?63000:60000)})
    await next.run(spec(3),ok)
    advance(63000)
    await next.run(spec(4,'commons'),ok)
    await next.run(spec(5,'wikidata'),ok)
    assert.equal(now(),start+78000)
  }
})
test('A09 MusicBrainz, circuit, reprise sans rafale',async()=>{
  const {open,advance,now}=bench(), scheduler=open()
  for(const [i,ms] of [60000,120000,300000].entries()){
    const start=now()
    await scheduler.run(spec(i,'musicbrainz'),async()=>new Response(null,{status:503}))
    await assert.rejects(scheduler.run(spec('next','musicbrainz'),ok),{code:'limit',retryAt:start+ms})
    advance(ms)
  }
  advance(86400000)
  const awake=now()
  await Promise.all([4,5].map(i=>scheduler.run(spec(i,'musicbrainz'),ok)))
  assert.equal(now()-awake,10000)
})
test('A10/A12 budget durable débité pour 304 et échec, refus si stockage indisponible',async()=>{
  const {open}=bench(), a=open(), item=spec(1,'tvmaze',{limits:{task:2}})
  assert.equal((await a.run(item,async()=>new Response(null,{status:304}))).status,304)
  await assert.rejects(a.run(item,async()=>{throw Error('offline')}),{code:'network'})
  await assert.rejects(open().run(item,ok),{code:'budget'})
  const broken=open({ledger:async()=>{throw Error('quota')}})
  await assert.rejects(broken.run(spec(),ok),{code:'storage'})
  assert.equal(broken.stats().sent,0)
})
test('A13 deux ordonnanceurs, cent départs, réservations et fenêtres glissantes',async()=>{
  const {open,now}=bench(), tabs=[open(),open()], times=[]
  await Promise.all(Array.from({length:100},(_,i)=>tabs[i%2].run(spec(i),async()=>{
    times.push(now())
    return ok()
  })))
  assert.equal(times.length,100)
  for(let i=1;i<times.length;i++) assert.ok(times[i]-times[i-1]>=1000)
  for(let i=10;i<times.length;i++) assert.ok(times[i]-times[i-10]>=10000)
})
test('A14 fermeture, retrait en vol, opération et profil refusés',async()=>{
  const {open}=bench(), a=open()
  let consent=true
  await assert.rejects(a.run(spec(0,'tvmaze',{allowed:()=>consent}),async()=>{consent=false;return ok()}),{name:'AbortError'})
  await assert.rejects(a.run(spec(1,'tvmaze',{profile:'local'}),ok),{code:'denied'})
  await assert.rejects(a.run({...spec(),url:'https://example.invalid/'},ok),{code:'invalid'})
  a.close()
  await assert.rejects(a.run(spec(),ok),{name:'AbortError'})
})
test('profils, compteurs, images séparées et budget baissé',async()=>{
  const {open}=bench(), a=open()
  const item=spec(1,'tvmaze',{profile:'economy'})
  await a.run(item,ok)
  await assert.rejects(a.run(item,ok),{code:'budget'})
  await a.run({...item,operation:'details'},ok)
  await assert.rejects(a.run({...item,image:true,limited:true},ok),{code:'budget'})
  await a.run({...item,image:true,limited:true,explicit:true},ok)
  await assert.rejects(a.run({...item,image:true,limits:{imageBytes:512000}},ok),{code:'budget'})
  assert.equal(a.stats().images,1)
  assert.equal(a.stats().sent,3)
})

if(process.env.CATALOG_SCHEDULER_BROWSER==='1') test('A13 Chromium avec deux onglets et IndexedDB',async t=>{
  const {launchFixture}=await import('./launch-fixture.mjs')
  const browser=await launchFixture()
  t.after(()=>browser.close())
  const context=await browser.newContext()
  const origin='https://scheduler.invalid'
  await context.route('**/*',route=>{
    const url=route.request().url()
    if(url===origin+'/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    for(const file of ['catalog-scheduler.js','catalog-shop.js','catalog-native-ledger.js','local-index.js','crypto.js','argon2.js']){
      if(url===origin+'/'+file) return route.fulfill({contentType:'text/javascript',
        path:new URL('../'+file,import.meta.url).pathname})
    }
    return route.abort()
  })
  const tabs=await Promise.all([context.newPage(),context.newPage()])
  await Promise.all(tabs.map(tab=>tab.goto(origin)))
  const starts=await Promise.all(tabs.map((tab,index)=>tab.evaluate(async sample=>{
    const {createScheduler}=await import('/catalog-scheduler.js')
    const now=()=>Number(localStorage.clock||100000)
    const wait=ms=>navigator.locks.request('fake-clock',()=>{localStorage.clock=String(now()+ms)})
    const scheduler=createScheduler({now,wait})
    const stamps=[]
    await Promise.all(Array.from({length:50},(_,i)=>scheduler.run({...sample,allowed:()=>true,
      url:sample.url+'/'+i,groupId:sample.url+'/'+i},async()=>{
        stamps.push(now())
        return new Response('ok')
      })))
    scheduler.close()
    return stamps
  },{...spec(index),allowed:null})))
  const all=starts.flat().sort((a,b)=>a-b)
  assert.equal(all.length,100)
  for(let i=1;i<all.length;i++) assert.ok(all[i]-all[i-1]>=1000)
  const state=await tabs[0].evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('endmii-editorial-rate-v1')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const read=req.result.transaction('rate').objectStore('rate').get(1)
      read.onsuccess=()=>resolve(read.result)
    }
  }))
  assert.equal(state.generation,100)
  assert.equal(state.starts.length,100)
  assert.ok(!JSON.stringify(state).includes('api.tvmaze.com'))
})

test('RC40 · les plafonds de groupe et de tâche ne rouvrent pas après une minute',async()=>{
  const {open,advance}=bench()
  const item=spec(1,'tvmaze',{limits:{group:1,task:2}})
  await open().run(item,ok)
  advance(60000)
  await assert.rejects(open().run(item,ok),{code:'budget',scope:'group',groupOnly:true,retryAt:undefined})
  await open().run({...item,groupId:'other'},ok)
  await assert.rejects(open().run({...item,groupId:'third'},ok),{code:'budget',scope:'task',retryAt:undefined})
})

test('RC40 · fenêtre journalière partagée, limite abaissée et arrêt explicite',async()=>{
  const {open,advance,now}=bench()
  await open().run(spec(1),ok)
  advance(60000)
  const second=now()
  await open().run(spec(2),ok)
  const item=spec(3,'tvmaze',{taskId:'other',limits:{daily:1}})
  const retryAt=second+86400000
  await assert.rejects(open().run(item,ok),{code:'budget',scope:'daily',retryAt})
  advance(retryAt-now()-1)
  await assert.rejects(open().run(item,ok),{code:'budget',scope:'daily',retryAt})
  advance(1)
  await open().run(item,ok)
  await assert.rejects(open().run({...item,limits:{daily:0}},ok),{code:'budget',scope:'daily',retryAt:undefined})
})

test('RC41 · 12 groupes TVmaze et 44 Wikidata épuisés, huit autres libres sur la même tâche',async()=>{
  const {open}=bench()
  const items=Array.from({length:64},(_,i)=>spec(i,i<12?'tvmaze':'wikidata'))
  const first=open()
  for(const item of items.slice(0,56)){
    for(let i=0;i<3;i++) await first.run(item,ok)
  }
  first.close()
  const resumed=open()
  for(const item of items.slice(0,56))
    await assert.rejects(resumed.run(item,ok),{code:'budget',scope:'group'})
  for(const item of items.slice(56)) await resumed.run(item,ok)
  assert.equal(resumed.stats().sent,8)
  const next=open()
  for(const item of items) await next.run({...item,taskId:'new-selection'},ok)
  assert.equal(next.stats().sent,64)
  await assert.rejects(next.run(spec(65,'tvmaze',{taskId:'new-selection',limits:{daily:240}}),ok),
    {code:'budget',scope:'daily'})
})

test('Budget local · lecture sans débit, plafond relevé et cumul conservé',async()=>{
  const ledger=createMemoryLedger(),now=()=>Date.UTC(2026,11,21,18),day=86400000
  const limits=daily=>settings({profile:'standard',limits:{daily}}).limits
  assert.equal(limits().daily,'auto')
  assert.equal(limits(-2).daily,0)
  assert.equal(limits(dailyMax+1).daily,dailyMax)
  assert.equal(limits(0.5).daily,'auto')
  const starts=Array.from({length:1000},(_,i)=>({time:now()-1000-i,image:false}))
  starts.push({time:now(),image:true},{time:now()-day,image:false})
  await ledger(state=>{state.starts=structuredClone(starts);return {write:true}})
  const read=value=>dailyUsage(value,{ledger,now})
  const retryAt=now()+day-1999
  assert.deepEqual(await read(),{used:1000,limit:'auto',retryAt:undefined})
  assert.deepEqual(await read(0),{used:1000,limit:0,retryAt:undefined})
  assert.equal((await read(1)).retryAt,now()+day-1000)
  assert.deepEqual(await ledger(state=>state.starts),starts)
  const scheduler=createScheduler({ledger,now})
  await assert.rejects(scheduler.run(spec(1,'tvmaze',{limits:{daily:1000}}),ok),{code:'budget',scope:'daily',retryAt})
  assert.equal(scheduler.stats().sent,0)
  await scheduler.run(spec(2,'wikidata',{limits:limits(1200)}),ok)
  assert.deepEqual(await read(1200),{used:1001,limit:1200,retryAt:undefined})
  assert.equal(scheduler.stats().sent,1)
  scheduler.close()
})
test('MediaWiki · pause partagée sur erreur JSON 200 et reprise après Retry-After',async()=>{
  for(const payload of [{error:{code:'maxlag'}},{errors:[{code:'ratelimited'}]}]){
    const {open,now,advance}=bench(),first=open(),start=now()
    const result=await first.run(spec(1,'wikidata'),async()=>Response.json(payload,{headers:{'Retry-After':'180'}}))
    assert.equal(result.status,429)
    first.close()
    const next=open()
    await assert.rejects(next.run(spec(2,'commons'),ok),{code:'limit',retryAt:start+180000})
    await next.run(spec(3),ok)
    advance(180000)
    const valid=await next.run(spec(4,'wikidata'),async()=>Response.json({search:[{label:'maxlag'}]}))
    assert.equal(valid.status,200)
    next.close()
  }
})
test('Automatique au-delà de 1000, puis plafond manuel sans remise à zéro',async()=>{
  const ledger=createMemoryLedger(),now=()=>Date.UTC(2026,11,21,18)
  await ledger(state=>{
    state.starts=Array.from({length:1000},(_,i)=>({time:now()-2000+i,image:false,bytes:0}))
    return {write:true}
  })
  const scheduler=createScheduler({ledger,now})
  await scheduler.run(spec(),ok)
  assert.equal(await ledger(state=>state.starts.length),1)
  assert.deepEqual(await dailyUsage(1000,{ledger,now}),{used:1001,limit:1000,retryAt:now()+86400000-1999})
  scheduler.close()
})
