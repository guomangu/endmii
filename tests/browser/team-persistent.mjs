import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const script=fileURLToPath(new URL('sync-lab.mjs',import.meta.url))
const root=await mkdtemp(join(tmpdir(),'team-persistent-'))
const directory=join(root,'state')
const relay=join(root,'relay'),kits=join(root,'kits'),archive=join(root,'archive')
const config=join(root,'members.json')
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
const init=['--init',directory,String(port),'--team',relay,kit('relay')]
const resume=['--resume',directory,'--team',relay]
async function launch(args){
  server=spawn(process.execPath,[script,...args],{stdio:['ignore','pipe','pipe']})
  let info=''
  server.stderr.on('data',chunk=>info+=chunk)
  const line=await Promise.race([
    once(server.stdout,'data').then(([chunk])=>chunk.toString().trim()),
    once(server,'exit').then(()=>{ throw Error('Arrêt au lancement '+info) })
  ])
  assert.equal(line,url)
}
async function stop(signal){
  if(server?.exitCode===null && !server.signalCode){
    const done=once(server,'exit')
    server.kill(signal)
    await done
  }
  server=null
}
async function profile(folder){
  context=await chromium.launchPersistentContext(join(root,folder),{headless:true})
  const page=context.pages()[0] || await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('dialog',dialog=>dialog.accept())
  await page.goto(url)
  return page
}
const status=(page,text)=>page.locator('#status').filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
async function personal(folder,blocked=false){
  const page=await profile(folder)
  await page.locator(blocked?'#team-unavailable':'#go-team').waitFor()
  assert.equal(await page.isVisible('#go-team'),!blocked)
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
try{
  await writeFile(config,JSON.stringify([{subject:'Test-1',role:'editor'},{subject:'Test-2',role:'reader'}]),{mode:0o600})
  tool('kits','--selective',kits,'--members',config)
  await launch(init)
  let page=await personal('local')
  await page.fill('#name',name)
  await page.fill('#editor',initial)
  await page.click('#create')
  await status(page,'Note créée')
  await page.fill('#editor',draft)
  await status(page,'Brouillon enregistré sur cet appareil')
  await team(page,'admin-1')
  const posted=page.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
  await page.fill('#editor',shared)
  await posted
  await status(page,'Synchronisé')
  await stop('SIGKILL')
  await context.close()
  context=null

  await launch(resume)
  page=await personal('local')
  await select(page,draft)
  await team(page,'admin-1')
  await value(page,shared)
  await page.selectOption('#roster-target','bob')
  await page.click('#roster-revoke')
  await page.locator('#rotation-help').waitFor()
  await shutdown()

  await launch(resume)
  page=await personal('virgin',true)
  await select(page,initial)
  assert.equal((await page.request.get(url+'/team/')).status(),404)
  await shutdown()

  tool('rotate',kits,relay,'1')
  await launch(resume)
  page=await personal('local')
  await select(page,draft)
  await team(page,'epoch-2/admin-2')
  await value(page,shared)
  assert.equal(await page.locator('#roster-target option[value="bob"]').count(),0)
  assert.equal(await page.isEditable('#editor'),true)
  await shutdown()

  tool('backup','save',kits,relay,archive)
  const exported=join(root,'history.txt')
  tool('history',kits,archive,exported)
  assert.equal(await readFile(exported,'utf8'),shared)
  for(const file of ['archive.sqlite','manifest.json']){
    const bytes=await readFile(join(archive,file))
    for(const privateValue of [initial,draft,secret,name,shared])assert(!bytes.includes(privateValue))
  }
  assert.deepEqual(errors,[])
  console.log('Deux espaces persistants, arrêt brutal, brouillon, retrait, mode personnel isolé, rotation et archive OK')
}finally{
  await context?.close()
  await stop('SIGTERM')
  await rm(root,{recursive:true,force:true})
}
