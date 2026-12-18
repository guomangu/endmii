import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {join} from '../sharing.js'
import {S3} from '../s3.js'
import {randomId} from '../crypto.js'
import {legacyReader} from './legacy-invitation.mjs'
import {memberPolicy} from '../iam.js'

// Interpret only the historical policy subset. This is not a provider IAM
// simulator: it cannot detect additional grants or enforce real conditions.
function allows(policy,action,path,conditional=false){
  const bucket='arn:aws:s3:::demo'
  const matches=(pattern,value)=>pattern.endsWith('*')?value.startsWith(pattern.slice(0,-1)):pattern===value
  return policy.Statement.some(rule=>{
    if(rule.Effect!=='Allow' || rule.Action!=='s3:'+action) return false
    if(action==='ListBucket') return rule.Resource===bucket &&
      rule.Condition.StringLike['s3:prefix'].some(pattern=>matches(pattern,path))
    if(rule.Condition && !(conditional && rule.Condition.StringEquals['s3:if-none-match']==='*')) return false
    return rule.Resource.some(pattern=>matches(pattern,bucket+'/'+path))
  })
}
for(const version of [1,2]) test('SEC-03 • droits historiques par identité v'+version,()=>{
  const id=c=>version===1?c.repeat(64):'guuu/v2/'+c.repeat(64)+'/'
  const root=c=>version===1?'guuu-portable-v1/'+id(c)+'/':id(c)
  for(const role of ['reader','depositor','contributor']){
    const policy=memberPolicy('demo',role,id('a'),id('b'))
    for(const c of ['a','b','c']){
      const prefix=root(c)
      // Historical depositors can read the inbox, hence new issuance is blocked.
      const read=c==='a'?role!=='depositor':c==='b' && role!=='reader'
      const write=c==='b' && role!=='reader'
      const can=(action,name,condition)=>allows(policy,action,prefix+name,condition)
      assert.equal(can('ListBucket',''),false)
      assert.equal(can('ListBucket','journal/'),read)
      assert.equal(can('GetObject','account.key'),read)
      assert.equal(can('GetObject','vault.json'),read && version===2)
      for(const path of ['data/x/0','journal/x','thumb/x']){
        assert.equal(can('GetObject',path),read)
        assert.equal(can('PutObject',path,true),write)
        assert.equal(can('PutObject',path),false)
        assert.equal(can('DeleteObject',path),false)
      }
      for(const path of ['journal-index-v1/heads/x','backup/x','shares/x','journal-other/x'])
        for(const action of ['ListBucket','GetObject','PutObject','DeleteObject'])
          assert.equal(can(action,path,true),false)
    }
  }
})

test('SEC-02 • propriétaire, lecteur historique, autre coffre et caches isolés',async t=>{
  const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',
    accessKey:'owner',secretKey:randomId()}
  const other={...config,url:'https://other.s3.example.invalid',accessKey:'other',secretKey:randomId()}
  const stores=new Map([[config.url,new Map()],[other.url,new Map()]])
  const objects=stores.get(config.url)
  const slots=new Map()
  for(const [name,value] of Object.entries({location:{origin:'https://demo.invalid'},localStorage:{
    get length(){return slots.size},key:i=>[...slots.keys()][i],
    setItem:(k,v)=>slots.set(k,v),getItem:k=>slots.get(k),removeItem:k=>slots.delete(k)
  }})){
    const before=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>{if(before) Object.defineProperty(globalThis,name,before);else delete globalThis[name]})
  }
  let duringGet
  t.mock.method(globalThis,'fetch',()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async function(prefix){
    return [...stores.get(this.origin).keys()].filter(k=>k.startsWith(prefix))
  })
  t.mock.method(S3.prototype,'get',async function(path){
    const bytes=stores.get(this.origin).get(path)?.slice()
    if(path.startsWith('data/')) duringGet?.()
    return bytes
  })
  t.mock.method(S3.prototype,'put',async function(path,bytes){
    const store=stores.get(this.origin)
    if(store.has(path)) throw Object.assign(Error(),{code:'exists'})
    store.set(path,bytes.slice())
  })
  const password=randomId(),phrase=randomId()
  const owner=await open(config,password,{create:true})
  const second=await open(other,randomId(),{create:true})
  t.after(()=>{owner.lock();second.lock()})
  await owner.upload('',[new File(['alpha'],'a.txt')])
  await second.upload('',[new File(['bravo'],'b.txt')])
  await owner.mkdir('','Archives')
  await owner.saveProfile(second,'Second')
  const id=owner.entries[0].id,path='data/'+id+'/0'
  const invite=await legacyReader(owner.coordinates,objects.get('account.key'),password,phrase)
  const [reader]=await join(invite,phrase,{url:config.url,accessKey:'reader',secretKey:randomId()})
  t.after(()=>reader.lock())
  assert.equal(new Set([owner,second,reader].map(s=>s.connectionId)).size,3)
  assert.equal(owner.profiles.length,1)
  assert.deepEqual(reader.view().profiles,[])
  assert.deepEqual(reader.profiles,[])
  const writes=S3.prototype.put.mock.callCount()
  await assert.rejects(reader.upload('',[new File(['x'],'x.txt')]))
  await assert.rejects(reader.ownerEnvelope())
  await assert.rejects(reader.buildJournalIndex())
  assert.equal(S3.prototype.put.mock.callCount(),writes)
  const profile=randomId()
  for(const s of [owner,second,reader]) s.bindArtworkProfile(profile)
  assert.equal(reader.artworkCache,undefined)
  await owner.artworkCache.write(1,['private'])
  assert.deepEqual(await owner.artworkCache.read(1),['private'])
  assert.equal(await second.artworkCache.read(1),undefined)
  const record=await owner.sealExport(profile,{test:true})
  for(const s of [reader,second]) await assert.rejects(s.unsealExport(profile,record))
  const original=objects.get(path)
  for(const s of [owner,reader]){
    assert.equal(await (await s.read(id)).text(),'alpha')
    const corrupt=original.slice()
    corrupt[corrupt.length-1]^=1
    for(const bytes of [corrupt,stores.get(other.url).get('data/'+second.entries[0].id+'/0')]){
      objects.set(path,bytes)
      await assert.rejects(s.chunks(id,0,{mediaRange:true}).next())
      await assert.rejects(s.read(id))
    }
    objects.set(path,original)
    const stop=new AbortController()
    duringGet=()=>stop.abort()
    await assert.rejects(s.chunks(id,0,{mediaRange:true,signal:stop.signal}).next(),{name:'AbortError'})
    duringGet=null
  }
  const visible=[]
  const intact=await open(config,password,{onFolder:e=>visible.push(e)})
  intact.lock()
  assert.equal(visible.length,1)
  objects.get('journal/'+id)[30]^=1
  const shown=[]
  await assert.rejects(open(config,password,{onFolder:e=>shown.push(e)}))
  assert.deepEqual(shown,[])
  const cache=owner.artworkCache
  owner.lock()
  assert.equal(await cache.read(1),undefined)
  assert.equal(await (await reader.read(id)).text(),'alpha')
})
