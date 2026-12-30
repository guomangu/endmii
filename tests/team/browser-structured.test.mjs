import {DatabaseSync} from "node:sqlite"
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync,spawn} from 'node:child_process'
import {randomBytes,createHash,sign} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'
import {backup,verifyArchive} from './browser-backup.mjs'
import {readHistory} from './browser-history.mjs'
import {saveRescue} from './browser-rescue.mjs'

async function fixture(t,populate){
  const root=mkdtempSync(join('/tmp','structured-team-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state'),archive=join(root,'archive')
  const file=join(root,'secours.guuu'),password=randomBytes(18).toString('base64')
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const state=browserState({directory,create:true,port:18765,selective:true})
  const store=openStore(state.path,state)
  const kit=read('alice-1.json')
  const ring=async entries=>new Map([[1,await crypto.subtle.importKey('raw',
    Buffer.from(entries[0][1],'base64'),'AES-GCM',false,['encrypt','decrypt'])]])
  const client=teamClient({...kit,keys:await ring(kit.keys),commentKeys:await ring(kit.commentKeys),
    request:(route,token,body)=>store[route](token,body)})
  let expected
  try{
    for(const {selective,...seed} of read('relay.json')) store.seed(seed)
    state.ready()
    expected=await populate(client)
    await client.sync()
  }finally{client.close();store.close()}
  backup('save',kits,directory,archive)
  await saveRescue(kits,archive,file,password)
  return {root,kits,directory,archive,file,password,kit,expected,signer:read('admin-1.json')}
}

const cases={
  async rich(c,imported=false){
    const source={name:'Source.guuu.json',format:'rich',revision:'f'.repeat(64)}
    const rich={v:1,title:'Titre',comments:[],blocks:[{id:'p',type:'paragraph',text:''}]}
    if(imported)await c.initializeRich(rich,{...source,rich})
    else await c.initializeRich()
    await c.sync()
    await c.editRich({id:c.rich.blocks[0].id,index:0,length:0,value:'Texte structuré'})
    await c.editRich({add:'table'})
    await c.sync()
    return imported?{rich:c.rich,source}:{rich:c.rich}
  },
  async pdf(c){
    const hash='a'.repeat(64),pages=[[0,0,200,100]]
    await c.initializePdf({hash,pages})
    await c.addPdfNote({hash,page:1,x:12,y:31,text:'Annotation privée'})
    await c.addPdfNote({hash,page:1,type:'ink',points:[[12,20],[29,50]]})
    return {pdf:c.pdf}
  },
  async project(c){
    await c.initializeProject('Projet de test')
    await c.addTask({title:'Première tâche'})
    const id=c.project.tasks[0].id
    await c.addTask({title:'Deuxième tâche',parent:id})
    await c.saveDescription(id,null,'Description de la tâche')
    await c.commentTask(id,'Commentaire signé')
    const link={space:'1'.repeat(64),id:'2'.repeat(64),revision:'3'.repeat(64)}
    await c.setTaskLink(id,c.project.tasks[0].revision,link)
    await c.saveBoard(c.project.revision,{columns:['doing','todo','done'],
      milestones:[{id:'b'.repeat(32),title:'Jalon privé',due:'2030-01-01',tasks:[id]}]})
    await c.saveCalendar(0,[{uid:'jour',title:'Journée',allDay:true,start:'2026-05-02',end:'2026-05-03'}])
    const project=structuredClone(c.project)
    const details=project.tasks.map(task=>{
      delete task.comments
      return {id:task.id,description:c.description(task.id).text,
        comments:c.taskComments(task.id).map(({author,text})=>({author,text})),link:c.taskLink(task.id)}
    })
    return {project,details,board:c.board,calendar:c.calendar}
  }
}

function corruptSuffix(archive,kit){
  const file=join(archive,'archive.sqlite'),manifest=join(archive,'manifest.json')
  const db=new DatabaseSync(file)
  try{
    const result=db.prepare("UPDATE messages SET signature='invalid' WHERE channel='text' AND seq>1 AND seq=(SELECT MAX(seq) FROM messages WHERE channel='text')").run()
    assert.equal(result.changes,1)
  }finally{db.close()}
  const {signature,...fields}=JSON.parse(readFileSync(manifest))
  fields.digest=createHash('sha256').update(readFileSync(file)).digest('hex')
  fields.signature=sign(null,Buffer.from(JSON.stringify(['GUUU-team-backup-v1',fields])),kit.privateKey).toString('base64')
  writeFileSync(manifest,JSON.stringify(fields))
}

const rebuild=fileURLToPath(new URL('./browser-rebuild.mjs',import.meta.url))
function launch(source,archive,revision,dest,relay,password){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[rebuild,source,archive,revision,dest,relay,'18766'],
      {timeout:30000,env:{...process.env,TMPDIR:'/tmp'}})
    const logs=[]
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>logs.push(chunk))
    child.once('error',reject)
    child.stdin.on('error',error=>{if(error.code!=='EPIPE')reject(error)})
    child.stdin.end(password+'\n')
    child.once('close',code=>{
      if(Buffer.concat(logs).includes(password))reject(Error('Secret exposé'))
      else resolve(code)
    })
  })
}

