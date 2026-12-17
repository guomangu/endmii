import {test} from 'node:test'
import assert from 'node:assert/strict'
import {exportReference,readReference,exportOwnerKit,inspectOwnerKit,restoreOwnerKit} from '../owner-kit.js'
import {createKeys,sha256} from '../crypto.js'
import {keyScope,descriptor} from '../engine.js'

const vault='mot de passe du coffre'
const password='mot de passe du kit'
const id='c'.repeat(64)
for(const root of ['guuu-portable-v1/','guuu/v2/']) test('Kit propriétaire '+root,async t=>{
  const reference=root+id+'/'
  const config={url:'https://demo.example.org',accessKey:'demo',secretKey:'SECRET',region:'eu-west-1',reference}
  const {envelope,recovery}=await createKeys(vault,keyScope(reference))
  const session={access:'owner',reference,localFingerprint:()=>sha256(envelope),ownerEnvelope:()=>envelope.slice()}
  const text=await exportReference(session)
  const expected=await readReference(text)
  await assert.rejects(readReference(text.replace('"id":','"id":"x","id":')))
  await assert.rejects(exportOwnerKit({...session,access:'reader'},password))
  const kit=await exportOwnerKit(session,password)
  for(const secret of [vault,password,reference,recovery,Buffer.from(envelope).toString('hex')])
    assert.equal(kit.includes(secret),false)
  assert.deepEqual(await inspectOwnerKit(kit,password),expected)
  await assert.rejects(inspectOwnerKit(kit,password+'x'))
  await assert.rejects(inspectOwnerKit(kit.replace(/"payload":"./,s=>s.slice(0,-1)+(s.endsWith('1')?'2':'1')),password))
  const objects=new Map()
  const calls=t.mock.method(globalThis,'fetch',async(url,{method,headers,body})=>{
    const key=new URL(url).pathname.slice(1+reference.length)
    if(method==='GET') return objects.has(key)?new Response(objects.get(key)):new Response(null,{status:404})
    assert.equal(method,'PUT')
    assert.equal(headers['if-none-match'],'*')
    if(objects.has(key)) return new Response(null,{status:412})
    objects.set(key,body.slice())
    return new Response(null,{status:204})
  })
  await assert.rejects(restoreOwnerKit(config,kit,password,vault))
  await assert.rejects(restoreOwnerKit(config,kit,password,vault+'x',{confirm:true}))
  assert.equal(calls.mock.callCount(),0)
  assert.deepEqual(await restoreOwnerKit(config,kit,password,recovery,{confirm:true,recover:true}),expected)
  assert.deepEqual(objects.get('account.key'),envelope)
  if(expected.version===2) assert.equal(new TextDecoder().decode(objects.get('vault.json')),descriptor(reference))
  const newer=new Uint8Array(184)
  objects.set('account.key',newer)
  await assert.rejects(restoreOwnerKit(config,kit,password,vault,{confirm:true}),/existe déjà/)
  assert.equal(objects.get('account.key'),newer)
})
