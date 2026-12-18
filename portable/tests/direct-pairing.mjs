import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sendPairing,receivePairing} from '../pairing.js'
import {randomId} from '../crypto.js'
import {LinkError} from '../links.js'

const webBase='https://guuv.fr/'
const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'AKIA1234567890123456',secretKey:randomId(),reference:'guuu/v2/'+randomId()+'/'}
const incoming={webBase,origin:config.url,confirmed:true}

async function setup(t,base=webBase){
  const files=new Map(),calls=[]
  t.mock.method(globalThis,'fetch',async(address,{method,headers,body})=>{
    const url=new URL(address),slot=url.pathname.split('/').at(-1)
    calls.push([method,slot,url.origin])
    if(url.origin!==config.url) throw Error()
    if(method==='GET') return files.has(slot)?new Response(files.get(slot)):new Response(null,{status:403})
    if(method==='DELETE'){
      assert.equal(new Headers(headers).get('if-match'),'"test"')
      files.delete(slot)
      return new Response(null,{status:204})
    }
    assert.equal(method,'PUT')
    assert.equal(new Headers(headers).get('if-none-match'),'*')
    if(files.has(slot)) return new Response(null,{status:412})
    files.set(slot,body)
    return new Response(null,{headers:{etag:'"test"'}})
  })
  const password=randomId()
  const sender=await sendPairing({...config,password},undefined,undefined,base)
  const {inspectIncoming}=await import('../access-file.js')
  const {fragment}=await inspectIncoming(sender.url)
  assert.ok(fragment.startsWith('#pair=s3.'))
  assert.ok(!sender.url.includes(config.secretKey))
  return {sender,files,calls,receive:(route={...incoming,webBase:base})=>receivePairing(fragment,undefined,route)}
}

for(const base of [webBase,null]) test((base?'Site · ':'Code · ')+'Association S3 directe, une réponse gagnante, deux accords, aucun relais',async t=>{
  const {sender,files,calls,receive}=await setup(t,base)
  for(const changed of [{confirmed:false},{webBase:'https://guuv.fr/portable/'},{origin:'https://other.example.org'}])
    await assert.rejects(receive({...incoming,...changed}),LinkError)
  assert.equal(calls.length,1)
  const results=await Promise.allSettled([receive(),receive()])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'exists')
  const receiver=results.find(r=>r.status==='fulfilled').value
  assert.equal(receiver.code,await sender.waitCode())
  await assert.rejects(sender.deliver(false),LinkError)
  await assert.rejects(receiver.accept(false),LinkError)
  assert.deepEqual([...files.keys()],['offer','answer'])
  let cleanup
  const schedule=globalThis.setTimeout
  t.mock.method(globalThis,'setTimeout',(fn,delay,...args)=>{
    if(!cleanup && delay>100000){cleanup=fn;return {unref(){}}}
    return schedule(fn,delay,...args)
  })
  const [delivered]=await Promise.all([receiver.accept(true),sender.deliver(true)])
  assert.deepEqual(delivered,config)
  await assert.rejects(sender.deliver(true),LinkError)
  await assert.rejects(receiver.accept(true),LinkError)
  await assert.rejects(receive(),{code:'exists'})
  assert.ok(calls.every(([,slot,origin])=>origin===config.url && ['offer','answer','accept','deliver'].includes(slot)))
  for(const blob of files.values()) assert.ok(!(await blob.text()).includes(config.secretKey))
  await cleanup()
  assert.deepEqual([...files.keys()],['answer','accept'])
})

test('Un faux accord bloque la remise des clés',async t=>{
  const {sender,files,receive}=await setup(t)
  const receiver=await receive()
  await sender.waitCode()
  files.set('accept',files.get('answer'))
  await assert.rejects(sender.deliver(true),LinkError)
  assert.ok(!files.has('deliver'))
  await receiver.cancel()
})

test('Annulation ciblée et refus après expiration',async t=>{
  const {sender,files,calls,receive}=await setup(t)
  await sender.cancel()
  assert.equal(files.size,0)
  assert.deepEqual(calls.map(c=>c[0]),['PUT','DELETE'])
  await assert.rejects(sender.waitCode(),LinkError)
  t.mock.method(Date,'now',()=>sender.expires+1)
  await assert.rejects(receive(),{code:'expired'})
  assert.equal(calls.length,2)
})

test('Une référence incohérente est refusée avant publication',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error()})
  await assert.rejects(sendPairing(config,undefined,undefined,webBase,'guuu/v2/'+randomId()+'/'),LinkError)
  assert.equal(fetch.mock.callCount(),0)
})
