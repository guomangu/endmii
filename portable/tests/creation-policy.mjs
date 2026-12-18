import {test} from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {normalize,S3,S3Error} from '../s3.js'
const config={url:'https://demo.s3.eu-west-1.amazonaws.com',username:'demo',accessKey:'demo',secretKey:'demo'}
const password='mot de passe synthétique'
const create={create:true,automatic:true}
const modern={...create,version:2,onRecovery:()=>true}

test('Région déduite sur l’origine choisie, correction manuelle prioritaire',()=>{
  assert.equal(normalize(config).region,'eu-west-1')
  assert.equal(normalize({...config,region:'eu-central-1'}).region,'eu-central-1')
  assert.equal(normalize({...config,url:'https://demo.s3.par-1.idrivee2.com'}).region,'eu-west-4')
  assert.throws(()=>normalize({...config,url:config.url+'/bucket'}))
  assert.throws(()=>normalize({...config,url:config.url+'.invalid'}))
})

test('Un refus de liste, une panne ou une annulation interdisent toute écriture',async t=>{
  let writes=0,lists=0
  t.mock.method(S3.prototype,'put',async()=>{writes++})
  t.mock.method(S3.prototype,'list',async()=>{lists++;throw Object.assign(new S3Error(),{status:403})})
  await assert.rejects(open(config,password,create),/référence/)
  for(const status of [0,401,403]){
    const roots=t.mock.method(S3,'assertEmptyRoots',async()=>{throw Object.assign(new S3Error(),{status})})
    await assert.rejects(open(config,password,modern),{status})
    roots.mock.restore()
  }
  const controller=new AbortController()
  await assert.rejects(open(config,password,{...create,signal:controller.signal,
    onProgress:()=>controller.abort()}),{name:'AbortError'})
  assert.equal(lists,1)
  assert.equal(writes,0)
})

test('Annulation pendant signature, aucun fetch ni redirection',async t=>{
  const stop=new AbortController()
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error()})
  const pending=S3.assertEmptyRoots(config,stop.signal)
  stop.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(calls,0)
})

test('Après confirmation, un coffre concurrent interrompt la création avant PUT',async t=>{
  let roots=0,writes=0
  t.mock.method(S3,'assertEmptyRoots',async()=>{if(++roots>1) throw Object.assign(new S3Error(),{code:'occupied'})})
  t.mock.method(S3.prototype,'list',async()=>[])
  t.mock.method(S3.prototype,'put',async()=>{writes++})
  await assert.rejects(open(config,password,modern),{code:'occupied'})
  assert.equal(roots,2)
  assert.equal(writes,0)
})

test('Création nommée après sonde interrompue, rotation des accès et réouverture sans PUT',async t=>{
  const objects=new Map([['probe/'+'a'.repeat(64),new Uint8Array(32)]])
  let writes=0
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,value)=>{
    writes++
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,value.slice())
  })
  const original=await open(config,password,create)
  const fingerprint=await original.localFingerprint()
  const ref=original.reference
  original.lock()
  const before=writes
  const next={...config,accessKey:'rotated',secretKey:'rotated-secret'}
  await assert.rejects(open(next,password,create),/existe déjà/)
  const session=await open(next,password)
  assert.equal(session.reference,ref)
  assert.equal(await session.localFingerprint(),fingerprint)
  assert.equal(writes,before)
  session.lock()
})

test('Stockage simulé • sondes seules autorisées, référence v2 et deuxième espace nommé',async t=>{
  const {DOMParser}=await import('../../ui/node_modules/@xmldom/xmldom/lib/index.js')
  const {bucket}=await import('./mock-s3.mjs')
  const old=globalThis.DOMParser
  globalThis.DOMParser=DOMParser
  t.after(()=>{if(old) globalThis.DOMParser=old;else delete globalThis.DOMParser})
  const probe='guuu/v2/'+'1'.repeat(64)+'/probe/'+'2'.repeat(64)
  const objects=new Map([[probe,Buffer.alloc(32)]])
  let writes=0,denied=false
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(new URL(url).origin,config.url)
    assert.equal(init.redirect,'error')
    if(init.method==='PUT') writes++
    if(denied && new URL(url).searchParams.get('prefix')==='guuu/v2/') return new Response(null,{status:403})
    return bucket({
      request:()=>({url:()=>url,method:()=>init.method,postDataBuffer:()=>Buffer.from(init.body)}),
      fulfill:({status,body,headers})=>new Response(body,{status,headers})
    },config.url,objects)
  })
  denied=true
  await assert.rejects(open(config,password,modern),{status:403})
  assert.equal(writes,0)
  denied=false
  const created=await open(config,password,modern)
  const reference=created.reference
  created.lock()
  const before=writes
  await assert.rejects(open(config,password,modern),{code:'occupied'})
  const existing=await open({...config,reference},password)
  assert.equal(existing.version,2)
  existing.lock()
  assert.equal(writes,before)
  const second=await open({...config,username:'second'},password,create)
  assert.notEqual(second.reference,reference)
  assert.ok(objects.has(reference+'account.key'))
  second.lock()
})
