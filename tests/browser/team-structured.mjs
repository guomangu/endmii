import {interruptedRebuild} from './interrupted-rebuild.mjs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {testPort} from './test-port.mjs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-structured-'))
const kits=join(root,'kits'),source=join(root,'source'),archive=join(root,'archive')
const credentials=join(root,'rescue.guuu'),output=join(root,'project.json')
const kit=(id,dir=kits)=>join(dir,id+'.json')
const title='Projet_Prive_9284',task='Tache_Privee_9284',milestone='Livraison_9284',event='Reunion_9284'
const description='Description_Privee_9284',note='Commentaire_9284',reply='Reponse_9284'
const password=randomBytes(32).toString('hex')
const errors=[],traffic=[],responses=[],secrets=[title,task,milestone,event,description,note,reply,password,'PRIVATE KEY']
const browser=await chromium.launch()
let server
function run(tool,...args){
  const lines=tool==='rescue'?2:['history','rebuild'].includes(tool)?1:0
  return execute(tool,args,lines?(password+'\n').repeat(lines):undefined)
}
function execute(tool,args,input){
  const file=fileURLToPath(new URL('../team/browser-'+tool+'.mjs',import.meta.url))
  const result=spawnSync(process.execPath,[file,...args],{stdio:'pipe',timeout:30000,input})
  if(result.error || result.signal || !result.stdout || !result.stderr)throw Error('Exécution interrompue')
  for(const bytes of [result.stdout,result.stderr]){
    if(input && bytes.includes(input.trim().split('\n')[0]))throw Error('Secret exposé')
    traffic.push(bytes)
  }
  if(result.status!==0)throw Error('Commande refusée : '+tool)
  return result.stdout
}
async function fingerprint(dir){
  const digest=createHash('sha256')
  for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(dir,entry.name)
    digest.update(entry.name)
    if(entry.isDirectory()) digest.update(await fingerprint(path))
    else{
      assert(entry.isFile())
      const bytes=await readFile(path)
      traffic.push(bytes)
      digest.update(bytes)
    }
  }
  return digest.digest('hex')
}
async function open(id,dir=kits){
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',dialog=>dialog.accept())
  page.on('request',req=>{
    const url=new URL(req.url())
    if(url.origin!==server.url || url.search || url.hash) errors.push('Destination inattendue')
    if(req.method()==='POST')traffic.push(req.postDataBuffer())
  })
  page.on('response',res=>{
    if(res.request().method()==='POST')
      responses.push(res.body().then(bytes=>traffic.push(bytes)).catch(()=>{}))
  })
  await page.goto(server.url)
  const data=JSON.parse(await readFile(kit(id,dir)))
  for(const [,key] of [...data.keys,...data.commentKeys,...data.presenceKeys])secrets.push(key,Buffer.from(key,'base64'))
  await page.setInputFiles('#kit',kit(id,dir))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
  return page
}
async function stop(){
  await Promise.all(browser.contexts().map(context=>context.close()))
  await server.close()
  server=null
}
const card=page=>page.locator('#project-board button[data-id]').filter({hasText:task})
async function comment(page,text){
  await page.fill('#project-comment',text)
  await page.click('#project-comment-send')
  await page.locator('#project-comments li',{hasText:text}).waitFor()
}
async function saveTask(page){
  await page.click('#project-save')
  await page.locator('#project-form').waitFor({state:'hidden'})
}
try{
  run('kits','--selective',kits)
  server=await startBrowserServer(kit('relay'),{directory:source,create:true,port:await testPort()})
  const admin=await open('admin-1')
  await admin.click('#project-create summary')
  await admin.fill('#project-name',title)
  await admin.click('#project-init')
  await admin.click('#project-new')
  await admin.fill('#project-title',task)
  await admin.fill('#project-assignee','alice')
  await saveTask(admin)
  const id=await card(admin).getAttribute('data-id')
  assert(id)
  await admin.click('#milestone-new')
  await admin.fill('#milestone-title',milestone)
  await admin.fill('#milestone-due','2031-08-19')
  await admin.selectOption('#milestone-tasks',[id])
  await admin.click('#milestone-save')
  await admin.locator('#project-milestones .milestone',{hasText:milestone}).waitFor()
  await admin.click('#agenda-new')
  await admin.fill('#agenda-title',event)
  await admin.fill('#agenda-participants','alice')
  await admin.fill('#agenda-start','2031-08-19T09:00')
  await admin.fill('#agenda-end','2031-08-19T10:00')
  await admin.click('#agenda-save')
  await admin.locator('.agenda-event',{hasText:event}).waitFor()
  await card(admin).click()
  await admin.fill('#project-description',description)
  await admin.click('#project-description-save')
  await admin.locator('#project-description-status',{hasText:'Description enregistrée'}).waitFor()
  await comment(admin,note)
  await admin.click('#roster-refresh')
  await admin.locator('#roster-status',{hasText:'appareils actifs'}).waitFor()
  await admin.selectOption('#roster-target','bob')
  await admin.click('#roster-revoke')
  await admin.locator('#rotation-help').waitFor()
  await stop()
  run('rotate',kits,source,'1')
  await assert.rejects(readFile(kit('epoch-2/bob-2')),{code:'ENOENT'})
  server=await startBrowserServer(undefined,{directory:source,create:false})
  const alice=await open('epoch-2/alice-2')
  await card(alice).click()
  assert.equal(await alice.inputValue('#project-description'),description)
  await comment(alice,reply)
  await alice.selectOption('#project-status','done')
  await saveTask(alice)
  await stop()
  run('backup','save',kits,source,archive)
  const baseline=await fingerprint(archive)
  await fingerprint(source)
  run('rescue',kits,archive,credentials)
  traffic.push(await readFile(credentials))
  for(const dir of [source,kits]){
    await rm(dir,{recursive:true})
    await assert.rejects(readdir(dir),{code:'ENOENT'})
  }
  const args=[credentials,archive,output]
  assert.throws(()=>execute('history',args,randomBytes(32).toString('hex')+'\n'),/Commande refusée/)
  await assert.rejects(readFile(output),{code:'ENOENT'})
  run('history',...args)
  const bytes=await readFile(output)
  assert.throws(()=>run('history',...args),/Commande refusée/)
  assert(bytes.equals(await readFile(output)))
  assert.equal(await fingerprint(archive),baseline)
  await Promise.all(responses)
  assert.equal(errors.length,0)
  for(const secret of secrets)assert(!traffic.some(frame=>frame?.includes(secret)),'Fuite de donnée privée')
  for(const secret of secrets.slice(7))assert(!bytes.includes(secret),'Secret dans la copie privée')
  const result=JSON.parse(bytes)
  assert.equal(result.kind,'project')
  assert(result.total>=7 && result.revision===result.total)
  assert.equal(result.digest,createHash('sha256').update(await readFile(join(archive,'archive.sqlite'))).digest('hex'))
  assert.equal(result.project.title,title)
  assert.deepEqual(result.project.tasks.map(t=>[t.id,t.title,t.status,t.assignee]),[[id,task,'done','alice']])
  assert.deepEqual(result.board.milestones.map(m=>[m.title,m.due,m.tasks]),[[milestone,'2031-08-19',[id]]])
  assert.deepEqual(result.calendar.events.map(e=>[e.title,e.participants]),[[event,['alice']]])
  assert.deepEqual(result.details,[{id,description,comments:[{author:'admin',text:note},{author:'alice',text:reply}],link:null}])
  const fresh=join(root,'fresh'),destination=join(root,'rebuilt')
  await interruptedRebuild('directory',[credentials,archive,'latest',fresh,destination,String(await testPort())],{password,traffic,run})
  const added='Suite privée 9496'
  secrets.push(added)
  server=await startBrowserServer(undefined,{directory:destination,create:false})
  const editor=await open('admin-1',fresh)
  await editor.locator('#recovery-info').waitFor()
  assert.equal(await editor.textContent('#recovery-digest'),result.digest)
  assert.equal(await editor.textContent('#recovery-count'),String(result.total))
  await editor.locator('#project-milestones .milestone',{hasText:milestone}).waitFor()
  await card(editor).click()
  assert.equal(await editor.inputValue('#project-description'),description)
  assert.equal(await editor.inputValue('#project-status'),'done')
  await editor.locator('#project-comments li',{hasText:'Historique · alice · '+reply}).waitFor()
  await comment(editor,added)
  await editor.selectOption('#project-status','doing')
  await saveTask(editor)
  await stop()
  server=await startBrowserServer(undefined,{directory:destination,create:false})
  const checked=await open('admin-1',fresh)
  await card(checked).click()
  assert.equal(await checked.inputValue('#project-status'),'doing')
  assert.deepEqual(await checked.locator('#project-comments li').allTextContents(),
    ['Historique · admin · '+note,'Historique · alice · '+reply,'admin · '+added])
  await stop()
  await fingerprint(destination)
  // A second disaster must preserve both imported authors and new contributions.
  const nextArchive=join(root,'next-archive'),nextRescue=join(root,'second.guuu')
  const secondKits=join(root,'second-kits'),secondState=join(root,'second-state')
  run('backup','save',fresh,destination,nextArchive)
  run('rescue',fresh,nextArchive,nextRescue)
  for(const dir of [destination,fresh]){
    await rm(dir,{recursive:true})
    await assert.rejects(readdir(dir),{code:'ENOENT'})
  }
  run('rebuild',nextRescue,nextArchive,'latest',secondKits,secondState,String(await testPort()))
  server=await startBrowserServer(undefined,{directory:secondState,create:false})
  const restored=await open('admin-1',secondKits)
  assert.equal(await restored.textContent('#recovery-digest'),
    createHash('sha256').update(await readFile(join(nextArchive,'archive.sqlite'))).digest('hex'))
  await card(restored).click()
  assert.equal(await restored.inputValue('#project-status'),'doing')
  assert.deepEqual(await restored.locator('#project-comments li').allTextContents(),
    ['Historique · admin · '+note,'Historique · alice · '+reply,'Historique · admin · '+added])
  await restored.selectOption('#project-status','done')
  await saveTask(restored)
  await stop()
  await fingerprint(secondState)
  assert.equal(await fingerprint(archive),baseline)
  await Promise.all(responses)
  for(const secret of secrets)assert(!traffic.some(frame=>frame?.includes(secret)),'Fuite après reconstruction')
  assert.equal(errors.length,0)
  console.log('OK · projet, rotation, secours, reconstruction et nouvelle édition après redémarrage')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
