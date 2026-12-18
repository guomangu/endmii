import test from 'node:test'
import assert from 'node:assert/strict'
import {open} from '../engine.js'
import {S3} from '../s3.js'
import {randomId} from '../crypto.js'
import {reconnect} from '../reconnect.js'
import {readIndex,publishIndex} from '../journal-index.js'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',
  accessKey:'demo',secretKey:randomId(),syntheticUniformIndex:true}
const password=randomId()

async function fixture(t){
  const files=new Map(),reads=[]
  const policy={deny:'',status:403}
  function check(path){
    if(path===policy.deny) throw Object.assign(Error('Refus simulé'),{status:policy.status})
  }
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    check(prefix)
    const paths=[...files.keys()].filter(path=>path.startsWith(prefix))
    onPage?.(paths.length,paths,paths.map(k=>files.get(k).length),paths.map(k=>'tag'))
    return paths
  })
  t.mock.method(S3.prototype,'get',async path=>{
    reads.push(path)
    check(path)
    return files.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,value)=>{
    check(path)
    if(files.has(path)) throw Object.assign(Error(),{code:'exists'})
    files.set(path,value.slice())
  })
  const session=await open(config,password,{create:true})
  t.after(()=>session.lock())
  const paths=[]
  for(const name of ['Films','Privé','Musique']) paths.push('journal/'+await session.mkdir('',name))
  reads.length=0
  return {session,paths,policy,reads,files}
}

test('À chaud, le contrôle automatique tourne sans recopier la projection',async t=>{
  const {session,reads,paths,policy}=await fixture(t)
  session.folderView()
  const clone=t.mock.method(globalThis,'structuredClone')
  await session.pollJournal()
  await session.pollJournal()
  assert.equal(clone.mock.callCount(),0)
  assert.deepEqual(reads,['account.key',paths[0],'account.key',paths[1]])
  policy.deny=paths[2]
  let emptied=false
  session.signal.addEventListener('abort',()=>{
    emptied=session.revoked && !session.entries.length && !session.revision
  })
  await assert.rejects(session.pollJournal(),{status:403})
  assert.ok(emptied && session.locked)
  const before=reads.length
  await assert.rejects(session.pollJournal())
  assert.equal(reads.length,before)
})

test('Un refus 401 sur l’enveloppe suspend le compte avant toute lecture suivante',async t=>{
  const {session,reads,policy}=await fixture(t)
  policy.deny='account.key'
  policy.status=401
  await assert.rejects(session.pollJournal(),{status:401})
  assert.deepEqual(reads,['account.key'])
  assert.ok(session.revoked && session.locked)
})

test('Actualiser contrôle chaque événement en cache et conserve le refus sans réessai',async t=>{
  const {session,reads,paths,policy}=await fixture(t)
  await reconnect(session)
  assert.deepEqual(reads,['account.key',...paths])
  reads.length=0
  policy.deny=paths[2]
  await assert.rejects(reconnect(session),{status:403})
  assert.equal(reads.filter(k=>k===paths[2]).length,1)
  assert.ok(session.revoked && session.locked)
  const folders=[]
  await assert.rejects(open(config,password,{onFolder:e=>folders.push(e)}),{status:403})
  assert.deepEqual(folders,[])
  assert.ok(!reads.some(k=>k.startsWith('journal-index-v1/')))
})

test('Un index facultatif interdit ne retire pas les droits sur les sources',async t=>{
  const {session,policy,files}=await fixture(t)
  Object.defineProperty(S3.prototype,'syntheticUniformIndex',{value:true,configurable:true})
  t.after(()=>delete S3.prototype.syntheticUniformIndex)
  await session.buildJournalIndex()
  policy.deny=[...files.keys()].find(k=>k.includes('/heads/'))
  assert.ok(policy.deny)
  const next=await open(config,password)
  t.after(()=>next.lock())
  assert.ok(!next.revoked && !next.locked)
  assert.equal(next.indexedEvents,0)
  assert.deepEqual(next.view(),session.view())
})

test('Une origine synthétique annoncée par un transport externe ne couvre pas un compte réel',async()=>{
  const options={store:{syntheticUniformIndex:true,origin:config.url},
    config:{...config,url:'https://demo.s3.example.org'}}
  await assert.rejects(readIndex(options),/Index chiffré indisponible/)
  await assert.rejects(publishIndex(options,new Map()),/Index chiffré indisponible/)
})
