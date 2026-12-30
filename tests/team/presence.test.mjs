import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {verifyMessage} from './signatures.mjs'

async function fixture(t){
  const generate=()=>crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const keys=new Map([[1,await generate()]])
  const presenceKeys=new Map([[1,await generate()]])
  const members=['editor','reader'].map(device=>({device,role:device,
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})}))
  const authors=new Map(members.map(m=>[m.device,m.publicKey]))
  const positions=new Map(),log=[]
  function request(route,token,m){
    if(route==='append') return {seq:log.push({...m,seq:log.length+1})}
    if(route==='pull') return {messages:log.slice(m.after)}
    assert.equal(route,'presence')
    assert.equal(m.channel,'presence')
    assert.ok(verifyMessage(m,authors.get(m.device)))
    assert.match(m.operation,/^\d{13}$/)
    assert.ok(m.cipher.length<=512)
    if(m.cipher==='leave') positions.delete(m.device)
    else positions.set(m.device,m)
    return {messages:[...positions.values()].filter(p=>p.device!==m.device)}
  }
  const [a,b]=members.map(m=>teamClient({...m,org:'org',space:'s',doc:'d',authors,keys,presenceKeys,request}))
  t.after(()=>{a.close();b.close()})
  await a.insert(0,'🌿 confidentiel')
  await a.sync()
  await b.sync()
  return {a,b,positions}
}

test('Sélection relative chiffrée, curseur, départ et expiration',async t=>{
  const {a,b,positions}=await fixture(t)
  await b.presence(3,15)
  const previous=positions.get('reader')
  assert.ok(!JSON.stringify(previous).includes('confidentiel'))
  await a.insert(0,'ici ')
  const [peer]=await a.presence()
  assert.deepEqual(peer,{device:'reader',start:7,end:19,expires:Number(previous.operation)+6000})
  await b.presence(15,15)
  assert.ok(positions.get('reader').operation>previous.operation)
  assert.equal((await a.presence())[0].start,19)
  assert.equal(b.pending,0)
  await b.leave()
  assert.deepEqual(await a.presence(),[])
  await b.presence()
  assert.equal((await a.presence())[0].start,null)
  const later=Date.now()+7000
  t.mock.method(Date,'now',()=>later)
  assert.deepEqual(await a.presence(),[])
})

test('Refus des sélections invalides, des substitutions et des signatures altérées',async t=>{
  const {a,b,positions}=await fixture(t)
  for(const indices of [[1,2],[0,16],[1,1],[null,2],[3,2]]) await assert.rejects(b.presence(...indices))
  await b.presence(3,15)
  await a.replace(3,12,'nouveau')
  assert.equal((await a.presence())[0].start,null)
  const valid=positions.get('reader')
  for(const patch of [{signature:'f'.repeat(88)},{epoch:2},{doc:'autre'},{channel:'text'},{seq:1}]){
    positions.set('reader',{...valid,...patch})
    await assert.rejects(a.presence())
  }
})
