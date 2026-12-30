import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPairSync} from 'node:crypto'
import * as Y from 'yjs'
import {teamClient} from './client.mjs'
import {openStore} from './store.mjs'
import {signSnapshot,verifySnapshot} from './signatures.mjs'
import {randomId,seal} from '../../portable/crypto.js'

async function lab(t){
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const users=['admin','editor','reader'].map(role=>({
    org:'lab',space:'sample',doc:'note',device:role,role,token:randomId(),
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  }))
  const authors=new Map(users.map(u=>[u.device,u.publicKey]))
  for(const {privateKey,...seed} of users) store.seed(seed)
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const request=async(route,token,body)=>store[route](token,body)
  function client(user,transport=request){
    const c=teamClient({...user,authors,keys:new Map([[1,key]]),request:transport})
    t.after(()=>c.close())
    return c
  }
  const [admin,editor,reader]=users
  const query={org:'lab',space:'sample',doc:'note',device:admin.device,epoch:1,generation:1,channel:'text'}
  const source=client(admin)
  await source.insert(0,'Note 🌿')
  await source.sync()
  await source.replace(0,4,'Texte')
  await source.sync()
  assert.equal(await source.saveSnapshot(),2)
  const {snapshot}=store.latest(admin.token,query)
  assert.ok(verifySnapshot(snapshot,admin.publicKey))
  return {source,snapshot,query,admin,editor,reader,store,request,client,key}
}

test('Instantané contrôlé, historique intégral conservé puis suite appliquée une fois',async t=>{
  const {source,client,reader,query,store,admin,snapshot}=await lab(t)
  await source.insert(source.text.length,' après')
  await source.sync()
  const target=client(reader)
  assert.equal(await target.restoreSnapshot(),2)
  assert.equal(target.text,'Texte 🌿')
  await target.sync()
  await target.sync()
  assert.equal(target.after,3)
  assert.equal(target.text,source.text)
  assert.equal(store.pull(admin.token,{...query,after:0}).messages.length,3)
  assert.throws(()=>store.snapshot(admin.token,snapshot))
  await assert.rejects(target.saveSnapshot())
  await assert.rejects(target.restoreSnapshot())
  assert.equal(target.text,source.text)
  await source.insert(0,'Privé ')
  await assert.rejects(source.saveSnapshot())
  await assert.rejects(source.restoreSnapshot())
  assert.equal(source.pending,1)
  assert.equal(source.text,'Privé Texte 🌿 après')
  assert.equal(store.latest(admin.token,query).snapshot.frontier,2)
})

test('Rejet sans mutation des ruptures de séquence, contextes étrangers et signatures invalides',async t=>{
  const {reader,client,request}=await lab(t)
  for(const fault of ['cipher','signature','epoch','generation','device','doc','space','org','channel','frontier','gap']){
    const target=client(reader,async(...args)=>{
      const result=await request(...args)
      if(args[0]==='latest' && fault!=='gap'){
        const msg=result.snapshot
        if(typeof msg[fault]==='number') msg[fault]++
        else msg[fault]='X'+msg[fault]
      }
      if(args[0]==='pull' && fault==='gap') result.messages.shift()
      return result
    })
    await assert.rejects(target.restoreSnapshot(),undefined,fault)
    assert.equal(target.after,0)
    assert.equal(target.text,'')
  }
})

test('Un texte identique dans un autre état Yjs signé ne constitue pas une restauration valide',async t=>{
  const {source,snapshot,key,admin,client,reader,request}=await lab(t)
  const other=new Y.Doc()
  other.getText('text').insert(0,source.text)
  const {org,space,doc,device,epoch,generation,channel,frontier,v}=snapshot
  const scope=JSON.stringify(['team-snapshot',org,space,doc,device,epoch,generation,channel,frontier,v])
  const bytes=await seal(key,Y.encodeStateAsUpdate(other),scope)
  other.destroy()
  const different={...snapshot,cipher:Buffer.from(bytes).toString('base64')}
  different.signature=signSnapshot(different,admin.privateKey)
  assert.equal(verifySnapshot(different,admin.publicKey),true)
  const target=client(reader,(route,...args)=>route==='latest'?{snapshot:different}:request(route,...args))
  await assert.rejects(target.restoreSnapshot())
  assert.equal(target.after,0)
  assert.equal(target.text,'')
  await target.sync()
  assert.equal(target.text,source.text)
})

test('La validation traverse une page entière, puis la rotation impose une nouvelle époque',async t=>{
  const {source,client,admin,editor,reader,store,query}=await lab(t)
  for(let i=0;i<128;i++) await source.insert(source.text.length,'a')
  await source.sync()
  assert.equal(await source.saveSnapshot(),130)
  const target=client(reader)
  assert.equal(await target.restoreSnapshot(),130)
  assert.equal(target.text,source.text)
  const {channel,...context}=query
  store.revoke(admin.token,{...context,target:editor.device})
  store.rotate(admin.token,context)
  assert.equal(store.latest(admin.token,{...query,epoch:2}).snapshot,null)
  assert.throws(()=>store.latest(editor.token,{...query,device:editor.device,epoch:2}),{status:403})
  await assert.rejects(source.saveSnapshot())
  assert.equal(source.text,target.text)
})
