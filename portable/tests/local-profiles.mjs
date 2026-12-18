import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as profiles from '../local-profiles.js'
import {legacyId,identityV1} from '../vault-identity.js'

const config={url:'https://demo.example.org',username:'alice',region:'eu-west-1',accessKey:'demo',secretKey:'SECRET'}
const password='mot de passe synthétique'
const fingerprint='a'.repeat(64)

test('identité historique et normalisation NFC',async()=>{
  assert.equal(await legacyId({...config,username:' é '}),await legacyId({...config,username:'e\u0301'}))
  assert.throws(()=>identityV1('A'.repeat(64)))
})
test('profil chiffré, concurrence, corruption et oubli',async()=>{
  let rows=[]
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    assert.equal(op,'writeProfiles')
    rows=structuredClone(value)
    return true
  })
  const prepared=await profiles.prepareProfile(config,password,{fingerprint})
  const {id}=await profiles.saveProfile(prepared)
  assert.deepEqual(await profiles.listProfiles(),[{id,generation:prepared.generation,auto:false,suspended:false}])
  for(const secret of [config.url,config.secretKey,password]) assert.ok(!JSON.stringify(rows).includes(secret))
  await assert.rejects(profiles.unlockProfile(id,password+'x'))
  assert.deepEqual(await profiles.unlockProfile(id,password),{...config,fingerprint})
  await profiles.setAuto(id,false,true,prepared.generation)
  const late=await profiles.prepareProfile(config,password,{fingerprint,id,generation:prepared.generation})
  rows[0].generation='0'.repeat(64)
  await assert.rejects(profiles.unlockProfile(id,password))
  await profiles.forgetProfile(id,rows[0].generation)
  await assert.rejects(profiles.saveProfile(late))
  assert.deepEqual(await profiles.listProfiles(),[])
})

test('référence explicite protégée indépendante de la nouvelle origine',async()=>{
  let rows=[]
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(value)
    return true
  })
  const reference=identityV1('c'.repeat(64)).prefix
  await assert.rejects(profiles.prepareProfile(config,password,{fingerprint,reference:reference+'data/'}))
  const row=await profiles.prepareProfile(config,password,{fingerprint,reference})
  await profiles.saveProfile(row)
  assert.ok(!JSON.stringify(rows).includes(reference))
  assert.deepEqual(await profiles.unlockProfile(row.id,password),{...config,fingerprint,reference})
  const v2='guuu/v2/'+'c'.repeat(64)+'/'
  const modern=await profiles.prepareProfile(config,password,{fingerprint,reference:v2})
  await profiles.saveProfile(modern)
  assert.deepEqual(await profiles.unlockProfile(modern.id,password),{...config,fingerprint,reference:v2})
})

