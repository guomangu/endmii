import test from 'node:test'
import assert from 'node:assert/strict'
import {createResumeStore} from '../catalog-resume-store.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {configureOnline,resumeSearches} from '../catalog-transport.js'

for(const [status,provider,kind] of [[429,'tvmaze','series'],[503,'wikidata','film']]){
  test('Encrypted retry survives '+status+' and vault closure without an early request',async t=>{
    const db=createMemoryIndexBackend(), identity={profileId:'synthetic',prefix:'test',origin:'localhost'}
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status,headers:{'retry-after':'120'}}))
    let state,allowed=true
    const open=async()=>{
      const controller=new AbortController()
      const session={id:'synthetic',access:'owner',signal:controller.signal,hasEntry:()=>allowed,
        openResumeStore:()=>createResumeStore(session,key,identity,db),
        openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
      configureOnline(session,{enabled:true,providers:[provider],profile:'standard'})
      const queue=await resumeSearches(session,{resolve:()=>true,change:rows=>{state=rows}})
      t.after(()=>controller.abort())
      return queue
    }
    const task={id:'test',taskId:'task'+status,groupId:'series',provider,kind,ids:['1'],term:'Unique title'}
    const q=await open()
    const before=Date.now()
    await q.add(task)
    await q.wake()
    assert.equal(state[0].reason,status===429?'limit':'network')
    assert.equal(state[0].attempts,1)
    assert.ok(state[0].retryAt>=before+120000)
    assert.equal(fetch.mock.callCount(),1)
    await q.close()
    assert.equal(db._raw.size,1)
    for(const entry of db._raw.values()) assert.equal(Buffer.from(entry.active.cipher).includes(task.term),false)
    const next=await open()
    await next.wake()
    assert.equal(state[0].status,'waiting')
    assert.equal(fetch.mock.callCount(),1)
    allowed=false
    await next.wake()
    assert.deepEqual(state,[])
    await next.close()
    await (await open()).close()
    assert.deepEqual(state,[])
  })
}
