import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open,openInvited} from '../engine.js'
import {S3} from '../s3.js'
import {unlockKeys} from '../crypto.js'
import {memberPolicy} from '../iam.js'
import {decodeInvitation} from '../invitation.js'
import {legacyReader} from './legacy-invitation.mjs'

test('Création v2 interrompue, réparation explicite, authentification et invitation',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const password='qualification locale', phrase='phrase de test invité'
  const objects=new Map()
  let reference,recovery,interrupt=true
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async (path,bytes)=>{
    if(path==='vault.json' && interrupt) throw Error('interruption')
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  const create={create:true,version:2}
  await assert.rejects(open(config,password,{...create,onRecovery:()=>false}))
  assert.equal(objects.size,0)
  await assert.rejects(open(config,password,{...create,onRecovery:(key,ref)=>{
    reference=ref; recovery=key
    return true
  }}),/interruption/)
  assert.match(reference,/^guuu\/v2\/[0-9a-f]{64}\/$/)
  const route={...config,reference}
  interrupt=false
  await assert.rejects(open(route,password),{code:'missing_descriptor'})
  await assert.rejects(open(route,phrase,{repairDescriptor:true}))
  assert.equal(objects.has('vault.json'),false)
  const owner=await open(route,password,{repairDescriptor:true})
  const bytes=objects.get('vault.json')
  const json=JSON.stringify({version:2,id:owner.id})
  assert.equal(new TextDecoder().decode(bytes),json)
  const envelope=objects.get('account.key')
  await assert.rejects(unlockKeys(envelope,password,reference))
  await unlockKeys(envelope,password,reference+'account.key\n'+json)
  const restored=await open({...route,url:'https://other.s3.example.invalid',username:''},recovery,{recover:true})
  assert.equal(restored.id,owner.id)
  assert.notEqual(restored.connectionId,owner.connectionId)
  const blob=await legacyReader(owner.coordinates,objects.get('account.key'),password,phrase)
  const {space}=await decodeInvitation(blob,phrase)
  const reader=await openInvited(config,phrase,space,'reader')
  assert.equal(reader.reference,reference)
  const policy=memberPolicy('demo','reader',reference)
  assert.ok(policy.Statement[1].Resource.includes('arn:aws:s3:::demo/'+reference+'vault.json'))
  objects.set('vault.json',new TextEncoder().encode(json+' '))
  await assert.rejects(open(route,password,{repairDescriptor:true}),/incohérent/)
  await assert.rejects(openInvited(config,phrase,space,'reader'))
  assert.equal(S3.prototype.put.mock.callCount(),5)
  reader.lock();restored.lock();owner.lock()
})
