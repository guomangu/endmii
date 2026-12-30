import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,readdir,rm,stat,symlink} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const root=await mkdtemp(join(tmpdir(),'team-restart-'))
const kits=join(root,'kits'),state=join(root,'relay')
const script=name=>fileURLToPath(new URL('../team/'+name+'.mjs',import.meta.url))
const kit=id=>join(kits,id+'.json')
const serverPath=script('browser-server')
const portServer=createServer()
portServer.listen(0,'127.0.0.1')
await once(portServer,'listening')
const port=String(portServer.address().port)
await new Promise(resolve=>portServer.close(resolve))
const url='http://127.0.0.1:'+port
const init=['--init',state,port,kit('relay')],resume=['--resume',state]
let server
const contexts=new Set(),errors=[],appends=[]
const initial='CANARY_NOTES_511'
const privateText='CANARY_PRIVATE_275'
const merged='Début récent '+initial+' suite'
const durable='#pending[data-durable=true]'
const status=(p,t)=>p.locator('#status').filter({hasText:t}).waitFor()
const value=(p,t)=>p.waitForFunction(v=>document.querySelector('#editor').value===v,t)
async function launch(args){
  server=spawn(process.execPath,[serverPath,...args],{stdio:['ignore','pipe','pipe']})
  const line=await Promise.race([
    once(server.stdout,'data').then(([chunk])=>chunk.toString().trim()),
    once(server,'exit').then(()=>{throw Error('Serveur arrêté au démarrage')})
  ])
  assert.equal(line,url)
}
async function stop(){
  if(server?.exitCode===null&&!server.signalCode){
    const done=once(server,'exit')
    server.kill('SIGKILL')
    await done
  }
}
async function profile(id){
  const ctx=await chromium.launchPersistentContext(join(root,id),{headless:true})
  contexts.add(ctx)
  ctx.once('close',()=>contexts.delete(ctx))
  ctx.setDefaultTimeout(14000)
  ctx.on('page',page=>page.on('dialog',dialog=>dialog.accept()))
  await ctx.addInitScript(()=>{
    const request=window.fetch.bind(window)
    window.fetch=async(...args)=>{
      const res=await request(...args)
      if(window.delayAck && res.url.endsWith('/append') && res.ok){
        window.ackHeld=true
        await new Promise(()=>{})
      }
      return res
    }
    // Pause only after a genuine remote signature verification. A local
    // keystroke at this point must not be overwritten by the incoming update.
    const verify=crypto.subtle.verify.bind(crypto.subtle)
    crypto.subtle.verify=async(...args)=>{
      const ok=await verify(...args)
      if(window.delayVerify && --window.delayVerify===0){
        window.delayVerify=false
        await new Promise(resolve=>window.releaseVerify=resolve)
      }
      return ok
    }
  })
  const page=ctx.pages()[0]
  page.on('dialog',dialog=>dialog.accept())
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>{
    if(req.url().endsWith('/append')) appends.push(JSON.parse(req.postData()))
  })
  await page.goto(url)
  return page
}
async function crash(page){
  const ctx=page.context()
  const session=await ctx.browser().newBrowserCDPSession()
  const closed=ctx.waitForEvent('close')
  await session.send('Browser.crash').catch(()=>{})
  await closed
}
async function load(page,id,success=true){
  await page.setInputFiles('#kit',kit(id))
  if(success) await page.locator('#editor').waitFor()
}
async function inspect(page){
  const dump=await page.evaluate(async()=>{
    const read=req=>new Promise((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    const db=await read(indexedDB.open('guuu-team-outbox-v1'))
    try{
      const store=db.transaction('queues').objectStore('queues')
      const values=await read(store.getAll())
      return JSON.stringify(values,(_,v)=>v instanceof ArrayBuffer||ArrayBuffer.isView(v)?new TextDecoder().decode(v):v)
    }finally{ db.close() }
  })
  assert.ok(dump.length>100)
  for(const token of [initial,privateText,'PRIVATE KEY']) assert.equal(dump.includes(token),false)
  return dump
}
async function download(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')])
  return readFile(await file.path(),'utf8')
}
try{
  execFileSync(process.execPath,[script('browser-kits'),kits])
  await launch(init)
  assert.equal((await stat(state)).mode&0o777,0o700)
  assert.equal((await stat(join(state,'team.sqlite'))).mode&0o777,0o600)
  let admin=await profile('admin'),alice=await profile('alice')
  await load(admin,'admin-1')
  await load(alice,'alice-1')
  const tab=await admin.context().newPage()
  await tab.goto(url)
  await load(tab,'admin-1',false)
  await status(tab,/autre onglet/i)
  await tab.close()
  await admin.evaluate(()=>window.delayAck=true)
  await admin.fill('#editor',initial)
  await admin.waitForFunction(()=>window.ackHeld===true)
  await inspect(admin)
  await stop()
  await crash(admin)
  await alice.context().close()
  assert.throws(()=>execFileSync(process.execPath,[serverPath,...init],{timeout:6000,stdio:'ignore'}),e=>e.status!==null)
  const alias=join(root,'alias')
  await symlink(state,alias)
  assert.throws(()=>execFileSync(process.execPath,[serverPath,'--resume',alias],{timeout:6000,stdio:'ignore'}),e=>e.status!==null)
  await launch(resume)
  admin=await profile('admin')
  await load(admin,'admin-1')
  await value(admin,initial)
  assert.equal(await admin.textContent('#pending'),'0')
  assert.equal(appends.length,2)
  assert.deepEqual(appends[0],appends[1])
  alice=await profile('alice')
  await load(alice,'alice-1')
  await value(alice,initial)
  await alice.click('#toggle')
  await admin.fill('#editor','Début '+initial)
  await status(admin,'Synchronisé')
  await admin.fill('#editor','Début récent '+initial)
  await status(admin,'Synchronisé')
  await alice.evaluate(()=>window.delayVerify=2)
  await alice.click('#toggle')
  await alice.waitForFunction(()=>!!window.releaseVerify)
  assert.equal(await alice.inputValue('#editor'),'Début '+initial)
  await alice.fill('#editor','Début '+initial+' suite')
  await alice.evaluate(()=>window.releaseVerify())
  await Promise.all([value(admin,merged),value(alice,merged)])

  let bob=await profile('bob')
  await load(bob,'bob-1')
  await value(bob,merged)
  await bob.click('#toggle')
  const copy=merged+' '+privateText
  await bob.fill('#editor',copy)
  await bob.waitForSelector(durable)
  const persisted=await inspect(bob)
  await crash(bob)
  await admin.click('#revoke')
  await status(admin,/Bob révoqué/i)
  await stop()
  await admin.context().close()
  await alice.context().close()
  await launch(resume)
  const sent=appends.length
  bob=await profile('bob')
  await load(bob,'bob-1')
  await status(bob,/accès refusé/i)
  assert.equal(await download(bob),copy)
  assert.equal(await inspect(bob),persisted)
  assert.equal(appends.length,sent)
  await bob.context().close()
  alice=await profile('alice')
  await load(alice,'alice-2')
  await value(alice,merged)
  await alice.click('#toggle')
  await alice.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='queues') throw new DOMException('Quota','QuotaExceededError')
      return put.apply(this,args)
    }
  })
  await alice.fill('#editor',merged+' quota')
  await status(alice,/quota/i)
  assert.equal(await alice.locator(durable).count(),0)
  assert.equal(await download(alice),merged+' quota')
  await alice.context().close()
  await stop()
  for(const file of await readdir(state)){
    const bytes=await readFile(join(state,file))
    for(const marker of [initial,privateText,'PRIVATE KEY']) assert.equal(bytes.includes(marker),false)
  }
  for(const args of [['--restored',state],resume]){
    await launch(args)
    const reader=await profile('reader')
    await load(reader,'reader-2',false)
    await status(reader,/époque expirée|quarantaine/i)
    assert.equal(await reader.locator('#editor').isVisible(),false)
    await reader.context().close()
    await stop()
  }
  assert.deepEqual(errors,[])
  console.log('Relais et profils redémarrés, accusé perdu, saisie concurrente, retrait, quota et quarantaine OK')
}finally{
  await Promise.all([...contexts].map(ctx=>ctx.close()))
  await stop()
  await rm(root,{recursive:true,force:true})
}
