import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,createHmac} from 'node:crypto'
import {createPairTransport,openPairTransport} from '../direct-s3.js'

const config={url:'https://demo.s3.eu-west-1.amazonaws.com',username:'alice',
  region:'eu-west-1',accessKey:'demo',secretKey:'fakeSecret'}
const id='c'.repeat(64)
const prefix='guuu-portable-v1/'+'d'.repeat(64)+'/'
const bytes=new Uint8Array([0,5,9])
const mac=(key,value)=>createHmac('sha256',key).update(value).digest()
const hash=value=>createHash('sha256').update(value).digest('hex')

function verify(url,options){
  const {method,headers,body}=options
  assert.equal(options.credentials,'omit')
  assert.equal(options.redirect,'error')
  assert.equal(options.referrerPolicy,'no-referrer')
  assert.equal(options.cache,'no-store')
  const parsed=new URL(url)
  const q=parsed.searchParams
  const stamp=q.get('X-Amz-Date')
  const scope=stamp.slice(0,8)+'/eu-west-1/s3/aws4_request'
  const fields={host:parsed.host}
  if(method==='PUT'){
    assert.equal(body.size,16384)
    assert.equal(headers['if-none-match'],'*')
    Object.assign(fields,{'content-length':body.size,'if-none-match':'*'})
  }
  const names=Object.keys(fields).sort()
  assert.equal(q.get('X-Amz-Expires'),'120')
  assert.equal(q.get('X-Amz-SignedHeaders'),names.join(';'))
  assert.equal(q.get('X-Amz-Credential'),'demo/'+scope)
  const signature=q.get('X-Amz-Signature')
  q.delete('X-Amz-Signature')
  q.sort()
  const canonical=[method,parsed.pathname,q.toString(),names.map(k=>k+':'+fields[k]+'\n').join(''),
    names.join(';'),'UNSIGNED-PAYLOAD'].join('\n')
  const key=scope.split('/').reduce(mac,'AWS4'+config.secretKey)
  assert.equal(signature,mac(key,['AWS4-HMAC-SHA256',stamp,scope,hash(canonical)].join('\n')).toString('hex'))
}

for(const root of [prefix,'guuu/v2/'+'b'.repeat(64)+'/']) test('Échange borné '+root,async t=>{
  const saved=new Map(),deleted=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const path=new URL(url).pathname
    const slot=path.split('/').pop()
    assert.equal(path,'/'+root+'pair/'+id+'/'+slot)
    if(options.method==='DELETE'){
      assert.equal(options.headers['if-match'],'"etag"')
      assert.match(options.headers.Authorization,/SignedHeaders=host;if-match;/)
      deleted.push(slot)
      return new Response(null,{status:204})
    }
    verify(url,options)
    if(options.method==='GET'){
      return saved.has(slot)?new Response(saved.get(slot)):new Response(null,{status:403})
    }
    if(saved.has(slot)) return new Response(null,{status:412})
    saved.set(slot,options.body)
    return new Response(null,{status:204,headers:slot==='offer'?{ETag:'"etag"'}:{}})
  })
  const sender=await createPairTransport(config,root,id)
  const ticket=structuredClone(sender.ticket)
  assert.equal(JSON.stringify(ticket).includes(config.secretKey),false)
  const offer=openPairTransport({...ticket,signatures:ticket.signatures.slice(0,1)})
  const receiver=openPairTransport(ticket)
  await assert.rejects(offer.get('offer'),{status:403})
  await assert.rejects(offer.put('answer',bytes))
  assert.equal(await sender.get('answer'),null)
  assert.equal(await sender.get('accept'),null)
  assert.equal(await receiver.get('deliver'),null)
  for(const slot of ['offer','answer','accept','deliver']){
    const [writer,reader]=['offer','deliver'].includes(slot)?[sender,receiver]:[receiver,sender]
    await assert.rejects(writer.get(slot))
    await assert.rejects(reader.put(slot,bytes))
    await writer.put(slot,bytes)
    await assert.rejects(writer.put(slot,bytes),{code:'exists'})
    assert.deepEqual(await reader.get(slot),bytes)
  }
  assert.deepEqual(await offer.get('offer'),bytes)
  assert.equal(await sender.cleanup(),1)
  assert.equal(await sender.cleanup(),0)
  assert.deepEqual(deleted,['offer'])
})

test('Chemins, expiration, taille, redirection et absence de fuite',async t=>{
  const sender=await createPairTransport(config,prefix,id)
  const {ticket,expires}=sender
  const calls=t.mock.method(globalThis,'fetch',async url=>{throw Error(url)})
  for(const change of [{id:'../x'},{prefix:prefix+'journal/'},{url:'http://bucket.example.org'},
    {url:'https://bucket.example.local'},{issued:ticket.issued+120000},{signatures:[]},{secretKey:'x'}])
    assert.throws(()=>openPairTransport({...ticket,...change}))
  await assert.rejects(sender.put('offer',new Uint8Array(16381)))
  await assert.rejects(sender.put('../account.key',bytes))
  await assert.rejects(sender.get('journal'))
  assert.equal(calls.mock.callCount(),0)
  await assert.rejects(sender.get('answer'),e=>!e.message.includes('https:') && !e.message.includes('Signature'))
  calls.mock.mockImplementation(async()=>new Response(new Uint8Array(16385)))
  await assert.rejects(sender.get('answer'))
  calls.mock.mockImplementation(async()=>new Response(null,{status:302,headers:{Location:config.url}}))
  await assert.rejects(sender.get('answer'),{status:302})
  t.mock.method(Date,'now',()=>expires)
  assert.throws(()=>openPairTransport(ticket),{code:'expired'})
  await assert.rejects(sender.get('answer'),{code:'expired'})
  assert.equal(calls.mock.callCount(),3)
})
