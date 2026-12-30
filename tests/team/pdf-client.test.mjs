import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {openStore} from './store.mjs'
import {randomId,seal} from '../../portable/crypto.js'
import {signMessage,verifyMessage} from './signatures.mjs'

const pdf={hash:'a'.repeat(64),pages:[[0,0,200,100]]}
const note={hash:pdf.hash,page:1,x:12,y:31,text:'annotation privée'}
const ink={hash:pdf.hash,page:1,type:'ink',points:Array.from({length:512},(_,i)=>[i%10,25])}

async function fixture(){
  const users=['admin','editor','commenter','reader'].map(role=>({device:role,role,
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})}))
  const messages=[],attempts=[]
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  function request(route,token,body){
    if(route==='pull') return {messages:messages.slice(body.after)}
    assert.ok(verifyMessage(body,users.find(u=>u.device===body.device).publicKey))
    assert.equal(route,body.v===5?'initialize':'append')
    attempts.push(body)
    const prior=messages.find(m=>m.signature===body.signature)
    if(prior) return {seq:prior.seq}
    const frontier=body.v===5?0:parseInt(body.operation.slice(0,8),16)
    if(frontier!==messages.length) throw Object.assign(Error('Conflit'),{status:409})
    messages.push({...body,seq:messages.length+1})
    throw Error('Réponse perdue')
  }
  function client(role='admin',options={}){
    return teamClient({org:'atelier',space:'essai',doc:'note',...users.find(u=>u.role===role),
      keys:[[1,key]],authors:users.map(u=>[u.device,u.publicKey]),request,...options})
  }
  return {messages,attempts,client}
}

test('PDF partagé · signatures, accusés perdus, CAS concurrent et relecture',async()=>{
  const {messages,attempts,client}=await fixture()
  const a=client(),b=client('editor'),c=client('commenter')
  await assert.rejects(c.initializePdf(pdf),{status:403})
  assert.equal(await a.initializePdf(pdf),1)
  assert.deepEqual(attempts[0],attempts[1])
  await assert.rejects(b.initializePdf(pdf),{status:409})
  await b.sync()
  await a.addPdfNote(note)
  assert.equal(await b.addPdfNote(ink),3)
  await a.sync()
  await c.sync()
  assert.deepEqual(c.pdf,{...pdf,notes:[note,ink],authors:['admin','editor']})
  assert.deepEqual(a.pdf,b.pdf)
  assert.deepEqual(b.pdf,c.pdf)
  assert.deepEqual(messages.map(m=>m.v),[5,6,6])
  assert.doesNotMatch(JSON.stringify(messages),/annotation privée|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/)
  assert.equal(c.text,'')
  assert.equal(c.rich,null)
  c.pdf.notes.length=0
  assert.equal(c.pdf.notes.length,2)
  await assert.rejects(c.addPdfNote(note),{status:403})
  await assert.rejects(a.saveSnapshot())
  await assert.rejects(a.restoreSnapshot())
  await assert.rejects(a.insert(0,'interdit'))
  await assert.rejects(a.editRich({add:'table'}))
  await assert.rejects(a.comment(0,1,'interdit'))
  await assert.rejects(a.initializeRich())
  c.close()
  assert.throws(()=>c.pdf)
})

test('PDF partagé · bornes, conflit au plafond, signature invalide sans mutation',async()=>{
  const {messages,client}=await fixture()
  const a=client(),b=client('editor')
  await assert.rejects(a.initializePdf({...pdf,pages:[]}))
  await assert.rejects(a.initializePdf({...pdf,extra:'champ'}))
  await a.initializePdf(pdf)
  await a.addPdfNote(ink)
  await b.sync()
  await a.addPdfNote(ink)
  await assert.rejects(b.addPdfNote(ink))
  assert.equal(messages.length,3)
  assert.deepEqual(a.pdf,b.pdf)
  for(const patch of [{hash:'b'.repeat(64)},{x:999},{text:''},{device:'admin'}])
    await assert.rejects(a.addPdfNote({...note,...patch}))
  const r=client('reader')
  messages[2].cipher='AAAA'
  await assert.rejects(r.sync())
  assert.equal(r.after,2)
  assert.deepEqual(r.pdf.notes,[ink])
})

