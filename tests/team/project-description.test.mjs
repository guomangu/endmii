import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'
import {randomId} from '../../portable/crypto.js'

async function fixture(t){
  const store=openStore(':memory:')
  t.after(()=>store.close())
  const users=['admin','editor','commenter','reader'].map(role=>({
    org:'lab',space:'sample',doc:'note',device:role,role,token:randomId(),
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  }))
  const authors=new Map(users.map(u=>[u.device,u.publicKey]))
  for(const {privateKey,...seed} of users) store.seed(seed)
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const request=(route,token,body)=>store[route](token,body)
  function client(role,transport=request){
    const c=teamClient({...users.find(u=>u.role===role),authors,keys:[[1,key]],request:transport})
    t.after(()=>c.close())
    return c
  }
  const a=client('admin')
  await a.initializeProject('Projet')
  await a.addTask({title:'Un'})
  await a.addTask({title:'Deux'})
  const [{id},{id:other}]=a.project.tasks
  return {a,id,other,client,request}
}

test('Descriptions · fusion de deux auteurs, séparation des tâches et des révisions',async t=>{
  const {a,id,other,client}=await fixture(t)
  const b=client('editor')
  const project=a.project
  assert.deepEqual(a.description(id),{text:'',state:null})
  await a.saveDescription(id,null,'milieu')
  await b.sync()
  await Promise.all([a.saveDescription(id,a.description(id).state,'avant milieu'),
    b.saveDescription(id,b.description(id).state,'milieu après')])
  await a.sync()
  await b.sync()
  assert.deepEqual(a.description(id),b.description(id))
  assert.equal(a.description(id).text,'avant milieu après')
  assert.deepEqual(a.project,project)
  assert.deepEqual(b.project,project)
  assert.equal(b.description(other).text,'')
  await assert.rejects(b.saveDescription(other,b.description(id).state,'fuite'))
  const snapshot=a.description(id)
  snapshot.state.fill(0)
  assert.equal(a.description(id).text,'avant milieu après')
  await a.updateTask(id,1,{status:'done'})
  for(const role of ['reader','commenter']){
    const reader=client(role)
    await reader.sync()
    assert.deepEqual(reader.description(id),a.description(id))
    assert.equal(reader.project.revision,4)
    assert.equal(reader.project.tasks[0].revision,2)
    await assert.rejects(reader.saveDescription(id,null,'interdit'),{status:403})
    assert.throws(()=>reader.description('inconnu'))
  }
})

test('Descriptions · double accusé perdu et coupure avant relecture, reprise sans doublon',async t=>{
  const {a,id,client,request}=await fixture(t)
  let offline=false
  const sent=[]
  const b=client('editor',(route,token,body)=>{
    if(offline && route==='pull') throw Error('Coupure')
    const result=request(route,token,body)
    if(offline){sent.push(body);throw Error('Réponse perdue')}
    return result
  })
  await b.sync()
  offline=true
  await assert.rejects(b.saveDescription(id,null,'Début'),/Coupure/)
  assert.equal(sent.length,2)
  assert.deepEqual(sent[0],sent[1])
  assert.doesNotMatch(JSON.stringify(sent),/Début/)
  offline=false
  await a.sync()
  assert.equal(a.description(id).text,'Début')
  await a.saveDescription(id,a.description(id).state,'A · Début')
  await b.saveDescription(id,null,'Début suite')
  await b.saveDescription(id,null,'Début suite')
  await a.sync()
  assert.equal(a.description(id).text,'A · Début suite')
  assert.equal(a.after,6)
  assert.deepEqual(a.description(id),b.description(id))
})
