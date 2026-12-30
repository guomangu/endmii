import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-rotation-'))
const directory=join(root,'state'),kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const load=async name=>JSON.parse(await readFile(kit(name),'utf8'))
const file=(name,obj)=>({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
const browser=await chromium.launch()
const errors=[],wire=[],urls=[],responses=[]
const marker='Note confidentielle 857',question='Question privée 729'
let server
async function open(id,denied=false){
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',dialog=>dialog.accept())
  page.on('request',req=>{
    const url=new URL(req.url())
    if(url.origin!==server.url || url.search || url.hash) errors.push('Destination inattendue')
    urls.push(req.url())
    if(req.postData())wire.push(req.postData())
  })
  page.on('response',res=>{
    if(res.request().method()==='POST')responses.push(res.text().then(body=>wire.push(body)).catch(()=>{}))
  })
  await page.goto(server.url)
  if(id){
    await page.setInputFiles('#kit',kit(id))
    if(denied){
      await page.locator('#status').filter({hasText:/refusé/i}).waitFor()
      assert.equal(await page.isVisible('#editor'),false)
    }else await page.locator('#editor').waitFor()
  }
  return page
}
async function invite(admin){
  await admin.setInputFiles('#guest-public',kit('guest-public'))
  const [download]=await Promise.all([admin.waitForEvent('download'),admin.click('#invite')])
  const invitation=JSON.parse(await readFile(await download.path(),'utf8'))
  const {publicKey,...card}=await load('guest-public')
  assert.deepEqual(invitation,{...card,inviteId:invitation.inviteId})
  assert(invitation.inviteId)
  return invitation
}
async function accept(invitation,expected,identity=kit('guest-identity')){
  const page=await open()
  await page.setInputFiles('#guest-identity',identity)
  await page.setInputFiles('#invitation',file('invitation',invitation))
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/accept')),page.click('#accept')])
  assert.equal(response.status(),expected)
  await page.locator('#accept-status').filter({hasText:expected===200?/acceptée|accordé|validée/i:/refus|invalide|impossible/i}).waitFor()
  assert.equal(await page.isVisible('#editor'),false)
  await page.close()
}
async function restart(epoch){
  await Promise.all(browser.contexts().map(context=>context.close()))
  await server.close()
  if(epoch){
    const tool=fileURLToPath(new URL('../team/browser-rotate.mjs',import.meta.url))
    execFileSync(process.execPath,[tool,kits,directory,String(epoch)])
  }
  server=await startBrowserServer(undefined,{directory,create:false})
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),'--selective',kits])
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory,create:true,port})
  const owner=await open('admin-1')
  const active=await invite(owner)
  await accept(active,200)
  const admin=owner,guest=await open('guest-1')
  assert.equal(await guest.isEditable('#editor'),false)
  assert.equal(await guest.isVisible('#invite'),false)
  await admin.fill('#editor',marker)
  await guest.waitForFunction(value=>document.querySelector('#editor').value===value,marker)
  await guest.locator('#editor').evaluate(e=>{e.focus();e.setSelectionRange(0,4);e.dispatchEvent(new Event('select'))})
  await guest.fill('#comment-text',question)
  await guest.click('#comment-add')
  const comments=page=>page.locator('#comment-list article').filter({hasText:question})
  await comments(admin).waitFor()
  assert.match(await comments(admin).textContent(),/guest/)
  async function revoke(page,target){
    await page.click('#roster-refresh')
    await page.locator('#roster-status').filter({hasText:/appareils actifs/}).waitFor()
    assert.equal(await page.locator('#roster-target option[value="admin"]').count(),0)
    await page.selectOption('#roster-target',target)
    const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/revoke')),page.click('#roster-revoke')])
    assert(response.ok())
    await page.locator('#rotation-help').waitFor()
    assert.equal(await page.isEditable('#editor'),false)
  }
  const value=(page,expected)=>page.waitForFunction(v=>document.querySelector('#editor').value===v,expected)
  await revoke(admin,'guest')
  await restart()
  const blocked=await open('admin-1')
  await blocked.locator('#rotation-help').waitFor()
  assert.equal(await blocked.isEditable('#editor'),false)
  await open('guest-1',true)
  await restart(1)
  await assert.rejects(load('epoch-2/guest-2'),{code:'ENOENT'})
  await open('guest-1',true)
  const second=await open('epoch-2/admin-2'),bob=await open('epoch-2/bob-2')
  await comments(bob).waitFor()
  await value(bob,marker)
  const revised=marker+' édition Bob 421'
  await bob.fill('#editor',revised)
  await value(second,revised)
  assert.equal(await second.locator('#roster-target option[value="guest"]').count(),0)
  await revoke(second,'bob')
  await restart(2)
  for(const id of ['guest','bob'])await assert.rejects(load('epoch-3/'+id+'-3'),{code:'ENOENT'})
  await open('guest-1',true)
  await open('epoch-2/bob-2',true)
  const alice=await open('epoch-3/alice-3'),third=await open('epoch-3/admin-3')
  await comments(alice).waitFor()
  await value(alice,revised)
  const final=revised+' édition Alice 873'
  await alice.fill('#editor',final)
  await value(third,final)
  const data=await load('epoch-3/alice-3')
  const keys=[...data.keys,...data.commentKeys,...data.presenceKeys].map(([,key])=>key)
  assert.equal(new Set(keys).size,9)
  await Promise.all(responses)
  const traffic=wire.join('')
  for(const secret of [marker,question,'PRIVATE KEY',...keys])assert(!traffic.includes(secret))
  for(const secret of [data.token,active.inviteId,active.subject,...keys])assert(!urls.join('').includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'deux retraits sélectifs, arrêt avant rotation, historique et édition OK')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
