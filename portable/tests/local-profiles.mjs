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
  await profiles.setAuto(id,true,true)
  const late=await profiles.prepareProfile(config,password,{fingerprint,id})
  rows[0].generation='0'.repeat(64)
  await assert.rejects(profiles.unlockProfile(id,password))
  await profiles.forgetProfile(id)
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
