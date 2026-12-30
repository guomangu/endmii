import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {randomId,seal} from '../../portable/crypto.js'
import {wrapRecovery} from '../../portable/team/recovery.mjs'
import {teamClient} from './client.mjs'
import {signMessage} from './signatures.mjs'

const digest=randomId(),id='a'.repeat(32)
const project=[[7,{title:'Projet'}],[8,{id,input:{title:'Tâche'}}],[9,{id,text:'Premier'}]]
const encode=data=>new TextEncoder().encode(JSON.stringify(data))
async function fixture(t){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const pairs=new Map(['admin','alice'].map(device=>[device,generateKeyPairSync('ed25519',{
    privateKeyEncoding:{format:'pem',type:'pkcs8'},publicKeyEncoding:{format:'pem',type:'spki'}})]))
  const messages=[]
  let snapshot=null
  const request=(route,token,body)=>{
    if(route==='pull') return {messages:messages.slice(body.after,body.after+128)}
    if(route==='latest') return {snapshot}
    if(route==='snapshot'){snapshot=body;return {frontier:body.frontier}}
    assert(['initialize','append'].includes(route))
    return {seq:messages.push({...body,seq:messages.length+1})}
  }
  function client(options={}){
    const c=teamClient({org:'lab',space:'new',doc:'copy',device:'alice',role:'editor',
      authors:[...pairs].map(([name,pair])=>[name,pair.publicKey]),keys:[[1,key]],
      privateKey:pairs.get('alice').privateKey,request,...options})
    t.after(()=>c.close())
    return c
  }
  async function add([v,data],meta,device='admin'){
    const operation=messages.length.toString(16).padStart(8,'0')+randomId().slice(8)
    const body={org:'lab',space:'new',doc:'copy',device,epoch:1,generation:1,channel:'text',operation,v}
    const context=JSON.stringify(['team','lab','new','copy',device,1,1,'text',operation,v])
    const bytes=data instanceof Uint8Array?data:encode(data)
    const plain=meta?wrapRecovery(bytes,{digest,author:'ancien',revision:3,...meta}):bytes
    body.cipher=Buffer.from(await seal(key,plain,context)).toString('base64')
    body.signature=signMessage(body,pairs.get(device).privateKey)
    request('append',null,body)
  }
  return {client,add,messages}
}

test('Projet reconstruit, auteur historique, nouvelle discussion et extraction indépendante',async t=>{
  const {client,add}=await fixture(t)
  for(const entry of project) await add(entry,{})
  const verified=[]
  const c=client({onVerified:x=>verified.push(x)})
  await c.sync()
  assert.deepEqual(c.recovery,{digest,revision:3,authors:Array(3).fill('ancien')})
  c.recovery.authors.pop()
  await c.commentTask(id,'Suite')
  await c.sync()
  assert.equal(c.recoveredComments(id),1)
  assert.equal(c.recovery.authors.length,3)
  assert.deepEqual(c.taskComments(id).map(x=>x.author),['ancien','alice'])
  assert.deepEqual(verified.map(x=>x.v),[7,8,9,9])
  assert.deepEqual(verified.map(x=>x.author),['ancien','ancien','ancien','alice'])
  for(const [i,[,data]] of project.entries()) assert.deepEqual(verified[i].bytes,encode(data))
})

test('Refus du préfixe incomplet, discontinu, divergent ou signé par un éditeur',async t=>{
  for(const fault of ['court','trou','digest','frontière','auteur','tardif']){
    const {client,add}=await fixture(t)
    await add(project[0],fault==='tardif'?null:{})
    if(fault!=='court'){
      await add(project[1],fault==='trou'?null:fault==='digest'?{digest:randomId()}:
        fault==='frontière'?{revision:2}:{},fault==='auteur'?'alice':'admin')
      await add(project[2],{})
    }
    const c=client()
    await assert.rejects(c.sync())
    assert.equal(c.recovery,null)
    if(fault==='court'){
      assert.equal(c.after,0)
      const offline=client({role:'reader',privateKey:undefined,recoveryLimit:1})
      await offline.sync()
      assert.equal(offline.recovery.revision,3)
      assert.equal(offline.project.title,'Projet')
    }
  }
})

test('Les annotations gardent leur auteur et les textes ordinaires refusent le marqueur',async t=>{
  const {client,add}=await fixture(t)
  const hash=randomId()
  await add([5,{hash,pages:[[0,0,100,100]]}],{revision:2})
  await add([6,{hash,page:1,text:'Lecture',x:2,y:2}],{revision:2,author:'lecteur'})
  const c=client()
  await c.sync()
  assert.deepEqual(c.pdf.authors,['lecteur'])
  const text=await fixture(t)
  await text.add([1,{text:'non'}],{revision:1})
  await assert.rejects(text.client().sync())
})

for(const imported of [false,true])test('Instantané riche restauré avec provenance et réédition · '+(imported?'copie':'vierge'),async t=>{
  const original=await fixture(t),entries=[]
  const writer=original.client({onVerified:entry=>entries.push(entry)})
  const origin={name:'Source.guuu.json',format:'rich',revision:randomId()}
  const rich={title:'Source',v:1,comments:[],blocks:[{id:'0'.repeat(32),type:'paragraph',text:''}]}
  if(imported)await writer.initializeRich(rich,{...origin,rich})
  else await writer.initializeRich()
  await writer.sync()
  await writer.editRich({id:'0'.repeat(32),index:0,length:0,value:'Copie'})
  await writer.sync()
  assert.equal(writer.recovery,null)
  const {client,add}=await fixture(t)
  for(const {v,bytes} of entries) await add([v,bytes],{revision:2})
  const c=client()
  await c.sync()
  assert.equal(await c.saveSnapshot(),2)
  const restored=client()
  assert.equal(await restored.restoreSnapshot(),2)
  assert.deepEqual(restored.recovery,c.recovery)
  assert.deepEqual(restored.source,imported?origin:null)
  await restored.editRich({id:'0'.repeat(32),index:5,length:0,value:' !'})
  await restored.sync()
  assert.equal(restored.rich.blocks[0].text,'Copie !')
})

test('Frontière sur deux pages, aucun préfixe tronqué exposé',async t=>{
  const {client,add}=await fixture(t)
  const meta={revision:129}
  await add(project[0],meta)
  await add(project[1],meta)
  for(let n=2;n<128;n++) await add(project[2],meta)
  const calls=[]
  const c=client({onVerified:entry=>calls.push(entry.v)})
  await assert.rejects(c.sync())
  assert.equal(c.project,null)
  assert.equal(calls.length,0)
  await add(project[2],meta)
  await c.sync()
  assert.equal(c.recovery.authors.length,129)
  assert.equal(calls.length,129)
  assert.equal(c.recoveredComments(id),127)
})
