import {test} from 'node:test'
import assert from 'node:assert/strict'
import {retryDelay,transferRetry,S3Error} from '../s3.js'

test('S3 limite les reprises et respecte Retry-After',()=>{
  for (const status of [0,408,429,500,502,503,504]) {
    for(let i=0;i<3;i++) assert.ok(retryDelay(status,i)<500*2**i)
    assert.equal(retryDelay(status,3),null)
    assert.equal(retryDelay(status,1,'4'),4000)
    assert.equal(retryDelay(status,0,'30'),null)
  }
  for(const status of [undefined,400,401,403,404,409,412,507]) assert.equal(retryDelay(status,0),null)
})

test('Lots : relance bornée à 30 minutes et refus définitifs sans attente',async t=>{
  let now=0
  const delays=[]
  t.mock.method(Date,'now',()=>now)
  t.mock.method(globalThis,'setTimeout',(callback,ms)=>{
    assert.ok(ms>0 && Number.isFinite(ms))
    assert.ok(delays.length<2000,'Relances sans borne')
    delays.push(ms)
    now+=ms
    queueMicrotask(callback)
    return 0
  })
  const fail=status=>{throw Object.assign(new S3Error('indisponible'),{status})}
  for(const status of [undefined,400,401,403,404,409,412,507]){
    let calls=0
    await assert.rejects(transferRetry(async()=>{calls++;fail(status)}),error=>error.status===status)
    assert.equal(calls,1)
  }
  assert.equal(delays.length,0)
  for(const status of [0,408,429,500,502,503,504]){
    let calls=0
    const before=now
    assert.equal(await transferRetry(async()=>++calls===1?fail(status):42),42)
    assert.equal(calls,2)
    assert.ok(now>before)
  }
  now=0
  const warnings=[]
  await assert.rejects(transferRetry(async()=>fail(503),{
    warning:message=>warnings.push(message)
  }),/30 min/)
  assert.ok(warnings.length)
  assert.equal(now,30*60*1000)
})

test('Lots : annuler pendant une attente empêche toute nouvelle requête',async t=>{
  const stop=new AbortController()
  let calls=0
  const waiting=Promise.withResolvers()
  t.mock.method(globalThis,'setTimeout',()=>{waiting.resolve();return 0})
  const run=transferRetry(async()=>{
    calls++
    throw Object.assign(new S3Error('réseau coupé'),{status:0})
  },{signal:stop.signal})
  await Promise.race([waiting.promise,run])
  stop.abort()
  await assert.rejects(run,{name:'AbortError'})
  assert.equal(calls,1)
})
