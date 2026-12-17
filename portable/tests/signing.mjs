import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac,createHash} from 'node:crypto'
import {S3,sign,blockSigner,blockRequest} from '../s3.js'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'fixture'}
const account='a'.repeat(64),prefix='guuu-portable-v1/'+account+'/'
function countImports(t){
  const original=crypto.subtle.importKey.bind(crypto.subtle)
  return t.mock.method(crypto.subtle,'importKey',(...args)=>{
    assert.equal(args[3],false)
    assert.deepEqual(args[4],['sign'])
    return original(...args)
  }).mock
}

test('Une dérivation par instance et par jour UTC, même en parallèle',async t=>{
  const date=new Date('2026-03-01T23:59:59Z')
  const next=new Date(+date+1000)
  const expected=await sign(config,'GET','/'+prefix+'a',{},new Uint8Array(),date)
  const other={...config,secretKey:'other'}
  const expectedPut=await sign(other,'PUT','/'+prefix+'a',{},Uint8Array.of(1),next,true)
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,{headers})=>{calls.push(headers);return new Response(null,{status:200})})
  const imports=countImports(t)
  t.mock.timers.enable({apis:['Date'],now:+date})
  const a=new S3(config,prefix)
  await Promise.all(Array.from({length:16},()=>a.get('a',1)))
  assert.equal(imports.callCount(),5)
  for(const headers of calls) assert.deepEqual(headers,expected)
  t.mock.timers.tick(1000)
  await a.get('b',1)
  assert.equal(imports.callCount(),10)
  await new S3(other,prefix).put('a',Uint8Array.of(1))
  assert.equal(imports.callCount(),15)
  assert.deepEqual(calls.at(-1),expectedPut)
})

test('Les signatures par bloc restent conformes sans nouvelle importation',async t=>{
  const imports=countImports(t)
  const signer=await blockSigner(config,account,3600)
  for(let i=0;i<3;i++){
    const {path,query,stamp,scope,algorithm}=blockRequest(signer.common,account,i)
    const canonical=['GET',path,query,'host:demo.s3.example.invalid\n','host','UNSIGNED-PAYLOAD'].join('\n')
    const message=[algorithm,stamp,scope.join('/'),createHash('sha256').update(canonical).digest('hex')].join('\n')
    let key='AWS4'+config.secretKey
    for(const field of scope) key=createHmac('sha256',key).update(field).digest()
    assert.equal(await signer.sign(account,i),createHmac('sha256',key).update(message).digest('hex'))
  }
  assert.equal(imports.callCount(),5)
})
