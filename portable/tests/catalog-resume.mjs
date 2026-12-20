import test from 'node:test'
import assert from 'node:assert/strict'
import {createResume} from '../catalog-resume.js'

const intent=(id='a')=>({id,groupId:'g'+id,taskId:'task',ids:['1'],term:'Nord',kind:'series',provider:'TVmaze'})
function fixture(t){
  const ctx={now:1000,online:true,allowed:true,events:new EventTarget(),calls:[],data:[],view:[]}
  const queues=[]
  ctx.open=async(run=async()=>[])=>{
    const ctrl=new AbortController()
    ctx.ctrl=ctrl
    const queue=await createResume({signal:ctrl.signal,async openResumeStore(){
      return {async load(){return structuredClone(ctx.data)},async save(rows){
        if(ctx.full) throw Error('quota')
        ctx.data=structuredClone(rows)
      },close(){}}
    }},{resolve:()=>ctx.allowed,now:()=>ctx.now,random:()=>0,online:()=>ctx.online,events:ctx.events,
      change:rows=>{ctx.view=rows},run:async(item,signal)=>{
        ctx.calls.push(item)
        assert.equal(ctx.data.find(r=>r.id===item.id).status,'running')
        return run(item,signal)
      }})
    queues.push(queue)
    return queue
  }
  t.after(async()=>{for(const q of queues) await q.close()})
  return ctx
}
test('échéance persistante, résultats clonés et aucune répétition après fermeture',async t=>{
  const c=fixture(t)
  const q=await c.open(async()=>{throw {code:'limit',retryAt:91000}})
  await q.add(intent())
  await q.wake()
  assert.equal(c.view[0].retryAt,91000)
  await q.close()
  const next=await c.open(async()=>[{id:7}])
  await next.wake()
  assert.equal(c.calls.length,1)
  c.now=91000
  await next.wake()
  c.view[0].results.pop()
  assert.deepEqual(c.data[0].results,[{id:7}])
  await next.close()
  const last=await c.open()
  await last.wake()
  assert.equal(c.calls.length,2)
  assert.equal(c.view[0].status,'done')
})
test('hors ligne, doublon, trois essais au plus et expiration à 24 h',async t=>{
  const c=fixture(t)
  c.online=false
  const q=await c.open(async()=>{throw {code:'network'}})
  await q.add(intent())
  await q.add(intent())
  await q.wake()
  assert.equal(c.calls.length,0)
  c.online=true
  await q.wake()
  for(const ms of [5000,10000]){
    c.now+=ms
    await q.wake()
  }
  assert.equal(c.view[0].status,'failed')
  await q.wake()
  assert.equal(c.calls.length,3)
  c.now+=86400000
  await q.wake()
  assert.deepEqual(c.data,[])
})
test('annulation immédiate, refus des réponses tardives',async t=>{
  const c=fixture(t)
  const started=Promise.withResolvers(), delayed=Promise.withResolvers()
  const q=await c.open(async(_,signal)=>{started.resolve(signal);return delayed.promise})
  await q.add(intent())
  const work=q.wake(), signal=await started.promise
  const stop=q.cancel('a')
  assert.equal(signal.aborted,true)
  delayed.resolve([{name:'late'}])
  await Promise.all([stop,work])
  assert.deepEqual(c.data,[])
  assert.deepEqual(c.view,[])
})
test('interruption conserve la dépense et réévalue les droits avant reprise',async t=>{
  const c=fixture(t)
  const started=Promise.withResolvers(), delayed=Promise.withResolvers()
  const q=await c.open(async(_,signal)=>{started.resolve(signal);return delayed.promise})
  await q.add(intent())
  const work=q.wake(), signal=await started.promise
  c.ctrl.abort()
  assert.equal(signal.aborted,true)
  delayed.resolve([])
  await work
  const next=await c.open()
  assert.equal(c.view[0].reason,'interrupted')
  assert.equal(c.view[0].attempts,1)
  c.allowed=false
  c.now+=60000
  await next.wake()
  assert.deepEqual(c.data,[])
  assert.equal(c.calls.length,1)
})
test('stockage saturé avant départ et après réception',async t=>{
  const c=fixture(t)
  c.full=true
  const q=await c.open()
  await assert.rejects(q.add(intent()),{code:'storage'})
  assert.equal(c.calls.length,0)
  await q.close()
  c.full=false
  const next=await c.open(async()=>{c.full=true;return [{name:'lost'}]})
  await next.add(intent())
  await assert.rejects(next.wake(),{code:'storage'})
  assert.equal(c.view[0].reason,'storage')
  assert.equal(c.view[0].results,undefined)
  await assert.rejects(next.add(intent('b')),{code:'storage'})
})
test('bornes de la sélection et retrait collectif',async t=>{
  const c=fixture(t)
  c.online=false
  const q=await c.open()
  await Promise.all(Array.from({length:20},(_,i)=>q.add(intent(String(i)))))
  await assert.rejects(q.add(intent('21')),{code:'budget'})
  await q.cancelAll()
  assert.equal(c.data.length,0)
})
test('réveil automatique après retour en ligne et temporisation initiale',async t=>{
  const c=fixture(t)
  c.online=false
  const started=Promise.withResolvers()
  const q=await c.open(async()=>{started.resolve();return []})
  await q.add({...intent(),retryAt:2000})
  c.online=true
  await q.wake()
  assert.equal(c.calls.length,0)
  c.now=2000
  c.events.dispatchEvent(new Event('online'))
  await started.promise
  await q.wake()
  assert.equal(c.view[0].status,'done')
})
