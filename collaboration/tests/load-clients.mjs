// Independent plaintext models. Only the encrypted teamClient talks to Axum.
import assert from 'node:assert/strict'
import {teamClient} from '../../portable/team/client.mjs'

import {verifyMessage} from '../../portable/team/web-signatures.mjs'

const small=100*1024,large=2*1024*1024
function distribution(values){
  const sorted=values.slice().sort((a,b)=>a-b)
  const percentile=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(2))
  assert.ok(sorted.length)
  return {samples:sorted.length,p50:percentile(.5),p95:percentile(.95)}
}
function samples(){
  return {local:[],ack:[],convergence:[]}
}
export function clients(groups,request){
  assert.equal(groups.length,4)
  const metrics=new Map([[small,samples()],[large,samples()]])
  assert.ok(groups.every(group=>group.length===5))
  return workload(groups,request,metrics,i=>i%2?large:small)
}
function workload(groups,request,metrics,size,individual=false){
  const docs=groups.map((configs,i)=>{
    const bytes=size(i)
    const stats=metrics.get(individual?i:bytes)
    const chunks=[]
    for(let offset=0;offset<bytes;offset+=512*1024){
      chunks.push(('PRIVATE_LOAD_seed_'+i+'_'+offset+'_').padEnd(Math.min(512*1024,bytes-offset),'x'))
    }
    const peers=configs.map(config=>{
      const peer={start:null,outbox:new Map(),config}
      peer.client=teamClient({...config,outbox:peer.outbox,async request(route,...args){
        const reply=await request(route,...args)
        if(route==='append' && peer.start!==null) stats.ack.push(performance.now()-peer.start)
        return reply
      }})
      return peer
    })
    return {configs,i,peers,stats,chunks,base:chunks.slice().reverse().join(''),markers:[]}
  })
  const all=(doc,fn)=>Promise.all(doc.peers.map(({client})=>fn(client)))
  const across=fn=>Promise.all(docs.map(fn))
  const count=doc=>doc.chunks.length+doc.markers.length

  // Concurrent insertions at the same position can have any Yjs order.
  // Require identical order on every peer and exact membership independently.
  function check(doc,client){
    const text=client.text
    assert.equal(client.pending,0)
    assert.equal(client.after,count(doc))
    assert.ok(text.endsWith(doc.base))
    const marks=text.slice(0,-doc.base.length).split('|')
    assert.ok(marks.pop()==='')
    assert.ok(marks.sort().join('|')===doc.markers.slice().sort().join('|'))
    assert.ok(text===doc.peers[0].client.text)
  }
  async function converge(doc,timed=false){
    await all(doc,client=>client.sync())
    // A pull can finish while another author is still appending.
    await all(doc,client=>client.after<count(doc)?client.sync():undefined)
    const end=performance.now()
    for(const peer of doc.peers){
      check(doc,peer.client)
      if(timed){
        doc.stats.convergence.push(end-peer.start)
        peer.start=null
      }
    }
  }
  async function edit(doc,peers,timed=false,queued=1){
    await Promise.all(peers.map(async (peer,author)=>{
      const marker='PRIVATE_LOAD_'+doc.i+'_'+author+'_'+doc.markers.length
      doc.markers.push(marker)
      if(timed)peer.start=performance.now()
      await peer.client.insert(0,marker+'|')
      if(timed)doc.stats.local.push(performance.now()-peer.start)
      assert.equal(peer.client.pending,queued)
    }))
  }
  async function seed(doc){
    const writer=doc.peers[0].client
    for(const chunk of doc.chunks)await writer.insert(0,chunk)
    await writer.sync()
    await converge(doc)
  }
  return {
    seed:()=>across(seed),
    async warm(){
      // Each measured wave competes on just one document.
      for(const doc of docs){
        await seed(doc)
        for(let wave=0;wave<5;wave++){
          await edit(doc,doc.peers,true)
          await converge(doc,true)
        }
      }
    },
    async offline(){
      await across(async doc=>{
        await edit(doc,doc.peers)
        await edit(doc,doc.peers,false,2)
        await Promise.all(doc.peers.map(async peer=>{
          const {client,outbox,config}=peer
          await assert.rejects(client.sync(),{code:'OFFLINE'})
          assert.equal(outbox.size,2)
          for(const [id,message] of outbox){
            assert.ok(id===message.operation && message.device===config.device)
            assert.ok(!JSON.stringify(message).includes('PRIVATE_LOAD_'))
            assert.ok(await verifyMessage(message,new Map(config.authors).get(config.device)))
          }
          client.close()
          peer.outbox=structuredClone(outbox)
        }))
      })
    },
    async reconnect(link){
      for(const doc of docs){
        await Promise.all(doc.peers.map(async peer=>{
          const {config,outbox}=peer
          await link.replay(config,outbox)
          assert.equal(outbox.size,2)
          peer.client=teamClient({...config,request,outbox})
        }))
        await converge(doc)
      }
    },
    async round(){
      await across(doc=>edit(doc,doc.peers,true))
      await across(doc=>converge(doc,true))
    },
    async lose(){
      await across(doc=>edit(doc,doc.peers.slice(0,1)))
      const senders=docs.map(doc=>doc.peers[0].client)
      const results=await Promise.allSettled(senders.map(client=>client.sync()))
      assert.equal(results.filter(r=>r.status==='rejected').length,1)
      for(const [i,r] of results.entries()){
        if(r.status==='rejected')assert.equal(r.reason.code,'LOST_ACK')
        assert.equal(senders[i].pending,r.status==='rejected'?1:0)
      }
      await across(doc=>converge(doc))
    },
    stage:()=>across(doc=>edit(doc,doc.peers)),
    async interrupt(){
      const peers=docs.flatMap(doc=>doc.peers)
      const results=await Promise.allSettled(peers.map(({client})=>client.sync()))
      for(const [i,r] of results.entries()){
        assert.equal(r.status,'rejected')
        assert.equal(r.reason.code,'CRASH')
        assert.equal(peers[i].client.pending,1)
      }
    },
    recover:()=>across(doc=>converge(doc)),
    async verify(){
      await across(async doc=>{
        const fresh=teamClient({...doc.configs[0],request})
        try{
          await fresh.sync()
          check(doc,fresh)
          for(const peer of doc.peers)check(doc,peer.client)
        }finally{fresh.close()}
      })
    },
    counts:()=>docs.map(count),
    report:()=>Array.from(metrics,([index,{local,ack,convergence}])=>{
      const dimensions=individual?{seedBytes:size(index),editors:groups[index].length}:{seedBytes:index}
      assert.equal(local.length,ack.length)
      assert.equal(local.length,convergence.length)
      return {...dimensions,localMs:distribution(local),ackMs:distribution(ack),
        convergenceMs:distribution(convergence),targetsP95Ms:{local:50,convergence:500}}
    }),
    close(){for(const doc of docs)for(const peer of doc.peers)peer.client.close()}
  }
}

// Six independent documents share one offline window. The relay sees signed
// updates in reverse order before the original queues can retry them.
export function notes(groups,link){
  assert.deepEqual(groups.map(group=>group.length),[1,5,20,1,5,20])
  const metrics=new Map(groups.map((_,i)=>[i,samples()]))
  const run=workload(groups,link.request,metrics,i=>i<3?small:large,true)
  return {
    warm:run.warm,offline:run.offline,counts:run.counts,report:run.report,close:run.close,
    async recover(){
      await run.reconnect(link)
      await run.verify()
    }
  }
}
