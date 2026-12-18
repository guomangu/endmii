import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {inspectMigration,migrate,confirmMigration} from '../migration.js'

function fixture(t){
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
  const target={...config,url:'https://other.s3.example.invalid',secretKey:'other-secret'}
  const password='qualification locale'
  const a=new Map(),b=new Map(),local=new Map()
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>local.set(k,v),getItem:k=>local.get(k),removeItem:k=>local.delete(k)
  }})
  t.after(()=>{if(original) Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage})
  const destinationWrites=[]
  const fault={afterPut:()=>{},beforeGet:()=>{}}
  const bucket=store=>store.origin===config.url?a:b
  t.mock.method(globalThis,'fetch',()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async function(prefix='',visit){
    const rows=[...bucket(this)].filter(([k])=>k.startsWith(prefix))
    for(const [k,v] of rows) visit?.(k,v.length)
    return visit ? [] : rows.map(([k])=>k)
  })
  t.mock.method(S3.prototype,'get',async function(path){
    if(bucket(this)===b) fault.beforeGet(path)
    return bucket(this).get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async function(path,bytes){
    const objects=bucket(this)
    if(objects===b) destinationWrites.push(path)
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,bytes.slice())
    if(objects===b) fault.afterPut(path)
  })
  return {config,target,password,a,b,local,destinationWrites,fault}
}

