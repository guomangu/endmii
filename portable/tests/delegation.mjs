import * as cryptoModule from '../crypto.js'
import * as invitationModule from '../invitation.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {open,VaultError} from '../engine.js'
import {issue,ShareError} from '../sharing.js'
import {S3} from '../s3.js'
import {memberPolicy} from '../iam.js'

test('Aucune délégation avant contrôle effectif, même depuis une session ouverte',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',
    accessKey:'synthetic-access',secretKey:'synthetic-secret'}
  const password='mot-de-passe-de-test',phrase='phrase-de-test-distincte'
  const objects=new Map()
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async prefix=>[...objects.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,value)=>{
    if(objects.has(path)) throw Object.assign(Error(),{code:'exists'})
    objects.set(path,value.slice())
  })
  const owner=await open(config,password,{create:true})
  t.after(()=>owner.lock())
  const calls=()=>['list','get','put'].map(method=>S3.prototype[method].mock.callCount())
  const before=calls()
  const denied=Type=>error=>error instanceof Type && error.code==='unverified_scope' &&
    /sélection temporaire/.test(error.message) &&
    [password,phrase,config.secretKey,config.accessKey,owner.reference].every(s=>!error.message.includes(s))
  for(const role of ['reader','depositor','contributor','owner']){
    const flags={verified:true,approved:true,iamVerified:true}
    await assert.rejects(owner.invite(role,password,phrase,flags),denied(VaultError))
    await assert.rejects(issue(owner,role,'demo',password,phrase,flags),denied(ShareError))
  }
  await assert.rejects(issue(new Proxy({},{get(){throw Error('session consultée')}})),denied(ShareError))
  assert.deepEqual(calls(),before)
  assert.equal(globalThis.fetch.mock.callCount(),0)
})

test('Modèle historique du dépôt • aucun droit sur le journal propriétaire ni les espaces voisins',()=>{
  const owner='a'.repeat(64),inbox='b'.repeat(64)
  const {Statement:grants}=memberPolicy('demo','depositor',null,inbox)
  const root='guuu-portable-v1/'+inbox+'/'
  const matches=(rule,value)=>rule.endsWith('*')?value.startsWith(rule.slice(0,-1)):value===rule
  const allowed=(action,key,conditional=false)=>grants.some(grant=>{
    if(grant.Action!=='s3:'+action || grant.Effect!=='Allow') return false
    if(action==='ListBucket') return grant.Condition.StringLike['s3:prefix'].some(path=>matches(path,key))
    if(action==='PutObject' && grant.Condition?.StringEquals?.['s3:if-none-match']==='*' && !conditional) return false
    return grant.Resource.some(path=>matches(path,'arn:aws:s3:::demo/'+key))
  })
  assert.ok(allowed('ListBucket',root+'journal/'))
  assert.ok(allowed('PutObject',root+'data/file/0',true))
  assert.ok(!allowed('PutObject',root+'data/file/0'))
  // This compatibility policy is readable, not a write-only drop box.
  assert.ok(allowed('GetObject',root+'data/file/0'))
  assert.ok(!allowed('DeleteObject',root+'data/file/0'))
  for(const path of ['guuu-portable-v1/'+owner+'/journal/event',
    'guuu-portable-v1/'+owner+'/data/private/0',root+'journal-index-v1/head',
    'guuu-portable-v1/'+'c'.repeat(64)+'/account.key',root+'backup/account.key']){
    for(const action of ['ListBucket','GetObject','PutObject','DeleteObject'])
      assert.equal(allowed(action,path,true),false)
  }
})

test('Le client distribué expose uniquement la lecture des invitations historiques',()=>{
  assert.equal('invitationEnvelope' in cryptoModule,false)
  assert.equal('encodeInvitation' in invitationModule,false)
  assert.equal(typeof invitationModule.decodeInvitation,'function')
})
