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

const imported={v:2,title:'Projet été',comments:[],blocks:[
  {id:'table',type:'table',rows:[['A','B'],['C','D']]},
  {id:'0'.repeat(32),type:'heading',text:'Résumé'},
  {id:'liste',type:'list',items:['Pomme','Poire','Orange']},
  {id:'p',type:'paragraph',text:'Première ligne\nDeuxième ligne'}
]}

test('Import riche atomique, ordre, titre, réédition et rejeu par instantané',async()=>{
  const {messages,client}=await fixture()
  const a=client(),b=client('bob')
  const results=await Promise.allSettled([a.initializeRich(imported),b.initializeRich(imported)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409)
  assert.equal(messages.length,1)
  assert.doesNotMatch(JSON.stringify(messages),/Projet|Résumé|Orange/)
  await Promise.all([a.sync(),b.sync()])
  assert.deepEqual(a.rich,b.rich)
  assert.equal(a.rich.title,imported.title)
  assert.equal(a.rich.v,2)
  assert.equal(a.rich.blocks[1].id,'0'.repeat(32))
  assert.equal(new Set(a.rich.blocks.map(block=>block.id)).size,4)
  const values=doc=>doc.blocks.map(({id,...rest})=>rest)
  assert.deepEqual(values(a.rich),values(imported))
  await a.editRich({id:a.rich.blocks[0].id,row:0,column:0,index:0,length:1,value:'Essai'})
  await b.editRich(insert('Nouveau '))
  await a.sync()
  await b.sync()
  await a.sync()
  assert.deepEqual(a.rich,b.rich)
  assert.equal(a.rich.blocks[0].rows[0][0],'Essai')
  assert.equal(a.rich.blocks[1].text,'Nouveau Résumé')
  await a.saveSnapshot()
  const c=client('reader')
  await c.restoreSnapshot()
  assert.deepEqual(c.rich,a.rich)
})

test('Refus sans publication des contenus riches non pris en charge',async()=>{
  const {messages,client}=await fixture()
  const a=client()
  const p=imported.blocks[3]
  for(const patch of [{comments:[{id:'a'}]},{v:3},{title:'x'.repeat(513)},{blocks:[]},
    {blocks:[p,p]},{blocks:[{...p,type:'image'}]},{blocks:[{...p,type:'link'}]},
    {blocks:[{...p,text:'a\rb'}]},{blocks:[{...p,text:'X'.repeat(64001)}]},
    {blocks:[{...imported.blocks[2],items:['a','b']}]},
    {blocks:[{...imported.blocks[0],rows:[['a'],['b']]}]}])
    await assert.rejects(a.initializeRich({...imported,...patch}))
  assert.equal(messages.length,0)
  await a.initializeRich({...imported,v:1,title:''})
  await a.sync()
  assert.equal(a.rich.v,1)
  assert.equal(a.rich.title,'')
})

test('Provenance riche chiffrée, relecture du journal et preuve locale',async()=>{
  const {messages,client}=await fixture()
  const origin={name:'Origine privée.guuu.json',format:'rich',revision:'f'.repeat(64)}
  const preview={...origin,rich:imported}
  const a=client()
  for(const patch of [{name:'../secret.guuu.json'},{format:'md'},{revision:'x'},
    {rich:{...imported,title:'Autre'}},{extra:'inconnu'}])
    await assert.rejects(a.initializeRich(imported,{...preview,...patch}))
  assert.equal(messages.length,0)
  await a.initializeRich(imported,preview)
  await a.sync()
  await a.editRich(insert('Modification '))
  await a.sync()
  await a.saveSnapshot()
  assert.doesNotMatch(JSON.stringify(messages),/Origine|ffffffffff|Projet|Modification/)
  const b=client('bob')
  await b.sync()
  assert.deepEqual(b.source,origin)
  assert.deepEqual(b.rich,a.rich)
  const cache=new Map()
  const proof={read:k=>cache.get(k),write:(k,v)=>cache.set(k,v)}
  for(const hit of [false,true]){
    const c=client('reader',{proof})
    assert.equal(await c.restoreSnapshot(),2)
    assert.equal(c.snapshotVerifiedLocally,hit)
    assert.deepEqual(c.source,origin)
    assert.deepEqual(c.rich,a.rich)
  }
})
