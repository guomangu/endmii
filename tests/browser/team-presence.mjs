import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {verifyMessage} from '../team/signatures.mjs'

const root=await mkdtemp(join(tmpdir(),'team-presence-'))
const kits=join(root,'kits')
const kit=id=>join(kits,id+'.json')
const script=name=>fileURLToPath(new URL('../team/'+name+'.mjs',import.meta.url))
const note='Passage privé 021',initial='Avant '+note+' après'
const errors=[],wire=[],messages=[],reads=[]
let browser,server,url

const text=(page,expected)=>page.waitForFunction(value=>document.querySelector('#editor').value===value,expected)
async function open(id,width=1100){
  const page=await browser.newPage({viewport:{width,height:850}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('console',entry=>wire.push(entry.text()))
  page.on('request',req=>{
    const target=new URL(req.url())
    if(target.origin!==url || target.search || target.hash) errors.push('Destination inattendue')
    if(req.method()!=='POST')return
    wire.push(req.postData())
    if(target.pathname==='/presence')messages.push(req.postDataJSON())
  })
  page.on('response',res=>{
    if(res.request().method()==='POST')reads.push(res.text().then(data=>wire.push(data)).catch(()=>{}))
  })
  await page.goto(url)
  await page.setInputFiles('#kit',kit(id))
  await page.locator('#editor').waitFor()
  return page
}
const opt='#presence-enabled'
const peer=(page,device)=>page.locator('#presence-list li[data-device="'+device+'"]')
const absent=(page,device)=>peer(page,device).waitFor({state:'detached',timeout:9000})
const select=(page,start,end)=>page.locator('#editor').evaluate((e,[a,b])=>{
  e.focus()
  e.setSelectionRange(a,b)
},[start,end])
try{
  execFileSync(process.execPath,[script('browser-kits'),kits])
  const seeds=JSON.parse(await readFile(kit('relay'),'utf8'))
  const {commentKeys,keys,presenceKeys}=JSON.parse(await readFile(kit('commenter-2'),'utf8'))
  const secrets=[...commentKeys,...keys,...presenceKeys].map(([,key])=>key)
  assert.equal(new Set(secrets).size,6)
  wire.push(JSON.stringify(seeds))
  server=spawn(process.execPath,[script('browser-server'),kit('relay')],{stdio:['ignore','pipe','pipe']})
  server.stderr.on('data',chunk=>wire.push(chunk.toString()))
  url=await Promise.race([
    once(server.stdout,'data').then(([chunk])=>chunk.toString().trim()),
    once(server,'exit').then(()=>{throw Error('Serveur arrêté au lancement')})
  ])
  server.stdout.on('data',chunk=>wire.push(chunk.toString()))
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  browser=await chromium.launch()
  const [admin,reader,bob]=await Promise.all([open('admin-1'),open('reader-1',390),open('bob-1')])
  await admin.fill('#editor',initial)
  await Promise.all([reader,bob].map(p=>text(p,initial)))
  assert.equal(await reader.isEditable('#editor'),false)
  for(const page of [admin,reader,bob])assert.equal(await page.isChecked(opt),false)
  await admin.check(opt)
  await admin.locator('#presence-status').filter({hasText:'Présence active'}).waitFor()
  assert(messages.length>0 && messages.every(m=>m.device==='admin'))
  await Promise.all([reader.check(opt),bob.check(opt)])
  await select(admin,6,6+note.length)
  await select(reader,3,3)
  await reader.locator('#presence-list li[data-device="admin"][data-start="6"][data-end="'+(6+note.length)+'"]').waitFor()
  await admin.locator('#presence-list li[data-device="reader"][data-start="3"][data-end="3"]').waitFor()
  await peer(bob,'reader').waitFor()
  assert.equal(await reader.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const [file]=await Promise.all([reader.waitForEvent('download'),reader.click('#download')])
  assert.equal(await readFile(await file.path(),'utf8'),initial)
  await reader.context().setOffline(true)
  await Promise.all([absent(reader,'admin'),absent(admin,'reader'),absent(bob,'reader')])
  await reader.context().setOffline(false)
  await peer(reader,'admin').waitFor()
  await peer(admin,'reader').waitFor()
  const left=reader.waitForResponse(r=>r.url().endsWith('/presence') && r.request().postDataJSON().cipher==='leave')
  await reader.uncheck(opt)
  assert((await left).ok())
  assert.equal(await reader.locator('#presence-list li').count(),0)
  await absent(admin,'reader')
  const sent=messages.filter(m=>m.device==='reader').length
  await reader.check(opt)
  await peer(reader,'admin').waitFor()
  await peer(admin,'reader').waitFor()
  assert(messages.filter(m=>m.device==='reader').length>sent)
  await reader.click('#close')
  assert.equal(await reader.locator('#presence-list li').count(),0)
  assert.equal(await reader.isChecked(opt),false)
  await absent(admin,'reader')
  await peer(bob,'admin').waitFor()
  await admin.click('#revoke')
  await bob.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal(await bob.locator('#presence-list li').count(),0)
  assert.equal(await bob.isChecked(opt),false)
  assert.equal(await bob.locator('#presence-enabled:enabled:visible').count(),0)
  for(const msg of messages){
    assert.equal(msg.channel,'presence')
    assert.match(msg.operation,/^[0-9]{13}$/)
    assert(verifyMessage(msg,seeds.find(s=>s.device===msg.device).publicKey))
    if(msg.cipher!=='leave')assert.equal(Buffer.from(msg.cipher,'base64').toString('base64'),msg.cipher)
    for(const field of ['start','end','text','selection'])assert(!Object.hasOwn(msg,field))
  }
  await Promise.all(reads)
  const recorded=wire.join('')
  for(const secret of [note,'PRIVATE KEY',...secrets])assert(!recorded.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'présence, sélection, expiration, retrait, fermeture et révocation OK')
}finally{
  await browser?.close()
  if(server?.exitCode===null && !server.signalCode){
    const stopped=once(server,'exit')
    server.kill()
    await stopped
  }
  await rm(root,{recursive:true,force:true})
}
