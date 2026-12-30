import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {verifyMessage} from './signatures.mjs'

const source={name:'note confidentielle.md',format:'md',revision:'a'.repeat(64),text:'Note partagée 🌿'}

async function fixture(){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519',{
    publicKeyEncoding:{format:'pem',type:'spki'},privateKeyEncoding:{format:'pem',type:'pkcs8'}
  })
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const messages=[]
  const attempts=[]
  let snapshot=null
  async function request(route,token,body){
    if(route==='initialize'){
      attempts.push(body)
      assert.equal(body.v,2)
      assert.ok(verifyMessage(body,publicKey))
      if(!messages.length){
        messages.push({...body,seq:1})
        throw Error('Réponse perdue')
      }
      if(messages[0].signature!==body.signature) throw Object.assign(Error('Conflit'),{status:409})
      return {seq:1}
    }
    if(route==='append'){
      assert.equal(body.v,1)
      return {seq:messages.push({...body,seq:messages.length+1})}
    }
    if(route==='pull') return {messages:messages.slice(body.after)}
    if(route==='snapshot'){snapshot=body;return {frontier:body.frontier}}
    if(route==='latest') return {snapshot}
    assert.fail(route)
  }
  const client=(options={})=>teamClient({org:'atelier',space:'essai',doc:'note',device:'alice',
    keys:[[1,key]],privateKey,authors:[['alice',publicKey]],request,...options})
  return {client,messages,attempts}
}

test('Import chiffré idempotent, lecture vérifiée, reprise par instantané et suite v1',async()=>{
  const {client,attempts,messages}=await fixture()
  const a=client()
  assert.equal(await a.initialize(source),1)
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[0],attempts[1])
  for(const token of [source.name,source.text,source.revision])
    assert.ok(!JSON.stringify(attempts).includes(token))
  assert.equal(a.pending,0)
  assert.equal(a.after,0)
  assert.equal(a.text,'')
  await assert.rejects(a.insert(0,'x'))
  await a.sync()
  assert.equal(a.text,source.text)
  await assert.rejects(a.initialize(source))
  await assert.rejects(client().initialize(source),{status:409})
  assert.equal(attempts.length,3)
  assert.equal(await a.saveSnapshot(),1)
  await a.insert(0,'suite ')
  await a.sync()
  const b=client()
  assert.equal(await b.restoreSnapshot(),1)
  await b.sync()
  assert.equal(b.text,'suite '+source.text)
  const entry=messages[0]
  const outbox=new Map([[entry.operation,entry]])
  await assert.rejects(client({outbox}).sync())
  assert.equal(outbox.size,1)
  messages[1]={...entry,seq:2}
  const replay=client()
  await assert.rejects(replay.sync())
  assert.equal(replay.after,1)
})

test('Une note vide initialise la première séquence, import borné et refus si file en cours',async()=>{
  const {client,attempts}=await fixture()
  const a=client()
  for(const invalid of [{text:'a'.repeat(64001)},{format:'pdf'},{name:''},{revision:'incomplète'}])
    await assert.rejects(a.initialize({...source,...invalid}))
  await a.insert(0,'frappe')
  await assert.rejects(a.initialize(source))
  assert.equal(attempts.length,0)
  const b=client()
  await b.initialize({...source,text:'',format:'txt'})
  await b.sync()
  assert.equal(b.after,1)
  assert.equal(b.text,'')
  await b.insert(0,'texte')
  await b.sync()
  assert.equal(b.text,'texte')
})