for(const version of [1,2]) test('Migration intégrale, conflit et reprise v'+version,async t=>{
  const {config,target,password,a,b,local,fault}=fixture(t)
  fault.afterPut=()=>{throw Error('interruption')}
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
  fault.afterPut=()=>{}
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

for(const version of [1,2]) test('MIG-02 • interruptions de bout en bout v'+version,async t=>{
  const {config,target,password,a,b,local,fault,destinationWrites}=fixture(t)
  let owner=await open(config,password,{create:true,version})
  const reference=owner.reference
  const root=await owner.mkdir('','Archives')
  const payload=new Uint8Array([0,255,1,128,32,12,10])
  await owner.upload(root,[new File([payload],'test.bin')])
  const file=owner.entries.find(e=>!e.folder)
  await owner.tags(file.id,['tag'])
  const hidden=await owner.mkdir('','Ancien')
  await owner.trashEntries([hidden],()=>true)
  // Cross the encrypted checkpoint boundary at 32 copied objects.
  for(let i=0;i<30;i++) await owner.mkdir(root,'Répertoire '+i)
  const backup=structuredClone(a)
  const expected=owner.view(),trash=owner.trash
  const checkCopies=()=>{
    assert.deepEqual(a,backup)
    for(const [path,value] of b) assert.deepEqual(value,backup.get(path))
    assert.equal(destinationWrites.length,b.size)
    assert.equal(new Set(destinationWrites).size,b.size)
    if(b.has('account.key')) assert.equal(b.size,a.size)
  }
  const restart=async()=>{
    checkCopies()
    owner.lock()
    owner=await open({...config,reference},password)
    assert.deepEqual(owner.view(),expected)
    assert.deepEqual(owner.trash,trash)
  }
  const copy=async options=>{
    const plan=await inspectMigration(owner,target)
    assert.equal(plan.existing,b.size)
    return migrate(owner,target,password,{conditionalVerified:true,plan,...options})
  }
  const cancelAt=async(stage,inspect=false)=>{
    const controller=new AbortController()
    const options={signal:controller.signal,onProgress:message=>{
      if(message.startsWith(stage)) controller.abort()
    }}
    await assert.rejects(inspect?inspectMigration(owner,target,options):copy(options),{name:'AbortError'})
    assert.ok(controller.signal.aborted)
    await restart()
  }
  await cancelAt('Inventaire des deux',true)
  await cancelAt('Contrôle de la source')
  await cancelAt('Copie chiffrée')
  assert.equal(b.size,0)

  // Simulate a lost response after a successful conditional PUT, including
  // the envelope that makes a complete destination independently readable.
  for(const boundary of [1,33,a.size]){
    fault.afterPut=()=>{if(b.size===boundary) throw Object.assign(Error(),{status:0})}
    await assert.rejects(copy(),/Connexion interrompue/)
    assert.equal(b.size,boundary)
    assert.equal(local.size,1)
    if(boundary===33) local.clear() // inventory alone must suffice
    await restart()
  }
  fault.afterPut=()=>{}
  assert.equal(destinationWrites.at(-1),'account.key')
  await cancelAt('Relecture intégrale')
  // Deny the envelope GET during opening, after its byte comparison.
  let reading=false,keys=0
  fault.beforeGet=path=>{
    if(reading && path==='account.key' && ++keys===2) throw Object.assign(Error(),{status:403})
  }
  await assert.rejects(copy({onProgress:message=>{
    if(message.startsWith('Relecture intégrale')) reading=true
  }}),/Accès refusé/)
  assert.equal(keys,2)
  assert.ok(!owner.locked)
  fault.beforeGet=()=>{}
  await restart()
  await cancelAt('Contrôle du journal et des fichiers')
  await cancelAt('Contrôle des fichiers')

  const stop=new AbortController()
  const preview=await copy({signal:stop.signal})
  assert.deepEqual(new Uint8Array(await (await preview.read(file.id)).arrayBuffer()),payload)
  stop.abort()
  assert.ok(preview.locked && !owner.locked)
  await assert.rejects(confirmMigration(owner,preview),/non vérifiée/)
  await restart()
  const abandoned=await copy()
  await restart()
  assert.ok(abandoned.locked)

  const interrupted=await copy()
  fault.beforeGet=path=>{if(path.startsWith('data/')) throw Object.assign(Error(),{status:0})}
  await assert.rejects(confirmMigration(owner,interrupted),/Source conservée/)
  assert.ok(interrupted.locked && !owner.locked)
  fault.beforeGet=()=>{}
  await restart()
  const verified=await copy()
  await confirmMigration(owner,verified)
  owner.lock()
  assert.ok(!verified.locked)
  verified.lock()
  const fresh=await open({...target,reference},password)
  assert.deepEqual(fresh.view(),expected)
  assert.deepEqual(fresh.trash,trash)
  assert.deepEqual(new Uint8Array(await (await fresh.read(file.id)).arrayBuffer()),payload)
  assert.equal(fresh.version,version)
  fresh.lock()
  checkCopies()
  assert.deepEqual(b,backup)
  assert.equal(local.size,0)
})

for(const version of [1,2]) test('Destination ouverte sous une autre clé avant ou après inventaire v'+version,async t=>{
  const {config,target,password,a,b,destinationWrites}=fixture(t)
  const source=await open(config,password,{create:true,version})
  t.after(()=>source.lock())
  for(const [name,data] of a) b.set(name,data.slice())
  const partial=structuredClone(b)
  await source.mkdir('','À copier')
  const other=await open({...target,accessKey:'another-key',reference:source.reference},password)
  t.after(()=>other.lock())
  const accounts=new Map([[other.connectionId,{session:other}]])
  const inspect=()=>inspectMigration(source,target,{accounts})
  const copy=(plan,onProgress)=>migrate(source,target,password,{plan,conditionalVerified:true,onProgress})
  await assert.rejects(inspect(),/destination est déjà ouverte/)
  accounts.clear()
  const plan=await inspect()
  const register=()=>accounts.set(other.connectionId,{session:other})
  register()
  await assert.rejects(copy(plan),/destination est déjà ouverte/)
  accounts.clear()
  await assert.rejects(copy(await inspect(),message=>{
    if(message.startsWith('Copie chiffrée')) register()
  }),/destination est déjà ouverte/)
  assert.deepEqual(destinationWrites,[])
  assert.deepEqual(b,partial)
  other.lock()
  accounts.set('elsewhere',{session:{coordinates:{url:target.url},reference:'other/'}})
  const destination=await copy(await inspect())
  t.after(()=>destination.lock())
  await confirmMigration(source,destination)
  assert.deepEqual(b,a)
  assert.equal(destinationWrites.length,1)
})
