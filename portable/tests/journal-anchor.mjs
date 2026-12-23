import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open,keyScope} from '../engine.js'
import {createMemoryAnchorBackend} from '../local-anchor.js'
import {S3} from '../s3.js'
import {unlockKeys,seal,unseal} from '../crypto.js'

for(const version of [1,2]) test('Repère v'+version+' · ajouts, troncature et substitution authentifiée',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const password='qualification locale'
  const objects=new Map()
  t.mock.method(globalThis,'fetch',()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].reverse().filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async (path,bytes)=>{
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  const a=await open(config,password,{create:true,version})
  const {reference}=a
  const b=await open({...config,reference},password)
  let calls=0
  const off=a.onJournalChange(()=>{calls++;throw Error('Observer')})
  const id=await a.mkdir('','dossier')
  const journalAnchor=await a.journalAnchor()
  assert.equal(journalAnchor.count,1)
  assert.equal(calls,1)
  off()
  await a.mkdir('','suivant')
  assert.equal(calls,1)
  const saved={...config,reference,journalAnchor}
  const reopened=await open(saved,password)
  assert.deepEqual(reopened.entries,a.entries)
  const local=createMemoryAnchorBackend()
  const anchored={...saved,journalAnchor:await a.saveJournalAnchorV2(a.id,local)}
  const windows={windowsLauncher:true,anchorBackend:createMemoryAnchorBackend()}
  const missing=err=>err.code==='journal_changed' && err.details?.reason==='anchor_v2_missing'
  if(version===2){
    await assert.rejects(open(anchored,password,{anchorBackend:windows.anchorBackend}),missing)
    const fresh=await open(anchored,password,windows)
    assert.deepEqual(fresh.entries,a.entries)
    fresh.lock()
    assert.deepEqual(await windows.anchorBackend.keys(),[])
    const generation=(await local.keys()).find(k=>k.endsWith('.'+anchored.journalAnchor.storeGen))
    const entry=await local.get(generation)
    entry.cipher[0]^=1
    await assert.rejects(open(anchored,password,{windowsLauncher:true,anchorBackend:local}),missing)
  }
  const path='journal/'+id
  const original=objects.get(path)
  objects.delete(path)
  let previews=0
  const rejected={code:'journal_changed'}
  await assert.rejects(open(saved,password,{onFolder:()=>previews++}),rejected)
  assert.equal(previews,0)
  const key=await unlockKeys(objects.get('account.key'),password,keyScope(reference))
  const plain=await unseal(key,original,reference+path)
  objects.set(path,await seal(key,plain,reference+path))
  await assert.rejects(open(saved,password),rejected)
  if(version===2) await assert.rejects(open(anchored,password,windows),missing)
  objects.set(path,original)
  // b did not see either addition and writes at clock 1.
  await b.mkdir('','concurrent')
  await assert.rejects(open(saved,password),rejected)
  if(version===2) await assert.rejects(open(anchored,password,windows),missing)
  const manual=await open({...config,reference},password)
  assert.equal(manual.entries.length,3)
  for(const session of [a,b,reopened,manual]) session.lock()
  await assert.rejects(a.journalAnchor())
})
