import test from 'node:test'
import assert from 'node:assert/strict'
import {plans} from '../catalog-batch.js'
import {scopedProvider} from '../catalog-online.js'
import {configureOnline} from '../catalog-transport.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'

const config={enabled:true,profile:'standard',providers:['tvmaze','wikidata']}
const series={id:'a',group:'g',title:'Horizon',type:'series'}
test('Sélection ciblée · décisions protégées, ambiguïtés et identités divergentes',()=>{
  const locked={...series,editorial:{id:5,provider:'TVmaze'}}
  const groups=[[series],[locked],[{...series,title:'a/b'}],[{...series,review:true}],
    [{...series,pinned:true}],[locked,{...locked,editorial:{id:7,provider:'TVmaze'}}]]
  function select(goal){return [...plans(groups,config,r=>!r.pinned,goal)].filter(Boolean).map(p=>p.term)}
  assert.deepEqual(select('essential'),['Horizon'])
  assert.deepEqual(select('summary'),['Horizon','5'])
  assert.deepEqual(select('image'),[])
})
test('A02–A04 · 80 abonnés, réouverture et réutilisation d’une liste chiffrée hors réseau',async t=>{
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend(), identity={profileId:'synthetic',origin:'localhost',prefix:'test'}
  const show={id:123,name:'Horizon',_embedded:{episodes:[{id:2,season:1,number:2,name:'Suite'}]}}
  const urls=[]
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(init.credentials,'omit')
    urls.push(url)
    assert.equal(new URL(url).host,'api.tvmaze.com')
    return Response.json(url.includes('/search/')?[{show:{id:123,name:'Horizon'}}]:show)
  })
  for(const n of [80,1]){
    const ctrl=new AbortController()
    const session={id:'synthetic',signal:ctrl.signal,access:'owner',
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
    configureOnline(session,config)
    const all=Array.from({length:n},()=>scopedProvider(session,{
      taskId:'selection',groupId:'series',signal:new AbortController().signal,allowed:()=>true}))
    const lists=await Promise.all(all.map(a=>a.search('Horizon','series')))
    const result=await Promise.all(all.map((a,i)=>a.details({...lists[i][0],provider:'TVmaze'})))
    assert.equal(result.length,n)
    for(const item of result) assert.equal(item.episodes[0].number,2)
    assert.equal(urls.length,2)
    for(const a of all) a.close()
    ctrl.abort()
  }
})
test('A08/A12 · intention opaque durable avant départ, puis compte rendu sans titre',async()=>{
  const {createMemoryLedger,createScheduler}=await import('../catalog-scheduler.js')
  const ledger=createMemoryLedger(), scheduler=createScheduler({ledger})
  const snapshot=()=>ledger(state=>({record:state.starts[0]}))
  const spec={provider:'tvmaze',url:'https://api.tvmaze.com/search/shows?q=Secret',
    scope:'synthetic',taskId:'taskSecret',groupId:'groupSecret',operation:'search',profile:'standard',allowed:()=>true}
  await scheduler.run(spec,async()=>{
    assert.equal((await snapshot()).record.status,null)
    return new Response('',{status:429,headers:{'retry-after':'60'}})
  })
  const {record}=await snapshot()
  assert.equal(record.status,429)
  assert.ok(record.retryAt>=record.finished+60000)
  assert.doesNotMatch(JSON.stringify(record),/Secret|http|synthetic/)
  assert.equal(scheduler.stats().limited,1)
  scheduler.close()
})

test('G21 · le plan et le lot isolent les épisodes ambigus sans exposer leurs titres',async()=>{
  const {requestPlan,settings}=await import('../catalog-plan.js')
  const rows=Array.from({length:100},(_,n)=>({...series,id:String(n)}))
  const input=[[{...series,title:'Privé',review:true},{...series,pinned:true},
    {...series,rejectedGroups:['g']},{...series,conflicts:[{}]},...rows]]
  const iterator=requestPlan(input,settings(config),()=>true)
  const {eligible,files,isolated}=iterator.next().value
  assert.deepEqual([eligible,files,isolated],[1,104,4])
  const jobs=[...plans(input,config,()=>true,'essential')].filter(Boolean)
  assert.equal(jobs.length,1)
  assert.equal(jobs[0].term,'Horizon')
  assert.deepEqual(jobs[0].list,rows)
})
