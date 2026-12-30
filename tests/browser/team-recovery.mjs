import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-recovery-'))
const kits=join(root,'kits'),source=join(root,'source'),destination=join(root,'destination')
const old=join(root,'old'),latest=join(root,'latest')
const kit=id=>join(kits,id+'.json')
const marker='Note privée 9846',change='Édition privée Alice 930'
const first='Commentaire secret 351',second='Commentaire confidentiel 476'
const updated=marker+' · '+change
const browser=await chromium.launch()
const errors=[],traffic=[],responses=[],secrets=[marker,change,first,second,'PRIVATE KEY']
const metrics={}
let server
function run(tool,...args){
  const file=fileURLToPath(new URL('../team/browser-'+tool+'.mjs',import.meta.url))
  const output=execFileSync(process.execPath,[file,...args],{stdio:'pipe',timeout:30000})
  traffic.push(output)
}
function backup(action,...args){
  const start=performance.now()
  run('backup',action,kits,...args)
  metrics[action+'Ms']=Math.round(performance.now()-start)
}
function interrupt(mode,checkpoint,state,archive){
  const script=`
    import {backup} from './tests/team/browser-backup.mjs'
    const [mode,checkpoint,kits,state,archive]=process.argv.slice(1)
    await backup(mode,kits,state,archive,step=>{
      if(step===checkpoint) process.kill(process.pid,'SIGKILL')
    })
  `
  const args=['--input-type=module','-e',script,mode,checkpoint,kits,state]
  if(archive) args.push(archive)
  assert.throws(()=>execFileSync(process.execPath,args,{
    cwd:new URL('../../',import.meta.url),stdio:'pipe',timeout:30000
  }),error=>error.signal==='SIGKILL' && !error.code,'Arrêt attendu après '+checkpoint)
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
async function open(id,denied){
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
  const refusal=denied && page.waitForResponse(res=>res.url().endsWith('/pull') && res.status()===denied)
  await page.setInputFiles('#kit',kit(id))
  if(denied){
    await refusal
    await page.locator('#status[data-error=true]').waitFor()
    assert.equal(await page.isVisible('#editor'),false)
  }else await page.locator('#editor').waitFor()
  return page
}
const value=(page,text)=>page.waitForFunction(v=>document.querySelector('#editor').value===v,text)
const comment=(page,text)=>page.locator('#comment-list article').filter({hasText:text}).waitFor()
async function annotate(page,text){
  await page.waitForFunction(()=>document.querySelector('#pending').textContent==='0')
  await page.locator('#editor').evaluate(e=>{e.focus();e.setSelectionRange(0,4);e.dispatchEvent(new Event('select'))})
  await page.fill('#comment-text',text)
  await page.click('#comment-add')
  await comment(page,text)
}
async function stop(){
  await Promise.all(browser.contexts().map(context=>context.close()))
  await server.close()
  server=null
}
try{
  run('kits','--selective',kits)
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory:source,create:true,port})
  const owner=await open('admin-1')
  await owner.fill('#editor',marker)
  await annotate(owner,first)
  await stop()
  backup('save',source,old)

  server=await startBrowserServer(undefined,{directory:source,create:false})
  const admin=await open('admin-1')
  await admin.selectOption('#roster-target','bob')
  await admin.click('#roster-revoke')
  await admin.locator('#rotation-help').waitFor()
  await stop()
  run('rotate',kits,source,'1')
  const aliceId='epoch-2/alice-2',adminId='epoch-2/admin-2'
  const data=JSON.parse(await readFile(kit(aliceId),'utf8'))
  secrets.push(...[...data.keys,...data.commentKeys,...data.presenceKeys].map(([,key])=>key))
  server=await startBrowserServer(undefined,{directory:source,create:false})
  const alice=await open(aliceId)
  await value(alice,marker)
  await comment(alice,first)
  await alice.fill('#editor',updated)
  await annotate(alice,second)
  await alice.click('#snapshot')
  await alice.locator('#snapshot-status').filter({hasText:'Instantané enregistré'}).waitFor()
  await stop()
  interrupt('transfer','frozen',source,latest)
  backup('resume-transfer',source,latest)
  backup('resume-transfer',source,latest)
  server=await startBrowserServer(undefined,{directory:source,create:false})
  await open(adminId,409)
  await stop()
  const baseline=await fingerprint(source)
  await fingerprint(latest)
  const obsolete=join(root,'obsolete'),copy=join(root,'history.txt')
  const refused=error=>Number.isInteger(error.status) && error.status!==0
  run('history',kits,old,copy)
  assert.equal(await readFile(copy,'utf8'),marker)
  assert.throws(()=>run('history',kits,old,copy),refused)
  assert.equal(await readFile(copy,'utf8'),marker)
  backup('restore',old,obsolete)
  assert.throws(()=>backup('activate',obsolete),refused)
  server=await startBrowserServer(undefined,{directory:obsolete,create:false})
  await open('admin-1',409)
  await stop()
  const alternate=join(root,'alternate')
  backup('restore',latest,alternate)
  backup('restore',latest,destination)

  server=await startBrowserServer(undefined,{directory:destination,create:false})
  await open(adminId,409)
  await stop()
  interrupt('activate','active',destination)
  assert.throws(()=>backup('resume-activate',alternate),refused)
  assert.throws(()=>backup('activate',alternate),refused)
  backup('resume-activate',destination)
  backup('resume-activate',destination)
  server=await startBrowserServer(undefined,{directory:alternate,create:false})
  await open(adminId,409)
  await stop()
  const start=performance.now()
  server=await startBrowserServer(undefined,{directory:destination,create:false})
  const restored=await open(adminId)
  await value(restored,updated)
  await comment(restored,first)
  await comment(restored,second)
  await restored.locator('#snapshot-status').filter({hasText:'Instantané restauré'}).waitFor()
  assert.equal(await restored.locator('#roster-target option[value=bob]').count(),0)
  metrics.reopenMs=Math.round(performance.now()-start)
  await open('bob-1',403)
  const writer=await open(aliceId)
  await writer.fill('#editor',updated+' ✓')
  await value(restored,updated+' ✓')
  await stop()
  assert.equal(await fingerprint(source),baseline)
  await fingerprint(destination)
  await Promise.all(responses)
  for(const frame of traffic) for(const secret of secrets) assert(!frame.includes(secret),'Valeur privée exposée')
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({chromium:browser.version(),...metrics}))
  console.log('Reprise sélective, consultation privée de l’ancien état, quarantaine, commentaires et instantané OK')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
