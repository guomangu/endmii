import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHmac,createHash} from 'node:crypto'

const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',accessKey:'demo',secretKey:'fixture'}
const prefix='guuu-portable-v1/'+'a'.repeat(64)+'/',key='journal/'+'b'.repeat(64)
const messages=[]
const port={postMessage:raw=>messages.push(JSON.parse(raw))}
globalThis.location=new URL('http://127.0.0.1:1420/portable/')
globalThis.window={takeGuuuJournal:()=>port}
window.top=window
const {S3}=await import('../s3.js')
const reply=(id,status,body='')=>port.onmessage({data:JSON.stringify({id,status,body})})
async function receive(count=1){
  for(let i=0;i<200 && messages.length<count;i++) await new Promise(resolve=>setTimeout(resolve,1))
  assert.equal(messages.length,count)
  return messages.splice(0)
}

test('Canal natif · destinations, signature, isolation, refus et annulation',async t=>{
  const fallback=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    fallback.push(url)
    assert.ok(options.headers.Authorization)
    return new Response(options.method==='PUT'?null:Uint8Array.of(7))
  })
  const store=new S3(config,prefix)
  assert.ok(store.nativeJournal)
  await store.get(key,16384)
  await store.get('account.key',184,true)
  await store.get('data/'+'b'.repeat(64)+'/0',16384,true)
  await store.get(key,100,true)
  await store.put(key,Uint8Array.of(3))
  await new S3({...config,url:config.url+'.invalid'},prefix).get(key,16384,true)
  assert.equal(fallback.length,6)
  assert.equal(messages.length,0)
  const first=store.get(key,16384,true)
  const [req]=await receive()
  assert.deepEqual(Object.keys(req).sort(),['authorization','date','id','url'])
  assert.equal(req.url,config.url+'/'+prefix+key)
  const fields='host;x-amz-content-sha256;x-amz-date'
  const hash=createHash('sha256').digest('hex')
  const canonical=['GET','/'+prefix+key,'','host:'+new URL(config.url).host,
    'x-amz-content-sha256:'+hash,'x-amz-date:'+req.date,'',fields,hash].join('\n')
  const scope=[req.date.slice(0,8),config.region,'s3','aws4_request']
  let raw='AWS4'+config.secretKey
  for(const field of scope) raw=createHmac('sha256',raw).update(field).digest()
  const msg=['AWS4-HMAC-SHA256',req.date,scope.join('/'),createHash('sha256').update(canonical).digest('hex')].join('\n')
  assert.equal(req.authorization,'AWS4-HMAC-SHA256 Credential=demo/'+scope.join('/')+
    ', SignedHeaders='+fields+', Signature='+createHmac('sha256',raw).update(msg).digest('hex'))
  const second=store.get(key,16384,true)
  const [other]=await receive()
  reply(other.id,403)
  await assert.rejects(second,{status:403})
  reply(req.id,200,'AQI=')
  assert.deepEqual(await first,Uint8Array.of(1,2))
  const controller=new AbortController()
  const stopped=new S3(config,prefix,controller.signal).get(key,16384,true)
  const [job]=await receive()
  controller.abort()
  await assert.rejects(stopped,{name:'AbortError'})
  assert.deepEqual(messages.shift(),{id:job.id,cancel:true})
  reply(job.id,200,'Ag==')
  assert.equal(fallback.length,6)
  const broken=store.get(key,16384,true)
  const [last]=await receive()
  reply(last.id,0)
  assert.deepEqual(await broken,Uint8Array.of(7))
  assert.equal(store.nativeJournal,false)
  assert.equal(fallback.length,7)
})
