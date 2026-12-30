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

const milestone=tasks=>({id:'1'.repeat(32),title:'Livraison privée',due:'2028-02-29',tasks})
const board=tasks=>({columns:['doing','done','todo'],milestones:[milestone(tasks)]})

test('Tableau · ancien projet, publication chiffrée, rejeu et copies indépendantes',async t=>{
  const {a,id,other,client,request}=await fixture(t)
  const sent=[]
  const b=client('editor',(route,token,body)=>{
    const result=request(route,token,body)
    if(route==='append'){
      sent.push(body)
      throw Error('Accusé perdu')
    }
    return result
  })
  assert.equal(b.board,null)
  await b.sync()
  assert.deepEqual(b.board,{columns:['todo','doing','done'],milestones:[]})
  const next=board([id,other])
  assert.equal(await b.saveBoard(3,next),4)
  assert.deepEqual(sent[0],sent[1])
  assert.equal(sent.length,2)
  assert.equal(sent[0].v,8)
  assert.doesNotMatch(JSON.stringify(sent),/Livraison privée|2028-02-29/)
  assert.equal(b.project.revision,4)
  assert.deepEqual(b.project.tasks,a.project.tasks)
  b.board.milestones[0].tasks.pop()
  assert.deepEqual(b.board,next)
  await a.sync()
  await a.moveTask(4,other,'todo',id)
  assert.equal(a.project.revision,5)
  assert.deepEqual(a.project.tasks.map(task=>task.order),[1,0])
  await a.moveTask(5,other,'done',null)
  const fresh=client('reader')
  await fresh.sync()
  assert.deepEqual(fresh.board,next)
  assert.deepEqual(fresh.project,a.project)
  assert.equal(fresh.project.tasks[1].status,'done')
})

test('Tableau · concurrence entre déplacement et jalons, aucun écrasement',async t=>{
  const {a,id,client}=await fixture(t)
  const b=client('editor')
  await b.sync()
  const results=await Promise.allSettled([a.saveBoard(3,board([id])),b.moveTask(3,id,'doing',null)])
  const loser=results.findIndex(r=>r.status==='rejected')
  assert.notEqual(loser,-1)
  assert.equal(results[loser].reason.code,'PROJECT_CONFLICT')
  assert.equal(results[loser].reason.status,409)
  assert.equal(results[1-loser].value,4)
  assert.deepEqual(a.project,b.project)
  assert.deepEqual(a.board,b.board)
  assert.equal(a.project.tasks[0].status,loser===0?'doing':'todo')
  assert.equal(a.board.milestones.length,loser===0?0:1)
  await assert.rejects(a.saveBoard(3,board([id])),{code:'PROJECT_CONFLICT'})
  await assert.rejects(b.moveTask(3,id,'done'),{code:'PROJECT_CONFLICT'})
  assert.equal(a.after,4)
})

test('Tableau · références, rôles et verrouillage d’archive',async t=>{
  const {a,id,other,client}=await fixture(t)
  await assert.rejects(a.saveBoard(3,board(['f'.repeat(32)])))
  await assert.rejects(a.saveBoard(3,board([id,id])))
  await assert.rejects(a.moveTask(3,id,'done',other))
  await assert.rejects(a.moveTask(3,'absent','todo'))
  assert.equal(a.after,3)
  for(const role of ['reader','commenter']){
    const c=client(role)
    await c.sync()
    await assert.rejects(c.saveBoard(3,board([id])),{status:403})
    await assert.rejects(c.moveTask(3,id,'done'),{status:403})
  }
  await a.archiveProject(3,true)
  await assert.rejects(a.saveBoard(4,board([id])),{code:'PROJECT_ARCHIVED'})
  await assert.rejects(a.moveTask(4,id,'done'),{code:'PROJECT_ARCHIVED'})
  a.close()
  assert.throws(()=>a.board)
})
