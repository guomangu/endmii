import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3,rangeDelay} from '../s3.js'
import {openLink} from '../links.js'
import {linkOrigin} from '../link-origin.js'
import {rangeFailure} from '../media-range.js'
import {randomId} from '../crypto.js'

test('MED-09 • dix coupures par identité, même bloc chiffré sans nouvelle autorisation',async t=>{
  const config={url:'https://demo.s3.eu-west-1.amazonaws.com',region:'eu-west-1',
    username:'demo',accessKey:'sample-key',secretKey:randomId()}
  const objects=new Map(),reads=[],delays=[]
  const ticket={id:randomId(),token:randomId(),readKey:randomId()}
  let manifest,requests=0,failures=[],corrupt=false
  const get=S3.prototype.get
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'put',async(key,value)=>{
    if(objects.has(key))throw Object.assign(Error(),{code:'exists'})
    objects.set(key,value.slice())
  })
  t.mock.method(S3.prototype,'get',function(key,...args){
    if(key.startsWith('data/'))return get.call(this,key,...args)
    return Promise.resolve(objects.get(key)?.slice())
  })
  t.mock.method(globalThis,'fetch',async(address,options)=>{
    const url=new URL(address)
    if(options.method==='POST'){
      requests++
      if(url.pathname==='/portable/links'){
        manifest={box:JSON.parse(options.body).box,expires:Date.now()+3600000,version:1}
        return Response.json(ticket)
      }
      if(url.pathname==='/portable/links/read')return Response.json(manifest)
    }
    assert.ok(options.method==='GET' && url.origin===config.url)
    const path=url.pathname.slice(url.pathname.indexOf('/data/')+1)
    reads.push({path,signature:url.search})
    const status=failures.shift()
    if(status===0)throw new TypeError()
    if(status)return new Response(null,{status})
    const bytes=objects.get(path).slice()
    if(corrupt)bytes[30]^=1
    return new Response(bytes)
  })
  const owner=await open(config,randomId(),{create:true})
  t.after(()=>owner.lock())
  await owner.upload('',[new File([new Uint8Array(4*1024**2),'tail'],'record.bin')])
  const id=owner.entries[0].id
  const link=await owner.shareLink([id],{origin:linkOrigin(),ttl:3600})
  const guest=await openLink(new URL(link.url).hash)
  t.after(()=>guest.lock())
  const timer=globalThis.setTimeout
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms>=15000)return timer(fn,ms,...args)
    delays.push(ms)
    return timer(fn,0,...args)
  })
  for(const session of [owner,guest]){
    const read=async control=>{
      const result=await session.chunks(id,1,{mediaRange:true,...control}).next()
      assert.equal(new TextDecoder().decode(result.value),'tail')
    }
    for(const failure of [0,503,502,504,408,429,500,0,503,0]){
      const at=reads.length
      failures=[failure]
      const events=[]
      await read({onState:event=>events.push(event)})
      assert.deepEqual(events,['retrying'])
      assert.equal(reads.length-at,2)
      assert.ok(reads.slice(at).every(r=>r.path==='data/'+id+'/1'))
      if(session===guest)assert.ok(reads[at].signature && reads[at].signature===reads[at+1].signature)
    }
    delays.length=0
    failures=[503,503,503,503]
    await assert.rejects(read(),e=>rangeFailure(e)==='network')
    assert.ok(delays.length===3 && delays[0]>=250 && delays[1]>delays[0] && delays[2]>delays[1])
    const stop=new AbortController()
    failures=[503]
    const before=reads.length
    await assert.rejects(read({signal:stop.signal,onState:()=>stop.abort()}),{name:'AbortError'})
    assert.equal(reads.length,before+1)
    failures=[404]
    await assert.rejects(read(),e=>rangeFailure(e)==='missing')
    corrupt=true
    await assert.rejects(read(),e=>rangeFailure(e)==='integrity')
    corrupt=false
    failures=[403]
    await assert.rejects(read(),e=>rangeFailure(e)==='denied')
    assert.equal(reads.length,before+4)
  }
  assert.ok(owner.locked)
  const before=reads.length
  t.mock.method(Date,'now',()=>guest.expires+1)
  await assert.rejects(guest.chunks(id,1,{mediaRange:true}).next(),{code:'expired'})
  assert.ok(guest.locked)
  assert.equal(reads.length,before)
  assert.equal(requests,2)
})

test('MED-09 • plafond des attentes et refus sans répétition',()=>{
  assert.equal(rangeDelay(503,0,'16'),null)
  assert.equal(rangeDelay(503,2,'1',12000),15000)
  for(const status of [401,403,404,410])assert.equal(rangeDelay(status,0),null)
  assert.equal(rangeDelay(0,3),null)
})
