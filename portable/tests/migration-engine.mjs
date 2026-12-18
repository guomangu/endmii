import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {inspectMigration,migrate,confirmMigration} from '../migration.js'

for(const version of [1,2]) test('Migration intégrale, conflit et reprise v'+version,async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const target={...config,url:'https://other.s3.example.invalid',secretKey:'other-secret'}
  const password='qualification locale'
  const a=new Map(),b=new Map(),local=new Map()
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>local.set(k,v),getItem:k=>local.get(k),removeItem:k=>local.delete(k)
  }})
  t.after(()=>{if(original) Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage})
  const bucket=store=>store.origin===config.url?a:b
  t.mock.method(globalThis,'fetch',()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async function(prefix='',visit){
    const rows=[...bucket(this)].filter(([k])=>k.startsWith(prefix))
    for(const [k,v] of rows) visit?.(k,v.length)
    return visit ? [] : rows.map(([k])=>k)
  })
  t.mock.method(S3.prototype,'get',async function(path){return bucket(this).get(path)?.slice()})
  let cut=true
  t.mock.method(S3.prototype,'put',async function(path,bytes){
    const objects=bucket(this)
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    if(objects===b && b.size===1 && cut) throw Error('interruption')
    objects.set(path,bytes.slice())
  })
  const owner=await open(config,password,{create:true,version})
  await owner.mkdir('','dossier')
  const hidden=await owner.mkdir('','dossier supprimé')
  await owner.mkdir(hidden,'enfant')
  await owner.trashEntries([hidden],()=>true)
  assert.equal(owner.trash[0].count,2)
  const originalSource=structuredClone(a)
  let plan=await inspectMigration(owner,target)
  assert.equal(plan.count,a.size)
  assert.equal(plan.persistent,true)
  await assert.rejects(migrate(owner,target,password,{plan}),/protection conditionnelle/)
  assert.equal(b.size,0)
  await assert.rejects(migrate(owner,target,password,{plan,conditionalVerified:true}))
  assert.equal(b.size,1)
  assert.ok(!JSON.stringify([...local]).includes('other-secret'))
  cut=false
  const path=[...b.keys()][0]
  b.get(path)[0]^=1
  plan=await inspectMigration(owner,target)
  assert.equal(plan.resumed,true)
  await assert.rejects(migrate(owner,target,password,{plan,conditionalVerified:true}),/diverge/)
  assert.equal(b.size,1)
  b.get(path)[0]^=1
  plan=await inspectMigration(owner,target)
  const copy=await migrate(owner,target,password,{plan,conditionalVerified:true})
  await confirmMigration(owner,copy)
  await assert.rejects(confirmMigration(owner,copy),/non vérifiée/)
  assert.equal(local.size,0)
  assert.deepEqual(copy.entries,owner.entries)
  assert.deepEqual(copy.trash,owner.trash)
  assert.deepEqual(a,originalSource)
  assert.deepEqual(b,a)
  assert.equal(copy.reference,owner.reference)
  assert.notEqual(copy.connectionId,owner.connectionId)
  plan=await inspectMigration(owner,target)
  const stale=await migrate(owner,target,password,{plan,conditionalVerified:true})
  // No ETag and identical length. Even matching changes on both sides must fail.
  a.get(path)[0]^=1
  b.get(path)[0]^=1
  await assert.rejects(confirmMigration(owner,stale),/modifié/)
  assert.equal(stale.locked,true)
  assert.equal(owner.locked,false)
  a.get(path)[0]^=1
  b.get(path)[0]^=1
  plan=await inspectMigration(owner,target)
  const controller=new AbortController()
  await assert.rejects(migrate(owner,target,password,{plan,conditionalVerified:true,
    signal:controller.signal,onProgress:()=>controller.abort()}),{name:'AbortError'})
  assert.deepEqual(a,originalSource)
  assert.deepEqual(b,originalSource)
  plan=await inspectMigration(owner,target)
  a.set('unexpected',new Uint8Array([0]))
  await assert.rejects(migrate(owner,target,password,{plan,conditionalVerified:true}),/modifié/)
  assert.deepEqual(b,originalSource)
  await copy.restoreEntries([hidden],()=>true)
  assert.equal(copy.entries.length,3)
  assert.equal(copy.trash.length,0)
  assert.equal(owner.entries.length,1)
  assert.equal(owner.trash.length,1)
  copy.lock();owner.lock()
})
