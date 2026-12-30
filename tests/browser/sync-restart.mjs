import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,readdir,rm,stat,symlink,chmod} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {chromium} from 'playwright'

const script=fileURLToPath(new URL('sync-lab.mjs',import.meta.url))
const root=await mkdtemp(join(tmpdir(),'sync-restart-'))
const directory=join(root,'state')
const database=join(directory,'sync.sqlite')
const secret='mot de passe de laboratoire'
const name='Journal confidentiel.txt'
const initial='Note initiale confidentielle'
const updated='Deuxième version publiée'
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
const resume=['--resume',directory]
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
function refused(args){
  const result=spawnSync(process.execPath,[script,...args],{timeout:9000})
  assert.ifError(result.error)
  assert.notEqual(result.status,0)
  assert.equal(result.stdout.length,0)
}
async function profile(folder){
  context=await chromium.launchPersistentContext(join(root,folder),{headless:true})
  const page=context.pages()[0] || await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(url)
  return page
}
async function login(page,password=secret){
  await page.fill('#password',password)
  await page.click('#unlock')
  if(password===secret) await page.locator('#editor').waitFor()
  else await page.waitForSelector('#status[data-error=true]')
}
const status=(page,text)=>page.locator('#status').filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
try{
  refused(resume)
  await launch(init)
  refused(resume)
  const config=await (await fetch(url+'/config.json')).json()
  assert.equal(config.baseUrl,'http://127.0.0.1:'+(port+1))
  assert.equal((await stat(directory)).mode&0o777,0o700)
  assert.equal((await stat(database)).mode&0o777,0o600)
  let page=await profile('local')
  await login(page)
  await page.fill('#name',name)
  await page.fill('#editor',initial)
  await page.click('#create')
  await status(page,'Note créée')
  await page.fill('#editor',updated)
  await page.click('#save')
  await status(page,'Version enregistrée')
  const revisions=await page.locator('#history option').evaluateAll(rows=>rows.map(row=>row.value))
  assert.equal(revisions.length,2)
  await stop('SIGKILL')
  await page.fill('#editor',draft)
  await status(page,'Brouillon enregistré')
  await context.close()
  refused(init)
  const alias=join(root,'alias')
  await symlink(directory,alias)
  refused(['--resume',alias])
  await chmod(directory,0o755)
  refused(resume)
  await chmod(directory,0o700)
  await launch(resume)
  assert.deepEqual(await (await fetch(url+'/config.json')).json(),config)
  page=await profile('local')
  await login(page,'mot de passe incorrect')
  assert.equal(await page.locator('#editor').isVisible(),false)
  await login(page)
  await page.locator('#list button').click()
  await value(page,draft)
  assert.deepEqual(await page.locator('#history option').evaluateAll(rows=>rows.map(row=>row.value)),revisions)
  await context.close()
  page=await profile('fresh')
  await login(page)
  await page.locator('#list button').click()
  await value(page,updated)
  await page.selectOption('#history',{index:1})
  await page.click('#preview')
  await value(page,initial)
  await context.close()
  await stop('SIGTERM')
  for(const file of await readdir(directory)){
    const bytes=await readFile(join(directory,file))
    for(const token of [secret,name,initial,updated,draft]) assert.equal(bytes.includes(token),false)
  }
  const db=new DatabaseSync(database)
  try{
    assert.equal(db.prepare("SELECT count(*) AS n FROM objects WHERE path LIKE '%/probes/%'").get().n,0)
    assert.equal(db.prepare('SELECT count(*) AS n FROM objects').get().n,5)
    db.exec("UPDATE objects SET bytes=zeroblob(length(bytes)) WHERE path LIKE '%/head'")
  }finally{db.close()}
  refused(resume)
  assert.deepEqual(errors,[])
  console.log('Redémarrage SIGKILL, deux versions, brouillon, permissions et corruption OK')
}finally{
  await context?.close()
  await stop('SIGKILL')
  await rm(root,{recursive:true,force:true})
}
