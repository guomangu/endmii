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
try{
  await check({tag:'RC40',total:51,blocked:45,tv:45})
  await check({tag:'RC41',total:64,blocked:56,tv:12})
}finally{await browser.close()}