test('repère de journal chiffré, générations, écriture concurrente et saturation',async()=>{
  let rows=[],full=false
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    if(full) throw new DOMException('Quota','QuotaExceededError')
    rows=structuredClone(value)
    return true
  })
  const reference=identityV1('c'.repeat(64)).prefix
  const journalAnchor={version:1,count:1,clock:1,digest:'e'.repeat(64)}
  const options={reference,fingerprint,journalAnchor}
  const owner=await profiles.saveProfile(await profiles.prepareProfile(config,password,options))
  const {id,generation}=owner
  const sibling={...owner}
  const local=await profiles.unlockProfile(id,password,generation,sibling)
  assert.deepEqual(local.journalAnchor,journalAnchor)
  assert.ok(!JSON.stringify(rows).includes(journalAnchor.digest))
  for(const stale of [profiles.touchProfile(id,'old'),profiles.forgetProfile(id,'old'),
    profiles.setAuto(id,false,true,'old')]) await assert.rejects(stale)
  const controller=new AbortController()
  let notify,latest=journalAnchor
  const session={access:'owner',reference,coordinates:config,localFingerprint:async()=>fingerprint,
    journalAnchor:async()=>latest,signal:controller.signal,onJournalChange:fn=>{notify=fn;return ()=>{}}}
  await profiles.watchProfile(owner,session)
  latest={version:1,count:2,clock:2,digest:'f'.repeat(64)}
  notify()
  assert.equal(await profiles.flushProfiles(),true)
  await profiles.flushProfile(session)
  assert.deepEqual((await profiles.unlockProfile(id,password,generation)).journalAnchor,latest)
  await assert.rejects(profiles.updateAnchor(sibling,session))
  const ciphertext=rows[0].ciphertext
  await assert.rejects(profiles.authorizeAuto({...owner},session))
  await assert.rejects(profiles.authorizeAuto(owner,{...session,access:'reader'}))
  await assert.rejects(profiles.authorizeAuto(owner,{...session,locked:true}))
  await assert.rejects(profiles.authorizeAuto(sibling,session))
  await profiles.authorizeAuto(owner,session)
  assert.deepEqual(rows[0],{...rows[0],auto:true,suspended:true,ciphertext,generation})
  await assert.rejects(profiles.authorizeAuto(owner,session))
  await profiles.setAuto(id,true,false,generation)
  assert.equal(rows[0].suspended,false)
  const confirmed=structuredClone(rows)
  full=true
  latest={version:1,count:3,clock:3,digest:'b'.repeat(64)}
  await assert.rejects(profiles.updateAnchor(owner,session),{name:'QuotaExceededError'})
  assert.deepEqual(rows,confirmed)
  full=false
  latest=journalAnchor
  await assert.rejects(profiles.updateAnchor(owner,session))
  rows[0].ciphertext=rows[0].ciphertext.slice(0,-2)+(rows[0].ciphertext.endsWith('00')?'01':'00')
  await assert.rejects(profiles.unlockProfile(id,password,generation))
  rows=confirmed
  await profiles.forgetProfile(id,generation)
  await assert.rejects(profiles.prepareProfile(config,password,{...options,id,generation}))
  latest={version:1,count:3,clock:3,digest:'b'.repeat(64)}
  await assert.rejects(profiles.updateAnchor(owner,session))
  assert.deepEqual(rows,[])
  controller.abort()
})

test('canal Android limité au cadre intégré, fermeture et remplacement du port',async t=>{
  const root='https://appassets.androidplatform.net/portable/'
  let receive
  globalThis.window={addEventListener:(name,fn)=>{if(name==='message') receive=fn}}
  window.top=window
  globalThis.location=new URL(root)
  t.after(()=>{delete globalThis.window;delete globalThis.location})
  const {androidProfiles}=await import('../android-profiles.js?test')
  const sent=[]
  const port=()=>({postMessage:value=>sent.push(value),close(){this.closed=true}})
  const old=port(),next=port()
  const event={data:'guuu-profiles',isTrusted:true,source:null,origin:location.origin,ports:[old]}
  receive({...event,isTrusted:false})
  receive({...event,origin:'https://demo.example.org'})
  receive({...event,source:window})
  assert.equal(old.onmessage,undefined)
  receive(event)
  const pending=androidProfiles('readProfiles')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(JSON.parse(sent.pop()).op,'readProfiles')
  receive({...event,ports:[next]})
  await assert.rejects(pending)
  assert.ok(old.closed)
  await old.onmessage({data:'flush'})
  assert.deepEqual(sent,[])
  await next.onmessage({data:'flush'})
  assert.deepEqual(sent,['flushed'])
  globalThis.location=new URL(root+'other')
  await assert.rejects(androidProfiles('readProfiles'))
})

