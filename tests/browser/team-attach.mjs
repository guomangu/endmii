import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const script=fileURLToPath(new URL('sync-lab.mjs',import.meta.url))
const root=await mkdtemp(join(tmpdir(),'team-attach-'))
const directory=join(root,'state')
const relay=join(root,'relay'),kits=join(root,'kits')
const standalone=fileURLToPath(new URL('../team/browser-server.mjs',import.meta.url))
const kit=id=>join(kits,id+'.json')
const tool=(name,...args)=>execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-'+name+'.mjs',import.meta.url)),...args],{stdio:'pipe',timeout:30000})
const secret='mot de passe de laboratoire'
const name='Journal confidentiel.txt'
const initial='Note initiale confidentielle'
const shared='Contribution équipe 184'
const draft='Brouillon local à conserver'
const errors=[]
let server,context

async function pair(){
  for(let i=0;i<20;i++){
    const a=createServer(),b=createServer()
    try{
      a.listen(0,'127.0.0.1')
      await once(a,'listening')
      const port=a.address().port
      if(port>=65535) continue
      b.listen(port+1,'127.0.0.1')
      await once(b,'listening')
      return port
    }catch(e){ if(e.code!=='EADDRINUSE') throw e }
    finally{a.close(); b.close()}
  }
  throw Error('Deux ports libres nécessaires')
}
const port=await pair()
const url='http://127.0.0.1:'+port
const init=['--init',directory,String(port)]
let oldPort
do{oldPort=await pair()}while(oldPort===port || oldPort===port+1)
const oldUrl='http://127.0.0.1:'+oldPort
const resume=['--resume',directory,'--team',relay]
async function launch(args,entry=script,origin=url){
  server=spawn(process.execPath,[entry,...args],{stdio:['ignore','pipe','pipe']})
  let info=''
  server.stderr.on('data',chunk=>info+=chunk)
  const line=await Promise.race([
    once(server.stdout,'data').then(([chunk])=>chunk.toString().trim()),
    once(server,'exit').then(()=>{ throw Error('Arrêt au lancement '+info) })
  ])
  assert.equal(line,origin)
}
async function stop(signal){
  if(server?.exitCode===null && !server.signalCode){
    const done=once(server,'exit')
    server.kill(signal)
    await done
  }
  server=null
}
async function profile(folder,origin=url){
  context=await chromium.launchPersistentContext(join(root,folder),{headless:true})
  const page=context.pages()[0] || await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('dialog',dialog=>dialog.accept())
  await page.goto(origin)
  return page
}
const status=(page,text)=>page.locator('#status').filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
async function personal(folder,mode){
  const page=await profile(folder)
  const blocked=mode==='blocked'
  if(mode!=='solo')await page.locator(blocked?'#team-unavailable':'#go-team').waitFor()
  assert.equal(page.url(),url+'/')
  assert.equal(await page.isVisible('#go-team'),mode==='linked')
  assert.equal(await page.isVisible('#team-unavailable'),blocked)
  assert.equal(await page.isVisible('#workspace'),false)
  await page.fill('#password',secret)
  await page.click('#unlock')
  await page.waitForFunction(()=>!document.querySelector('#workspace').hidden && !document.querySelector('#workspace').inert)
  return page
}
async function select(page,text){
  await page.locator('#list button').filter({hasText:name}).click()
  await value(page,text)
}
async function team(page,id){
  await page.click('#go-team')
  await page.locator('#go-personal').waitFor()
  assert.equal(page.url(),url+'/team/')
  await page.setInputFiles('#kit',kit(id))
  await page.locator('#editor').waitFor()
}
async function shutdown(){
  await context.close()
  context=null
  await stop('SIGTERM')
}
const published='Version publiée 2'
const pending=shared+' · Ajout conservé sur le port initial'
const revisions=page=>page.locator('#history option').evaluateAll(rows=>rows.map(row=>row.value))
async function autonomous(create){
  const args=create?['--init',relay,String(oldPort),kit('relay')]:['--resume',relay]
  await launch(args,standalone,oldUrl)
  const page=await profile('local',oldUrl)
  assert.equal(page.url(),oldUrl+'/')
  await page.setInputFiles('#kit',kit('admin-1'))
  await page.locator('#editor').waitFor()
  return page
}
try{
  await launch(init)
  let page=await personal('local','solo')
  await page.fill('#name',name)
  await page.fill('#editor',initial)
  await page.click('#create')
  await status(page,'Note créée')
  await page.fill('#editor',published)
  await page.click('#save')
  await status(page,'Version enregistrée')
  const versions=await revisions(page)
  assert.equal(versions.length,2)
  await page.fill('#editor',draft)
  await status(page,'Brouillon enregistré sur cet appareil')
  await shutdown()

  tool('kits','--selective',kits)
  const {org,space,doc,authors}=JSON.parse(await readFile(kit('admin-1'),'utf8'))
  assert.match(doc,/^[a-f0-9]{64}$/)
  page=await autonomous(true)
  const posted=page.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
  await page.fill('#editor',shared)
  await posted
  await status(page,'Synchronisé')
  await page.click('#toggle')
  await page.fill('#editor',pending)
  await page.locator('#pending[data-durable=true]').waitFor()
  await shutdown()

  await launch(resume)
  page=await personal('local','blocked')
  await select(page,draft)
  assert.deepEqual(await revisions(page),versions)
  assert.equal((await page.request.get(url+'/team/')).status(),404)
  await shutdown()

  const publicKey=new Map(authors).get('admin')
  assert(publicKey)
  const fingerprint=createHash('sha256').update(JSON.stringify(['team-identity-v1',org,space,doc,publicKey])).digest('hex')
  assert.equal(tool('identity',kit('admin-1')).toString('utf8').trim(),doc+':'+fingerprint)
  const attach=(proof=fingerprint)=>execFileSync(process.execPath,[script,'--attach',directory,relay,doc+':'+proof],{stdio:'pipe',timeout:30000})
  assert.throws(()=>attach('0'.repeat(64)))
  assert.deepEqual(attach(),attach())
  await launch(resume)
  page=await personal('local','linked')
  await select(page,draft)
  assert.deepEqual(await revisions(page),versions)
  await team(page,'admin-1')
  await value(page,shared)
  await status(page,'Synchronisé')
  assert.equal(await page.textContent('#pending'),'0')
  await shutdown()

  // The pending edit never changed origin. Only the autonomous server can replay it.
  page=await autonomous(false)
  await value(page,pending)
  await page.waitForFunction(()=>document.querySelector('#pending').textContent==='0')
  await shutdown()
  await launch(resume)
  page=await personal('fresh','linked')
  await select(page,published)
  assert.deepEqual(await revisions(page),versions)
  await page.selectOption('#history',{index:1})
  await page.click('#preview')
  await value(page,initial)
  await team(page,'admin-1')
  await value(page,pending)
  await shutdown()
  assert.deepEqual(errors,[])
  console.log('Rattachement explicite, versions, brouillon et file sur le port autonome OK')
}finally{
  await context?.close()
  await stop('SIGTERM')
  await rm(root,{recursive:true,force:true})
}