async function verifyRebuilt(root,dest,relay,old,original){
  const admin=JSON.parse(readFileSync(join(dest,'admin-1.json')))
  assert.equal(admin.role,'admin')
  assert(admin.doc!==old.doc && admin.space!==old.space && admin.keys[0][1]!==old.keys[0][1])
  const state=browserState({directory:relay,create:false})
  const store=openStore(state.path,state)
  try{
    state.ready()
    assert.equal(state.port,18766)
    const {org,space,doc,device,epoch}=admin
    const request={org,space,doc,device,epoch,generation:1,channel:'text',after:0}
    assert.throws(()=>store.pull(old.token,{...request,device:old.device}),{status:403})
    const {messages}=store.pull(admin.token,request)
    assert.equal(messages.length,original.revision)
    assert(messages.every(m=>m.device===device))
  }finally{store.close()}
  const next=join(root,'backup-'+original.revision)
  backup('save',dest,relay,next)
  const recovered=await readHistory(dest,next)
  assert.equal(recovered.kind,original.kind)
  assert.equal(recovered.recovery.digest,original.digest)
  assert.equal(recovered.recovery.revision,original.revision)
  assert.deepEqual(recovered.recovery.authors,Array(original.revision).fill(old.device))
  for(const key of [original.kind,'source','board','calendar','details'])
    if(key in original)assert.deepEqual(recovered[key],original[key])
}

const scenarios=[...Object.entries(cases),['rich',c=>cases.rich(c,true),' · copie personnelle']]
for(const [kind,populate,label=''] of scenarios)test('Secours structuré et refus de conversion : '+kind+label,async t=>{
  const {root,kits,directory,archive,file,password,kit,expected,signer}=await fixture(t,populate)
  const latest=await readHistory(kits,archive)
  assert.equal(latest.kind,kind)
  assert.equal(latest.revision,latest.total)
  assert(latest.total>1)
  for(const [key,value] of Object.entries(expected))assert.deepEqual(latest[key],value)
  await assert.rejects(readHistory(kits,archive,0))
  const first=await readHistory(kits,archive,1)
  assert.equal(first.kind,kind)
  assert.deepEqual(first.source,expected.source)
  assert.equal(first.revision,1)
  assert.notDeepEqual(first[kind],latest[kind])
  const cli=(name,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('./browser-'+name+'.mjs',import.meta.url)),kits,archive,...args])
  const txt=join(root,'copie.txt'),dest=join(root,'nouveaux-kits'),relay=join(root,'nouveau-relais')
  const json=join(root,'copie.json')
  assert.equal(cli('history',json).status,0)
  assert.deepEqual(JSON.parse(readFileSync(json)),latest)
  assert.equal(cli('history',txt).status,1)
  assert.equal(cli('rebuild','0',dest,relay,'18766').status,1)
  for(const path of [txt,dest,relay])assert(!existsSync(path))

  // A trusted outer signature must not hide an invalid author signature after the requested revision.
  const altered=join(root,'altered')
  backup('save',kits,directory,altered)
  corruptSuffix(altered,signer)
  verifyArchive(kits,altered)
  const denied=join(root,'refused.json')
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('./browser-history.mjs',import.meta.url)),kits,altered,denied,'1'])
  assert.equal(result.status,1)
  assert(!existsSync(denied))
  await assert.rejects(readHistory(kits,altered,1))
  for(const dir of [kits,directory]){
    rmSync(dir,{recursive:true})
    assert(!existsSync(dir))
  }
  await assert.rejects(readHistory(file,archive,1,randomBytes(18).toString('base64')))
  assert.deepEqual(await readHistory(file,archive,1,password),first)
  assert.deepEqual(await readHistory(file,archive,undefined,password),latest)
  const forged=join(root,'faux.guuu')
  const damaged=readFileSync(file)
  damaged[damaged.length-1]^=1
  writeFileSync(forged,damaged,{mode:0o600})
  for(const [source,secret] of [[forged,password],[file,randomBytes(18).toString('base64')]]){
    assert.equal(await launch(source,archive,'latest',dest,relay,secret),1)
    assert(!existsSync(dest) && !existsSync(relay))
  }
  const run=()=>launch(file,archive,'latest',dest,relay,password)
  assert.deepEqual((await Promise.all([run(),run()])).sort(),[0,1])
  await verifyRebuilt(root,dest,relay,kit,latest)
  const earlier=join(root,'early-kits'),state=join(root,'early-relay')
  assert.equal(await launch(file,archive,'1',earlier,state,password),0)
  await verifyRebuilt(root,earlier,state,kit,first)
})
