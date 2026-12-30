// Only synthetic credentials on the local Axum fixture. Do not log payloads.
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {transport} from './load-http.mjs'

const scope=({org,space,doc})=>JSON.stringify([org,space,doc])
const pull=({org,space,doc,device},after)=>({org,space,doc,device,after,generation:1,epoch:1,channel:'text'})

export function link(groups){
  const configs=groups.flat()
  const original=configs.map(({org,space,doc,device,token})=>({org,space,doc,device,token}))
  assert.equal(original.length,52)
  const journals=new Map(groups.map(([config])=>[scope(config),new Map()]))
  assert.equal(journals.size,6)
  const before=transport(original)
  let current=before,offline=false,reconnected=false
  const stats={offline:0,expired:0,reversePairs:0,acknowledged:0,duplicates:0,verified:0}

  async function request(route,token,body){
    if(offline){
      stats.offline++
      throw Object.assign(Error('Relais déconnecté'),{code:'OFFLINE'})
    }
    const result=await current.request(route,token,body)
    if(route==='append'){
      const journal=journals.get(scope(body))
      const {seq}=result
      assert(journal && Number.isSafeInteger(seq) && seq>0)
      const entry={...body,seq}
      if(journal.has(seq)){
        assert(isDeepStrictEqual(journal.get(seq),entry),'Accusé divergent')
        stats.duplicates++
      }else journal.set(seq,entry)
      stats.acknowledged++
    }
    return result
  }

  async function cut(){
    assert(!offline && !reconnected)
    offline=true
    await before.stop()
  }
  async function resume(){
    assert(offline && !reconnected)
    current=transport([...original,...configs])
    await current.start()
    await Promise.all(original.map(async config=>{
      await assert.rejects(current.request('pull',config.token,pull(config,0)),{status:401})
      stats.expired++
    }))
    reconnected=true
    offline=false
  }
  async function replay(config,outbox){
    assert(reconnected && outbox.size===2)
    const [first,second]=outbox.values()
    assert(first.operation!==second.operation)
    for(const record of [first,second]){
      assert(record.device===config.device && scope(record)===scope(config))
    }
    // Send the dependent update first, repeat it and then deliver its parent.
    const send=body=>request('append',config.token,body)
    const later=await send(second)
    assert.equal((await send(second)).seq,later.seq)
    assert((await send(first)).seq>later.seq)
    stats.reversePairs++
  }
  async function verify(){
    assert.equal(stats.expired,original.length)
    assert.equal(stats.reversePairs,original.length)
    assert.equal(stats.duplicates,3*original.length)
    await Promise.all(groups.map(async ([config])=>{
      const journal=journals.get(scope(config))
      const seen=new Set()
      let cursor=0
      for(;;){
        const {messages,more}=await request('pull',config.token,pull(config,cursor))
        assert(Array.isArray(messages) && messages.length<=128)
        for(const entry of messages){
          assert(isDeepStrictEqual(entry,journal.get(++cursor)),'Opération acquittée absente ou altérée')
          const id=JSON.stringify([entry.device,entry.operation])
          assert(!seen.has(id))
          seen.add(id)
        }
        if(!more)break
        assert(messages.length>0 && cursor<=journal.size)
      }
      assert.equal(cursor,journal.size)
      stats.verified+=cursor
    }))
    assert.equal(stats.verified+stats.duplicates,stats.acknowledged)
  }
  return {
    start:()=>before.start(),cut,resume,verify,replay,request,
    report:()=>({...stats,before:before.report(),after:reconnected?current.report():null}),
    close:()=>current.stop()
  }
}
