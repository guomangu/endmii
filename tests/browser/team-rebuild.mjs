import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-rebuild-'))
const kits=join(root,'kits'),source=join(root,'source'),destination=join(root,'destination')
const archive=join(root,'archive'),fresh=join(root,'fresh')
const kit=(id,dir=kits)=>join(dir,id+'.json')
const marker='Note privée 9846',change='Édition privée Alice 930'
const first='Commentaire secret 351'
const updated=marker+' · '+change
const browser=await chromium.launch()
const errors=[],traffic=[],responses=[],secrets=[marker,change,first,'PRIVATE KEY']
const rescue=process.argv.includes('--rescue')
const credentials=rescue?join(root,'rescue.guuu'):kits
const password=rescue?randomBytes(32).toString('hex'):''
if(rescue)secrets.push(password)
let server
function run(tool,...args){
  const lines=tool==='rescue'?2:['history','rebuild'].includes(tool)?1:0
  return execute(tool,args,rescue && lines?(password+'\n').repeat(lines):undefined)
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
async function open(id,denied,dir=kits){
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
  await page.setInputFiles('#kit',kit(id,dir))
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
  await owner.locator('#comment-list article[data-detached="false"]').waitFor()
  const shortened=marker.slice(4)
  await owner.fill('#editor',shortened)
  await owner.locator('#comment-list article[data-detached="true"]').waitFor()
  await stop()
  run('backup','save',kits,source,archive)
  const baseline=await fingerprint(archive)
  const digest=createHash('sha256').update(await readFile(join(archive,'archive.sqlite'))).digest('hex')
  if(rescue){
    run('rescue',kits,archive,credentials)
    traffic.push(await readFile(credentials))
    await rm(kits,{recursive:true})
    await assert.rejects(readdir(kits),{code:'ENOENT'})
  }
  await rm(source,{recursive:true})
  if(rescue){
    const incorrect=randomBytes(32).toString('hex')+'\n'
    assert.throws(()=>execute('history',[credentials,archive,'--list'],incorrect),/Commande refusée/)
    assert.throws(()=>execute('rebuild',[credentials,archive,'1',fresh,destination,String(port)],incorrect),/Commande refusée/)
    await assert.rejects(readdir(fresh),{code:'ENOENT'})
    await assert.rejects(readdir(destination),{code:'ENOENT'})
  }
  const list=JSON.parse(run('history',credentials,archive,'--list'))
  assert.deepEqual(list,{total:2,digest,revisions:[0,1,2]})
  for(const [revision,text,args] of [[1,marker,['1']],[2,shortened,[]]]){
    const base=join(root,'revision-'+revision)
    for(const ext of ['txt','json'])run('history',credentials,archive,base+'.'+ext,...args)
    assert.equal(await readFile(base+'.txt','utf8'),text)
    const report=JSON.parse(await readFile(base+'.json','utf8'))
    assert.equal(report.text,text)
    assert.equal(report.revision,revision)
    assert.equal(report.digest,digest)
    assert.equal(report.comments.length,1)
    const [thread]=report.comments
    assert.equal(thread.text,first)
    assert.equal(thread.device,'admin')
    assert.equal(thread.detached,revision===2)
    if(revision===1)assert.deepEqual([thread.start,thread.end],[0,4])
    assert.throws(()=>run('history',credentials,archive,base+'.txt',...args),/Commande refusée/)
  }
  const rebuild=()=>run('rebuild',credentials,archive,'1',fresh,destination,String(port))
  rebuild()
  const rebuilt=await fingerprint(destination)
  assert.throws(rebuild,/Commande refusée/)
  assert.equal(await fingerprint(destination),rebuilt)
  const readAdmin=async dir=>JSON.parse(await readFile(kit('admin-1',dir),'utf8'))
  const after=await readAdmin(fresh),before=rescue?null:await readAdmin(kits)
  if(before)for(const key of ['space','doc','token','privateKey','keys','commentKeys','presenceKeys']){
    assert.notDeepEqual(before[key],after[key])
  }
  for(const profile of [before,after].filter(Boolean)){
    for(const [,key] of [...profile.keys,...profile.commentKeys,...profile.presenceKeys]){
      secrets.push(key,Buffer.from(key,'base64'))
    }
    secrets.push(profile.token)
  }
  const provenance=async page=>{
    await value(page,marker)
    await page.locator('#provenance').waitFor()
    assert.equal(await page.textContent('#source-name'),'Reprise V1.txt')
    assert.equal(await page.textContent('#source-revision'),digest)
    assert.equal(await page.locator('#comment-list article').count(),0)
  }
  const resume=()=>startBrowserServer(undefined,{directory:destination,create:false})
  server=await resume()
  if(!rescue)await open('admin-1',403)
  const copy=await open('admin-1',null,fresh)
  await provenance(copy)
  await copy.click('#snapshot')
  await copy.locator('#snapshot-status').filter({hasText:'Instantané enregistré'}).waitFor()
  await stop()
  server=await resume()
  const reopened=await open('admin-1',null,fresh)
  await reopened.locator('#snapshot-status').filter({hasText:/restauré/i}).waitFor()
  await provenance(reopened)
  const posted=reopened.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
  await reopened.fill('#editor',updated)
  await posted
  await stop()
  server=await resume()
  await value(await open('admin-1',null,fresh),updated)
  await stop()
  assert.equal(await fingerprint(archive),baseline)
  await fingerprint(destination)
  await Promise.all(responses)
  for(const frame of traffic) for(const secret of secrets) assert(!frame.includes(secret),'Valeur privée exposée')
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),rescue?'secours':'kits','historique, reconstruction indépendante, provenance, instantané et édition OK')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