test('rotation explicite sur même coffre, aucune substitution ni doublon après refus',async()=>{
  let rows=[],deny=false
  profiles.setProfileBridge(async(op,data)=>{
    if(op==='readProfiles') return structuredClone(rows)
    if(deny) throw new DOMException('Écriture refusée','QuotaExceededError')
    rows=structuredClone(data)
    return true
  })
  const original=await profiles.prepareProfile(config,password,{fingerprint,auto:true})
  const concurrent=await profiles.prepareProfile(config,password,{fingerprint})
  const saved=await profiles.saveProfile(original)
  assert.ok(saved.auto && saved.suspended)
  await assert.rejects(profiles.saveProfile(concurrent))
  const rotated={...config,accessKey:'changed',secretKey:'rotated'}
  const before=structuredClone(rows)
  await assert.rejects(profiles.prepareProfile(rotated,password,{fingerprint}),{code:'existing_profile'})
  const edit={id:saved.id,generation:saved.generation,fingerprint}
  await assert.rejects(profiles.prepareProfile(rotated,password,{...edit,fingerprint:'b'.repeat(64)}))
  await assert.rejects(profiles.prepareProfile(rotated,password,{...edit,reference:identityV1('c'.repeat(64)).prefix}))
  await assert.rejects(profiles.prepareProfile(rotated,password+'x',edit))
  const replacement=await profiles.prepareProfile(rotated,password,edit)
  deny=true
  await assert.rejects(profiles.saveProfile(replacement),{name:'QuotaExceededError'})
  assert.deepEqual(rows,before)
  assert.deepEqual(await profiles.unlockProfile(saved.id,password),{...config,fingerprint})
  deny=false
  const updated=await profiles.saveProfile(await profiles.prepareProfile(rotated,password,edit))
  assert.equal(rows.length,1)
  assert.equal(updated.id,saved.id)
  assert.notEqual(updated.generation,saved.generation)
  assert.equal(updated.auto,false)
  assert.deepEqual(await profiles.unlockProfile(saved.id,password),{...rotated,fingerprint})
})

test('une nouvelle enveloppe illisible ne remplace jamais le profil actif',async t=>{
  let rows=[]
  profiles.setProfileBridge(async(op,data)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(data)
    return true
  })
  const {id,generation}=await profiles.saveProfile(await profiles.prepareProfile(config,password,{fingerprint}))
  const previous=structuredClone(rows)
  const encrypt=crypto.subtle.encrypt.bind(crypto.subtle)
  const mock=t.mock.method(crypto.subtle,'encrypt',async(...args)=>{
    const ciphertext=await encrypt(...args)
    new Uint8Array(ciphertext)[0]^=1
    return ciphertext
  })
  await assert.rejects(profiles.prepareProfile({...config,secretKey:'rotated'},password,{id,generation,fingerprint}))
  assert.equal(mock.mock.callCount(),1)
  assert.deepEqual(rows,previous)
  assert.deepEqual(await profiles.unlockProfile(id,password,generation),{...config,fingerprint})
})

test('transfert manuel en mémoire jusqu’à validation distante du bon coffre',async()=>{
  let rows=[]
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(value)
    return true
  })
  const secret='  é🔒 mot de passe  '
  const saved=await profiles.saveProfile(await profiles.prepareProfile(config,secret,{fingerprint}))
  const {encodeProfile}=await import('../windows-profiles.js')
  const text=encodeProfile(rows[0])
  await profiles.forgetProfile(saved.id,saved.generation)
  await profiles.importWebProfile(text)
  const [profile]=await profiles.listProfiles()
  const {id,generation}=profile
  assert.ok(profile.importing && !profile.auto)
  await assert.rejects(profiles.unlockProfile(id,secret.trim(),generation,profile))
  await profiles.unlockProfile(id,secret,generation,profile)
  const session={access:'owner',locked:false,localFingerprint:async()=>'b'.repeat(64)}
  await assert.rejects(profiles.touchProfile(id,generation,profile,session))
  assert.deepEqual(rows,[])
  session.localFingerprint=async()=>fingerprint
  await profiles.touchProfile(id,generation,profile,session)
  assert.equal(encodeProfile(rows[0]),text)
  assert.equal(rows[0].auto,false)
  await assert.rejects(profiles.importWebProfile(encodeProfile({...rows[0],generation:'c'.repeat(64)})))
  assert.equal(encodeProfile(rows[0]),text)
})
