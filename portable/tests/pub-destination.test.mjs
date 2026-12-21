import test from 'node:test'
import assert from 'node:assert/strict'
import {destination} from '../pub-destination.js'

const source={url:'https://source.s3.va-1.idrivee2.com',region:'us-east-1',accessKey:'first'}
const target={...source,url:'https://private.s3.us-east-1.idrivee2.com',accessKey:'second',secretKey:'fake',isolated:true}
const id='A'.repeat(22)
test('reject ambiguous buckets, shared credentials and unqualified destinations',()=>{
  for(const patch of [{isolated:false},{accessKey:'first'},{url:source.url},
    {url:target.url.replace('private','source')},{region:'us-west-1'},{url:'https://alias.example.org'}])
    assert.throws(()=>destination(source,{...target,...patch}))
  assert.throws(()=>destination({...source,url:'https://alias.example.org'},target))
})
test('conditional destination checks replay bytes and never writes source',async t=>{
  const store=new Map(), calls=[]
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    calls.push([url,o])
    if(o.method==='GET') return new Response(store.get(url))
    if(store.has(url)) return new Response(null,{status:412})
    store.set(url,o.body)
    return new Response()
  })
  const d=destination(source,target)
  await assert.rejects(d.put(id,id,new Uint8Array([1])),/destination/)
  const proof=await d.probe()
  await assert.rejects(destination(source,{...target,proof,accessKey:'third'}).put(id,id,new Uint8Array([1])),/destination/)
  await destination(source,{...target,proof}).put(id,id,new Uint8Array([1]))
  await d.put(id,id,new Uint8Array([1]))
  await assert.rejects(d.put(id,id,new Uint8Array([2])),{status:412})
  await assert.rejects(d.put(id,'../',new Uint8Array([1])))
  assert.equal(calls.length,8)
  for(const [url,o] of calls){
    assert.equal(new URL(url).origin,target.url)
    assert.equal(o.redirect,'error')
    assert.equal(o.credentials,'omit')
    if(o.method==='PUT'){
      assert.equal(o.headers['if-none-match'],'*')
      assert.match(o.headers.Authorization,/SignedHeaders=.*if-none-match/)
    }else assert.equal(o.method,'GET')
  }
})
test('refuse providers ignoring preconditions',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response())
  await assert.rejects(destination(source,target).probe(),/conditionnelle/)
})

test('restart validates ciphertext length and digest before reuse',async t=>{
  const data=new Map()
  t.mock.method(globalThis,'fetch',async(url,o)=>{
    if(o.method==='GET')return data.has(url)?new Response(data.get(url)):new Response(null,{status:404})
    if(data.has(url))return new Response(null,{status:412})
    data.set(url,o.body)
    return new Response()
  })
  const transport=destination(source,target)
  await transport.probe()
  const bytes=new Uint8Array([5,4,3])
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('base64url')
  const ref={objectId:id,size:3,digest}
  assert.equal(await transport.matches(id,ref),false)
  await transport.put(id,id,bytes)
  assert.equal(await transport.matches(id,ref),true)
  assert.equal(await transport.matches(id,{...ref,digest:'wrong'}),false)
})
