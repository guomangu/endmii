import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {verifyMessage} from './signatures.mjs'

async function fixture(){
  const ids=['alice','bob','reader']
  const users=ids.map(device=>({device,...generateKeyPairSync('ed25519',{
    publicKeyEncoding:{format:'pem',type:'spki'},privateKeyEncoding:{format:'pem',type:'pkcs8'}
  })}))
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  let snapshot=null
  const messages=[]
  function request(route,token,body){
    if(route==='pull') return {messages:messages.slice(body.after)}
    if(route==='snapshot'){snapshot=body;return {frontier:body.frontier}}
    if(route==='latest') return {snapshot}
    assert.ok(verifyMessage(body,users.find(u=>u.device===body.device).publicKey))
    if(route==='initialize'){
      if(messages.length) throw Object.assign(Error('Conflit'),{status:409})
    }else assert.equal(route,'append')
    return {seq:messages.push({...body,seq:messages.length+1})}
  }
  function client(device='alice',options={}){
    return teamClient({org:'atelier',space:'essai',doc:'note',...users.find(u=>u.device===device),
      keys:[[1,key]],role:device==='reader'?'reader':'editor',request,
      authors:users.map(u=>[u.device,u.publicKey]),...options})
  }
  return {messages,client}
}

const insert=value=>({id:'0'.repeat(32),index:0,length:0,value})
test('Coédition structurée, versions signées, convergence, droits, preuve locale',async()=>{
  const {messages,client}=await fixture()
  const a=client(),b=client('bob'),r=client('reader')
  await assert.rejects(r.initializeRich())
  await a.initializeRich()
  await assert.rejects(b.initializeRich(),{status:409})
  await Promise.all([a.sync(),b.sync(),r.sync()])
  await assert.rejects(r.editRich(insert('interdit')))
  await assert.rejects(a.insert(0,'texte brut'))
  await assert.rejects(a.editRich({add:'html'}))
  await a.editRich(insert('Bonjour'))
  await b.editRich(insert('Salut'))
  await b.editRich({add:'table'})
  await a.sync()
  await b.sync()
  await a.sync()
  assert.deepEqual(a.rich,b.rich)
  assert.deepEqual(JSON.parse(a.text),a.rich)
  assert.match(a.rich.blocks[0].text,/Bonjour/)
  assert.match(a.rich.blocks[0].text,/Salut/)
  assert.deepEqual(messages.map(m=>m.v),[3,4,4,4])
  assert.doesNotMatch(JSON.stringify(messages),/Bonjour|Salut|table/)
  await a.saveSnapshot()
  const cache=new Map()
  const proof={read:k=>cache.get(k),write:(k,v)=>cache.set(k,v)}
  for(const hit of [false,true]){
    const c=client('reader',{proof})
    assert.equal(await c.restoreSnapshot(),4)
    assert.equal(c.snapshotVerifiedLocally,hit)
    assert.deepEqual(c.rich,a.rich)
  }
})

test('File froide structurée et refus du mélange signé sans altérer le document',async()=>{
  const {messages,client}=await fixture()
  const outbox=new Map()
  const a=client('alice',{outbox})
  await a.initializeRich()
  await a.sync()
  await a.editRich(insert('hors ligne'))
  a.close()
  const b=client('alice',{outbox})
  await b.sync()
  assert.equal(b.rich.blocks[0].text,'hors ligne')
  assert.equal(b.pending,0)
  const before=b.text
  const bad=client('bob')
  await bad.insert(0,'texte brut')
  await assert.rejects(bad.editRich(insert('rich')))
  await assert.rejects(bad.sync())
  assert.equal(messages.at(-1).v,1)
  await assert.rejects(b.sync())
  assert.equal(b.text,before)
  assert.equal(b.after,2)
})
