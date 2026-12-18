import test from 'node:test'
import assert from 'node:assert/strict'
import {reconnect,pollAllowed} from '../reconnect.js'
import {synchronize} from '../sync.js'
import {TransferQueue} from '../transfers.js'
import {artwork} from '../artwork.js'
import {open} from '../engine.js'
import {S3} from '../s3.js'

const failure=status=>Object.assign(new Error('test'),{status})
test('Actualisation manuelle limitée, refus définitif et arrêt à la fermeture',async t=>{
  const delays=[]
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 1})
  let calls=0
  const session={async refresh(){calls++;throw failure(503)}}
  await assert.rejects(reconnect(session))
  assert.equal(calls,4)
  assert.deepEqual(delays,[1000,2000,4000])
  session.refresh=async()=>{calls++;throw failure(403)}
  await assert.rejects(reconnect(session))
  assert.equal(calls,5)
  assert.equal(pollAllowed(session),false)
  const controller=new AbortController()
  session.signal=controller.signal
  session.refresh=async()=>{calls++;throw failure(0)}
  await assert.rejects(reconnect(session,{report:()=>controller.abort()}),{name:'AbortError'})
  assert.equal(calls,6)
})

test('Synchronisation automatique bornée, horloge monotone et suspension de page',async t=>{
  globalThis.window=new EventTarget()
  globalThis.document=new EventTarget()
  t.after(()=>{delete globalThis.window;delete globalThis.document})
  let now=0,calls=0,poll
  t.mock.method(performance,'now',()=>now)
  t.mock.method(globalThis,'setInterval',fn=>{poll=fn;return 1})
  t.mock.method(globalThis,'clearInterval',()=>{poll=null})
  const session={async refresh(){calls++;throw failure(503)}}
  const close=synchronize(()=>session,()=>{},()=>{})
  for(const ms of [0,1,30000,60000,90000,120000,210000,999999]){
    now=ms
    await poll()
  }
  assert.equal(calls,4)
  session.refresh=async()=>{calls++}
  await reconnect(session)
  assert.equal(pollAllowed(session),true)
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(poll,null)
  window.dispatchEvent(new Event('pageshow'))
  await poll()
  assert.equal(calls,6)
  session.refresh=async()=>{calls++;throw failure(403)}
  await poll()
  await poll()
  assert.equal(calls,7)
  session.locked=true
  await poll()
  assert.equal(calls,7)
  close()
  assert.equal(poll,null)
})

test('Une lecture ralentit les transferts aux limites de blocs',async t=>{
  const delays=[]
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{delays.push(ms);queueMicrotask(fn);return 1})
  let playing=true
  const queue=new TransferQueue(()=>{},()=>playing)
  await new Promise(resolve=>queue.enqueue('lot',async control=>{
    await control.wait()
    playing=false
    await control.wait()
    resolve()
  }))
  assert.deepEqual(delays,[120])
})

test('Import avec audio endommagé puis titre local, sans accès supplémentaire aux blocs',async t=>{
  const data=new Map(),reads=[]
  t.mock.method(S3.prototype,'list',async prefix=>[...data.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>{reads.push(path);return data.get(path)?.slice()})
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(data.has(path)) throw Object.assign(Error(),{code:'exists'})
    data.set(path,bytes.slice())
  })
  const session=await open({url:'https://demo.s3.example.invalid',region:'eu-west-1',
    username:'demo',accessKey:'demo',secretKey:'demo'},'mot de passe factice',{create:true})
  t.after(()=>session.lock())
  const tag=Buffer.from('4944330300000000000e5449543200000004000003616263','hex')
  await session.upload('',[new File(['ID3'],'cassé.mp3'),new File([tag],'test.mp3',{type:'audio/mpeg'})])
  assert.equal(session.entries.length,2)
  assert.equal(session.sampleEntries(1).length,1)
  assert.deepEqual(Object.keys(session.sampleEntries()[0]).sort(),['id','size'])
  let tags
  await artwork(session,session.entries.find(e=>e.name==='test.mp3'),{cacheOnly:true,onTags:value=>{tags=value}})
  assert.equal(tags.title,'abc')
  assert.ok(!reads.some(path=>path.startsWith('data/')))
})

test('Annuler une actualisation interrompt le signal transmis sans fermer le compte',async()=>{
  const account=new AbortController(),operation=new AbortController()
  let cancelled
  const session={signal:account.signal,async refresh(report,full,signal){
    assert.equal(full,true)
    operation.abort()
    cancelled=signal?.aborted
  }}
  await assert.rejects(reconnect(session,{signal:operation.signal}),{name:'AbortError'})
  assert.equal(cancelled,true)
  assert.ok(!account.signal.aborted && pollAllowed(session))
})
