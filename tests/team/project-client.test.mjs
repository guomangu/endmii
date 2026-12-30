import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync} from 'node:crypto'
import {teamClient} from './client.mjs'
import {verifyMessage} from './signatures.mjs'

async function fixture(){
  const users=['admin','editor','reader','commenter'].map(role=>({role,device:role,
    ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
      privateKeyEncoding:{type:'pkcs8',format:'pem'}})}))
  const messages=[],attempts=[]
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const authors=new Map(users.map(u=>[u.device,u.publicKey]))
  function request(route,token,body){
    if(route==='pull') return {messages:messages.slice(body.after)}
    assert.ok(verifyMessage(body,authors.get(body.device)))
    assert.equal(route,body.v===7?'initialize':'append')
    attempts.push(body)
    const prior=messages.find(m=>m.signature===body.signature)
    if(prior) return {seq:prior.seq}
    const frontier=body.v===7?0:parseInt(body.operation.slice(0,8),16)
    if(frontier!==messages.length) throw Object.assign(Error('Conflit'),{status:409})
    messages.push({...body,seq:messages.length+1})
    throw Error('Accusé perdu')
  }
  function client(role){
    return teamClient({org:'atelier',space:'essai',doc:'projet',...users.find(u=>u.role===role),
      keys:[[1,key]],authors,request})
  }
  return {client,messages,attempts}
}

test('Projet signé · perte d’accusé, conflit sur une tâche puis reprise explicite',async()=>{
  const {client,messages,attempts}=await fixture()
  const a=client('admin'),b=client('editor')
  assert.equal(await a.initializeProject('Projet confidentiel'),1)
  assert.equal(await a.addTask({title:'Planifier',due:'2028-02-29',priority:'high'}),2)
  assert.deepEqual(attempts[0],attempts[1])
  assert.deepEqual(attempts[2],attempts[3])
  await b.sync()
  const {id}=a.project.tasks[0]
  const edits=await Promise.allSettled([a.updateTask(id,1,{status:'doing'}),b.updateTask(id,1,{assignee:'Alice'})])
  const loser=edits.findIndex(e=>e.status==='rejected')
  assert.notEqual(loser,-1)
  assert.equal(edits[loser].reason.code,'TASK_CONFLICT')
  assert.equal(edits[1-loser].value,3)
  assert.deepEqual(a.project,b.project)
  assert.equal(a.project.tasks[0].revision,2)
  const next=[a,b][loser]
  await next.updateTask(id,2,{status:'done'})
  const fresh=client('reader')
  await fresh.sync()
  assert.deepEqual(next.project,fresh.project)
  assert.equal(fresh.project.tasks[0].status,'done')
  assert.deepEqual(messages.map(m=>m.v),[7,8,8,8])
  assert.doesNotMatch(JSON.stringify(messages),/Planifier|confidentiel|2028-02-29/)
})

test('Projet · modifications distinctes concurrentes, droits et isolation des modes',async()=>{
  const {client,messages}=await fixture()
  const a=client('admin'),b=client('editor')
  await assert.rejects(a.initializeProject('Projet\rinterdit'))
  await a.initializeProject('Fictif')
  for(const input of [{title:'X\nY'},{title:'X',parent:'absent'},{title:'X',comments:[]},
    {title:'X',assignee:'\r'},{title:'X',due:'2026-02-29'}]) await assert.rejects(a.addTask(input))
  await a.addTask({title:'Un'})
  await a.addTask({title:'Deux'})
  await b.sync()
  const [one,two]=a.project.tasks
  await Promise.all([a.updateTask(one.id,1,{priority:'high'}),b.updateTask(two.id,1,{order:5})])
  await Promise.all([a.sync(),b.sync()])
  assert.deepEqual(a.project,b.project)
  assert.equal(a.project.tasks[0].priority,'high')
  assert.equal(a.project.tasks[1].order,5)
  a.project.tasks.length=0
  assert.equal(a.project.tasks.length,2)
  for(const role of ['reader','commenter']){
    const r=client(role)
    await assert.rejects(r.initializeProject('Fictif'),{status:403})
    await r.sync()
    await assert.rejects(r.addTask({title:'Interdit'}),{status:403})
    await assert.rejects(r.updateTask(one.id,2,{order:9}),{status:403})
    assert.deepEqual(r.project,a.project)
  }
  await assert.rejects(a.insert(0,'TXT'))
  await assert.rejects(a.initializeRich())
  await assert.rejects(a.saveSnapshot())
  await assert.rejects(a.comment(0,1,'Commentaire'))
  assert.equal(a.pdf,null)
  assert.equal(a.text,'')
  assert.equal(messages.length,5)
})