async function journal(t){
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const users=['admin','editor','reader'].map(role=>({
    org:'atelier',space:'essai',doc:'note',device:role,role,token:randomId(),
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  }))
  for(const {privateKey,...row} of users) store.seed(row)
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const request=(route,token,body)=>store[route](token,body)
  function client(role,transport=request){
    const c=teamClient({...users.find(user=>user.role===role),keys:[[1,key]],
      authors:users.map(u=>[u.device,u.publicKey]),request:transport})
    t.after(()=>c.close())
    return c
  }
  // Simulate an incompatible authorized writer. The opaque relay can check
  // the signature and sequence, but cannot inspect the encrypted geometry.
  async function incompatible(after,data){
    const {org,space,doc,device,token,privateKey}=users[0]
    const v=after?6:5,operation=after.toString(16).padStart(8,'0')+randomId().slice(8)
    const body={org,space,doc,device,operation,v,epoch:1,generation:1,channel:'text'}
    const context=JSON.stringify(['team',org,space,doc,device,1,1,'text',operation,v])
    body.cipher=Buffer.from(await seal(key,Buffer.from(JSON.stringify(data)),context)).toString('base64')
    body.signature=signMessage(body,privateKey)
    return request(after?'append':'initialize',token,body)
  }
  return {request,client,incompatible}
}

test('SQLite · à 1024 points deux ajouts concurrents de 176, une seule publication malgré deux accusés perdus',async t=>{
  const {request,client}=await journal(t)
  const attempts=[]
  let conflicts=0
  function transport(route,token,body){
    if(route!=='append' || !body.operation.startsWith('00000003')) return request(route,token,body)
    attempts.push(body)
    try{request(route,token,body)}
    catch(error){
      assert.equal(error.status,409)
      conflicts++
      throw error
    }
    throw Error('Réponse perdue après validation SQLite')
  }
  const a=client('admin',transport),b=client('editor',transport)
  await a.initializePdf(pdf)
  await a.addPdfNote(ink)
  await a.addPdfNote(ink)
  await b.sync()
  const additions=[0,1].map(i=>({...ink,points:ink.points.slice(i,i+176)}))
  const results=await Promise.allSettled([a.addPdfNote(additions[0]),b.addPdfNote(additions[1])])
  const winner=results.findIndex(r=>r.status==='fulfilled')
  assert.notEqual(winner,-1)
  assert.equal(results[winner].value,4)
  assert.equal(results[1-winner].status,'rejected')
  assert.match(results[1-winner].reason.message,/Annotations invalides/)
  assert.equal(conflicts,1)
  assert.equal(attempts.length,3)
  const author=['admin','editor'][winner]
  const retries=attempts.filter(body=>body.device===author)
  assert.equal(retries.length,2)
  assert.deepEqual(retries[0],retries[1])
  const fresh=client('reader')
  await fresh.sync()
  assert.equal(fresh.after,4)
  assert.deepEqual(fresh.pdf,{...pdf,notes:[ink,ink,additions[winner]],authors:['admin','admin',author]})
  assert.deepEqual(a.pdf,fresh.pdf)
  assert.deepEqual(b.pdf,fresh.pdf)
})

test('SQLite · contenu v5 ou v6 signé incompatible, arrêt au dernier préfixe validé',async t=>{
  const first=await journal(t)
  await first.incompatible(0,{...pdf,pages:[]})
  const r=first.client('reader')
  await assert.rejects(r.sync())
  assert.equal(r.after,0)
  assert.equal(r.pdf,null)
  const second=await journal(t)
  const a=second.client('admin')
  await a.initializePdf(pdf)
  await a.addPdfNote(ink)
  await a.addPdfNote(ink)
  await second.incompatible(3,{...ink,points:ink.points.slice(0,177)})
  await second.incompatible(4,note)
  const fresh=second.client('reader')
  for(const client of [a,fresh]){
    await assert.rejects(client.sync(),{code:'BAD_PDF_SUFFIX',message:/Annotations invalides/})
    assert.equal(client.after,3)
    assert.deepEqual(client.pdf.notes,[ink,ink])
  }
})

test('SQLite · trois gestes concurrents, deux conflits successifs puis publication unique',async t=>{
  const {request,client}=await journal(t)
  const a=client('admin'),b=client('editor')
  await a.initializePdf(pdf)
  const frontiers=[]
  const c=client('editor',async(route,token,body)=>{
    if(route==='append'){
      frontiers.push(parseInt(body.operation.slice(0,8),16))
      const other=[a,b][frontiers.length-1]
      if(other){
        await other.sync()
        await other.addPdfNote({...note,text:'Concurrent '+frontiers.length})
      }
    }
    return request(route,token,body)
  })
  await c.sync()
  assert.equal(await c.addPdfNote(note),4)
  assert.deepEqual(frontiers,[1,2,3])
  const reader=client('reader')
  await reader.sync()
  assert.deepEqual(reader.pdf.notes.map(n=>n.text),['Concurrent 1','Concurrent 2',note.text])
})
