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

const reference=()=>({space:randomId(),id:randomId(),revision:randomId()})

test('Lien opaque chiffré, accusés perdus, révisions et relecture depuis un ancien projet',async t=>{
  const {a,id,other,client,request}=await fixture(t)
  const sent=[]
  const editor=client('editor',(route,token,body)=>{
    const result=request(route,token,body)
    if(route==='append'){
      sent.push(body)
      throw Error('Réponse perdue')
    }
    return result
  })
  await editor.sync()
  assert.equal(editor.taskLink(id),null)
  const first=reference(),input={...first}
  const pending=editor.setTaskLink(id,1,input)
  input.id=randomId()
  assert.equal(await pending,4)
  assert.equal(sent.length,2)
  assert.equal(sent[0].v,8)
  assert.deepEqual(sent[0],sent[1])
  for(const value of Object.values(first)) assert(!JSON.stringify(sent).includes(value))
  editor.taskLink(id).revision=randomId()
  assert.deepEqual(editor.taskLink(id),first)
  assert.equal(editor.taskLink(other),null)
  assert.equal(editor.project.revision,4)
  assert.equal(editor.project.tasks[0].revision,2)
  assert(!JSON.stringify(editor.project).includes(first.space))
  await a.sync()
  const second=reference()
  await a.setTaskLink(id,2,second)
  const reader=client('reader')
  await reader.sync()
  assert.deepEqual(reader.taskLink(id),second)
  await a.setTaskLink(id,3,null)
  await reader.sync()
  assert.equal(reader.taskLink(id),null)
  assert.equal(reader.project.tasks[0].revision,4)
  assert.equal(reader.project.revision,6)
  reader.close()
  assert.throws(()=>reader.taskLink(id))
})

test('Conflit sur une tâche, droits et archive',async t=>{
  const {a,id,client}=await fixture(t)
  const editor=client('editor')
  await editor.sync()
  const link=reference()
  await a.setTaskLink(id,1,link)
  await assert.rejects(editor.setTaskLink(id,1,reference()),{status:409,code:'TASK_CONFLICT'})
  assert.deepEqual(editor.taskLink(id),link)
  for(const role of ['reader','commenter']){
    const viewer=client(role)
    await viewer.sync()
    assert.deepEqual(viewer.taskLink(id),link)
    await assert.rejects(viewer.setTaskLink(id,2,null),{status:403})
  }
  await a.archiveProject(4,true)
  await assert.rejects(editor.setTaskLink(id,2,null),{status:409,code:'PROJECT_ARCHIVED'})
  assert.deepEqual(editor.taskLink(id),link)
  await a.archiveProject(5,false)
  await a.updateTask(id,2,{title:'Renommée'})
  assert.deepEqual(a.taskLink(id),link)
  await assert.rejects(a.setTaskLink(id,2,null),{status:409})
})

test('Référence stricte, aucun champ de contenu ni écriture en cas de refus',async t=>{
  const {a,id}=await fixture(t)
  const link=reference()
  for(const invalid of [undefined,false,{},[],{...link,title:'Secret'},{...link,id},
    {...link,space:'abc'},{...link,revision:'A'.repeat(64)}])
    await assert.rejects(a.setTaskLink(id,1,invalid))
  await assert.rejects(a.setTaskLink('f'.repeat(32),1,link))
  assert.equal(a.after,3)
  assert.equal(a.taskLink(id),null)
})

test('Passage local dans un seul sens, consommé à la lecture et périmé même en mémoire',async t=>{
  const {sendTaskLink,takeTaskLink,checkTaskLink}=await import('../../portable/documents/task-link.js')
  const storage=new Map()
  const url=new URL('http://127.0.0.1:18543/')
  const dataset={teamLab:'local'}
  const globals={location:url,document:{documentElement:{dataset}},sessionStorage:{
    setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k)
  }}
  for(const [k,v] of Object.entries(globals)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{value:v,configurable:true})
    t.after(()=>{if(previous) Object.defineProperty(globalThis,k,previous)
      else delete globalThis[k]})
  }
  let now=1000
  t.mock.method(Date,'now',()=>now)
  const link=reference()
  assert.throws(()=>sendTaskLink('personal',link))
  sendTaskLink('team',link)
  url.pathname='/team/'
  const prepared=takeTaskLink('team')
  assert.deepEqual(checkTaskLink(prepared),link)
  assert.equal(takeTaskLink('team'),null)
  assert.throws(()=>checkTaskLink(structuredClone(prepared)))
  sendTaskLink('personal',prepared)
  now+=300000
  assert.throws(()=>checkTaskLink(prepared))
  url.pathname='/'
  assert.equal(takeTaskLink('personal'),null)
  assert.equal(storage.size,0)
  sendTaskLink('team',link)
  url.pathname='/team/'
  dataset.teamUnavailable='true'
  assert.equal(takeTaskLink('team'),null)
  assert.equal(storage.size,0)
  delete dataset.teamUnavailable
  url.hostname='example.invalid'
  assert.throws(()=>sendTaskLink('personal',link))
})
