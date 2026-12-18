import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open,openInvited} from '../engine.js'
import {S3} from '../s3.js'
import {decodeInvitation} from '../invitation.js'
import {legacyReader} from './legacy-invitation.mjs'
test('copie v1 et invitation déplacée',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const password='qualification locale', phrase='phrase de test invité'
  const objects=new Map()
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async (path,bytes)=>{
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  const a=await open(config,password,{create:true})
  const dest={...config,url:'https://other.s3.example.invalid',reference:a.reference,username:''}
  const b=await open(dest,password)
  assert.equal(a.id,b.id)
  assert.notEqual(a.connectionId,b.connectionId)
  const blob=await legacyReader(b.coordinates,objects.get('account.key'),password,phrase)
  const {space}=await decodeInvitation(blob,phrase)
  const reader=await openInvited(dest,phrase,space,'reader')
  assert.equal(b.id,reader.id)
  assert.notEqual(b.connectionId,reader.connectionId)
  assert.equal(reader.access,'reader')
  assert.equal(S3.prototype.put.mock.callCount(),3)
  a.lock();b.lock();reader.lock()
})
