// RC40 and RC41. Reopen a persistent task in a fresh browser profile per scenario.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {launchFixture} from './launch-fixture.mjs'

const browser=await launchFixture()
async function check(scenario){
  const {tag,total,blocked,tv}=scenario
  const page=await browser.newPage()
  const origin='http://127.0.0.1:1420'
  let requests=0
  const unexpected=[]
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Budget</title>'})
      if(/^\/[a-z0-9-]+\.js$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    if(url.origin==='https://api.tvmaze.com'&&url.pathname==='/search/shows'){
      requests++
      return route.fulfill({json:[],headers:{'Access-Control-Allow-Origin':origin}})
    }
    unexpected.push(url.origin)
    return route.abort()
  })
  await page.goto(origin)
  const result=await page.evaluate(async({total,blocked,tv})=>{
    const {autoEnrich}=await import('./catalog-batch.js')
    const {transferSummary}=await import('./catalog-summary.js')
    const {settings}=await import('./catalog-plan.js')
    const {createMemoryIndexBackend}=await import('./local-index.js')
    const {createKnowledge}=await import('./catalog-knowledge.js')
    const {configureOnline}=await import('./catalog-transport.js')
    const {sha256}=await import('./crypto.js')
    const db=createMemoryIndexBackend(),key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const identity={profileId:'device',prefix:'test',origin:'localhost'}
    const session={id:'synthetic',signal:new AbortController().signal,access:'owner',
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
    const config=settings({profile:'standard',enabled:true,automatic:true,providers:['tvmaze','wikidata']})
    configureOnline(session,config)
    const groups=Array.from({length:total},(_,i)=>[{id:'v'+i,type:i>=tv&&i<blocked?'film':'series',group:'g'+i,title:'Horizon '+i,year:2011}])
    for(let i=0;i<65-total;i++) groups.push([{id:'p'+i,group:'local'+i,type:'series',title:'Local '+i,year:2011,manual:true}])
    const taskId=crypto.randomUUID()
    const task=await sha256(JSON.stringify(['task',session.id,taskId]))
    const spent={}
    for(const [row] of groups.slice(0,blocked)){
      const id=await sha256(JSON.stringify(['group',session.id,taskId,row.group]))
      spent[id]={spent:3,providers:[row.type==='film'?'wikidata':'tvmaze'],search:1,detail:2}
    }
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('endmii-editorial-rate-v1',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('rate')
      req.onerror=()=>reject(req.error)
      req.onsuccess=()=>{
        const tx=req.result.transaction('rate','readwrite')
        tx.objectStore('rate').put({families:{},generation:0,starts:[],tasks:{
          [task]:{spent:3*blocked,last:Date.now(),groups:spent}}},1)
        tx.oncomplete=()=>{req.result.close();resolve()}
        tx.onabort=()=>reject(tx.error)
      }
    })
    const run=(taskId,groups)=>autoEnrich({session,groups,config,allowed:()=>true,taskId,
      signal:session.signal,accept:()=>{throw Error('Unexpected match')}})
    const first=await run(taskId,groups)
    const summary=transferSummary({...first,phase:'done'})
    // A distinct explicit selection has its own budget. No automatic task reset.
    const next=await run(crypto.randomUUID(),groups.slice(0,1))
    return {first,next,summary}
  },scenario)
  const {first,next,summary}=result
  assert.deepEqual(unexpected,[])
  assert.equal(first.works,65)
  assert.equal(first.total,total,JSON.stringify(first))
  assert.equal(first.processed,total)
  assert.equal(first.errors,blocked,JSON.stringify(first))
  assert.equal(first.blocked,blocked)
  assert.equal(first.deferred,0)
  assert.equal(first.retryAt,undefined)
  assert.equal(first.failures.tvmaze.groupBudget,tv)
  assert.ok(summary.includes('TVmaze — quota par œuvre atteint ('+tv+')'))
  if(blocked>tv){
    assert.equal(first.failures.wikidata.groupBudget,blocked-tv)
    assert.ok(summary.includes('Wikidata — quota par œuvre atteint ('+(blocked-tv)+')'))
  }
  assert.equal(first.matched,0)
  assert.doesNotMatch(summary,/Horizon|https?:/)
  assert.equal(first.sent,total-blocked)
  assert.equal(next.sent,1)
  assert.equal(next.errors,0)
  assert.equal(requests,total-blocked+1)
  console.log(tag,'·',summary,'· nouvelle sélection autorisée')
  await page.context().close()
}
// A local rolling limit defers five films before any provider call.
async function checkDaily(){
  const page=await browser.newPage()
  const origin='http://127.0.0.1:1420',errors=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
        '<main id="catalog-home"></main><aside id="catalog-progress"></aside>'})
      if(/^\/[a-z0-9-]+\.js$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    errors.push(url.origin)
    return route.abort()
  })
  await page.goto(origin)
  await page.evaluate(async ()=>{
    const {analyze}=await import('./catalog-engine.js')
    const {mount}=await import('./catalog-ui.js')
    const {createMemoryIndexBackend}=await import('./local-index.js')
    const {createCatalog}=await import('./catalog-store.js')
    const {createKnowledge}=await import('./catalog-knowledge.js')
    const {createResumeStore}=await import('./catalog-resume-store.js')
    const db=createMemoryIndexBackend()
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const identity={profileId:'device',prefix:'test',origin:'localhost'}
    const entries=[{id:'a',folder:true,name:'Films',parent:''},
      ...['Aube','Rivage','Horizons','Orbite','Brumes'].map((title,i)=>({
        id:'v'+i,name:title+'.'+(2011+i)+'.mkv',parent:'a'}))]
    const session={id:'synthetic',signal:new AbortController().signal,revision:1,access:'owner',entries,
      hasEntry:id=>entries.some(e=>e.id===id),
      refreshCatalogIndex:async()=>({at:Date.now()}),
      openResumeStore:()=>createResumeStore(session,key,identity,db),
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db),
      openMediaCatalog:()=>createCatalog(session,key,identity,null,db)}
    const {rows}=analyze(entries,['a'])
    const taskId=crypto.randomUUID()
    const seed=await session.openMediaCatalog()
    await seed.load()
    await seed.save(rows,{metadataTaskId:taskId,automaticRoots:['a'],followedRoots:['a'],consentChosen:true,
      onlineConfig:{profile:'standard',enabled:true,automatic:true,providers:['wikidata'],limits:{daily:1}}})
    seed.close()
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('endmii-editorial-rate-v1',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('rate')
      req.onerror=()=>reject(req.error)
      req.onsuccess=()=>{
        const tx=req.result.transaction('rate','readwrite')
        tx.objectStore('rate').put({families:{},generation:1,starts:[
          {time:Date.now()-60000,image:false,bytes:0,generation:1,status:200}],tasks:{}},1)
        tx.oncomplete=()=>{req.result.close();resolve()}
        tx.onabort=()=>reject(tx.error)
      }
    })
    window.requests=[]
    window.fetch=async input=>{
      requests.push(String(input))
      return Response.json({search:[]})
    }
    window.inspectTask=async()=>{
      const store=await session.openMediaCatalog()
      const {state}=await store.load()
      store.close()
      return {same:state.metadataTaskId===taskId,daily:state.onlineConfig.limits.daily,
        providers:state.onlineConfig.providers,calls:requests.length}
    }
    const view=mount(session,{index:()=>new Map(entries.map(e=>[e.id,e])),mediaProgress:()=>{},
      report:()=>{throw Error('catalog failure')}})
    await view.load()
    view.refresh()
    dispatchEvent(new Event('pageshow'))
  })
  const check=async (count,daily,calls)=>{
    const progress=page.locator('#catalog-progress')
    await progress.getByText(count+' recherches reportées').first().waitFor()
    const message=await progress.textContent()
    assert.match(message,/Budget local/)
    assert.doesNotMatch(message,/Wikidata — quota|erreur réseau/i)
    assert.deepEqual(await page.evaluate(()=>inspectTask()),{same:true,daily,providers:['wikidata'],calls})
    assert.deepEqual(errors,[])
  }
  await check(5,1,0)
  await page.getByRole('button',{name:'Gérer la bibliothèque',exact:true}).click()
  await page.locator('.mc-config > summary').click()
  await page.getByLabel('Budget local sur 24 h').fill('2')
  await page.getByRole('button',{name:'Appliquer le budget'}).click()
  await check(4,2,1)
  console.log('Budget local Chromium OK : cinq reports, une requête après hausse, tâche et consentement conservés')
  await page.context().close()
}
try{
  await checkDaily()
  await check({tag:'RC40',total:51,blocked:45,tv:45})
  await check({tag:'RC41',total:64,blocked:56,tv:12})
}finally{await browser.close()}
