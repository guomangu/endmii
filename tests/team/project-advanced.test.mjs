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

test('Relations · hiérarchie et dépendances validées ensemble, refus des cycles',async t=>{
  const {a,id,other,client}=await fixture(t)
  await a.updateTask(other,1,{parent:id})
  await assert.rejects(a.updateTask(id,1,{parent:other}))
  await assert.rejects(a.updateTask(other,2,{depends:[id]}))
  await a.addTask({title:'Trois',parent:id,depends:[other]})
  const third=a.project.tasks[2].id
  await assert.rejects(a.updateTask(other,2,{depends:[third]}))
  await assert.rejects(a.updateTask(other,2,{depends:[other]}))
  await assert.rejects(a.updateTask(other,2,{depends:['absent']}))
  await a.updateTask(other,2,{parent:null})
  const reader=client('reader')
  await reader.sync()
  assert.deepEqual(reader.project,a.project)
  assert.equal(reader.project.tasks[1].parent,null)
  assert.deepEqual(reader.project.tasks[2].depends,[other])
})

test('Commentaires · auteur signé, concurrence et permissions distinctes',async t=>{
  const {a,id,other,client,request}=await fixture(t)
  const messages=[]
  const c=client('commenter',(route,token,body)=>{
    const result=request(route,token,body)
    if(route==='append'){
      messages.push(body)
      throw Error('Réponse perdue')
    }
    return result
  })
  const reader=client('reader')
  await Promise.all([c.sync(),reader.sync()])
  await assert.rejects(c.updateTask(id,1,{title:'Interdit'}),{status:403})
  await assert.rejects(reader.commentTask(id,'Interdit'),{status:403})
  await assert.rejects(c.commentTask(id,'  '))
  await assert.rejects(a.commentTask(id,'x'.repeat(4097)))
  await a.commentTask(id,'Note privée')
  await c.commentTask(id,'Autre note')
  assert.equal(messages.length,2)
  assert.deepEqual(messages[0],messages[1])
  assert.equal(messages[0].v,9)
  assert.doesNotMatch(JSON.stringify(messages),/Autre note/)
  await reader.sync()
  assert.deepEqual(reader.taskComments(id),[
    {author:'admin',text:'Note privée'},{author:'commenter',text:'Autre note'}])
  assert.deepEqual(reader.taskComments(other),[])
  reader.taskComments(id)[0].author='faux'
  assert.equal(reader.taskComments(id)[0].author,'admin')
  assert.equal(reader.project.revision,5)
  assert.equal(reader.project.tasks[0].revision,3)
})

test('Archivage administratif · conflit, lecture seule et réouverture',async t=>{
  const {a,id,client}=await fixture(t)
  const editor=client('editor')
  await editor.sync()
  await assert.rejects(editor.archiveProject(3,true),{status:403})
  await editor.commentTask(id,'Avant archive')
  await assert.rejects(a.archiveProject(3,true),{code:'PROJECT_CONFLICT'})
  await a.archiveProject(4,true)
  await assert.rejects(editor.addTask({title:'Interdit'}),{code:'PROJECT_ARCHIVED'})
  assert.equal(editor.project.archived,true)
  const reader=client('reader')
  await reader.sync()
  assert.deepEqual(reader.project,a.project)
  assert.equal(reader.project.revision,5)
  await assert.rejects(editor.archiveProject(5,false),{status:403})
  for(const operation of [()=>a.commentTask(id,'Interdit'),()=>a.updateTask(id,2,{status:'done'}),
    ()=>a.saveDescription(id,null,'Interdit'),()=>a.saveCalendar(0,[])])
    await assert.rejects(operation(),{code:'PROJECT_ARCHIVED'})
  await a.archiveProject(5,false)
  await editor.sync()
  await editor.updateTask(id,2,{status:'done'})
  await reader.sync()
  assert.equal(reader.project.archived,false)
  assert.equal(reader.project.tasks[0].status,'done')
  assert.deepEqual(reader.taskComments(id),[{author:'editor',text:'Avant archive'}])
})

test('Aucune reprise automatique de l’archivage après modification hors révision projet',async t=>{
  const {a,id,client}=await fixture(t)
  const editor=client('editor')
  await editor.sync()
  await editor.saveDescription(id,null,'Dernière saisie')
  await assert.rejects(a.archiveProject(3,true),{code:'PROJECT_CONFLICT'})
  assert.equal(a.description(id).text,'Dernière saisie')
  await editor.saveCalendar(0,[])
  await assert.rejects(a.archiveProject(3,true),{code:'PROJECT_CONFLICT'})
  assert.equal(a.calendar.revision,1)
  assert.equal(a.project.archived,false)
  await a.archiveProject(3,true)
  assert.equal(a.project.archived,true)
})
