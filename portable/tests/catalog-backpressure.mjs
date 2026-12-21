import test from 'node:test'
import assert from 'node:assert/strict'
import {autoEnrich} from '../catalog-batch.js'
import {settings} from '../catalog-plan.js'
import {configureOnline} from '../catalog-transport.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'

const series={id:'a',type:'series',title:'Horizon',group:'g',year:2011}
const config=settings({profile:'standard',enabled:true,automatic:true,providers:['tvmaze','wikidata']})

test('Wikidata suspend cinq films, TVmaze continue et le redémarrage respecte la pause',async t=>{
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend(), identity={profileId:'synthetic',origin:'localhost',prefix:'test'}
  const calls=[],deadline=Date.now()+180000
  t.mock.method(globalThis,'fetch',async url=>{
    const host=new URL(url).hostname
    calls.push(host)
    return host==='www.wikidata.org'
      ?Response.json({error:{code:'ratelimited'}},{headers:{'Retry-After':'180'}})
      :Response.json([])
  })
  const groups=['Aube','Orbite','Mars','Lune','Midi'].map((title,i)=>[{id:'v'+i,group:'g'+i,type:'film',title,year:2020}])
  async function run(groups){
    const controller=new AbortController()
    const session={id:'synthetic',signal:controller.signal,access:'owner',
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
    configureOnline(session,config)
    try{return await autoEnrich({session,groups,config,allowed:()=>true,taskId:crypto.randomUUID(),signal:session.signal})}
    finally{controller.abort()}
  }
  const first=await run([...groups,[series]])
  assert.deepEqual(calls.sort(),['api.tvmaze.com','www.wikidata.org'])
  for(const stats of [first,await run(groups)]){
    assert.equal(stats.failures.wikidata.limit,1)
    assert.equal(stats.deferred,5)
    assert.ok(stats.retryAt>=deadline)
    assert.ok(!stats.dailyBudget)
  }
  assert.equal(calls.length,2)
})
