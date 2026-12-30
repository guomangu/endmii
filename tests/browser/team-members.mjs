import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-members-'))
const directory=join(root,'state'),kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const load=async name=>JSON.parse(await readFile(kit(name),'utf8'))
const file=(name,obj)=>({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
const browser=await chromium.launch()
const confirmations=[],errors=[],wire=[],urls=[],responses=[]
const marker='Note confidentielle 857',question='Question privée 729'
let server
async function open(id,denied=false){
  const page=await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',dialog=>{confirmations.push(dialog.message());return dialog.accept()})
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
async function invite(admin,{device,subject,role},epoch){
  await admin.setInputFiles('#guest-public',kit(device+'-public'))
  const [download]=await Promise.all([admin.waitForEvent('download'),admin.click('#invite')])
  const invitation=JSON.parse(await readFile(await download.path(),'utf8'))
  const {org,space,doc}=await load(device+'-public')
  const card={org,space,doc,device,subject,epoch}
  assert(confirmations.at(-1).includes(subject))
  assert(confirmations.at(-1).includes(role==='editor'?'Édition':'Lecture seule'))
  assert.deepEqual(invitation,{...card,inviteId:invitation.inviteId})
  assert(invitation.inviteId)
  return invitation
}
async function accept(invitation,expected,identity=kit(invitation.device+'-identity')){
  const page=await open()
  await page.setInputFiles('#guest-identity',identity)
  await page.setInputFiles('#invitation',file('invitation',invitation))
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/accept')),page.click('#accept')])
  assert.equal(response.status(),expected)
  await page.locator('#accept-status').filter({hasText:expected===200?/acceptée|accordé|validée/i:/refus|invalide|impossible/i}).waitFor()
  assert.equal(await page.isVisible('#editor'),false)
  await page.close()
}
async function restart(epoch,device){
  await Promise.all(browser.contexts().map(context=>context.close()))
  await server.close()
  if(epoch){
    const tool=fileURLToPath(new URL('../team/browser-rotate.mjs',import.meta.url))
    execFileSync(process.execPath,[tool,kits,directory,String(epoch),...(device?['--issue',device]:[])])
  }
  server=await startBrowserServer(undefined,{directory,create:false})
}
try{
  const config=join(root,'members.json')
  await writeFile(config,JSON.stringify([{subject:'Test-1',role:'editor'},{subject:'Test-2',role:'reader'}]),{mode:0o600})
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),'--selective',kits,'--members',config])
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory,create:true,port})
  const {members}=await load('admin-1')
  const editor=members.find(m=>m.subject==='Test-1'),reader=members.find(m=>m.subject==='Test-2')
  assert.equal(editor.role,'editor')
  assert.equal(reader.role,'reader')
  for(const {device} of members){
    await assert.rejects(load(device+'-1'),{code:'ENOENT'})
    const identity=await load(device+'-identity')
    for(const key of ['keys','commentKeys','presenceKeys'])assert(!Object.hasOwn(identity,key))
  }
  const owner=await open('admin-1')
  const active=await invite(owner,editor,1)
  await accept(active,200)
  await assert.rejects(load(editor.device+'-1'),{code:'ENOENT'})
  await restart(1,editor.device)
  await accept(active,403)
  const admin=await open('admin-1'),guest=await open(editor.device+'-1')
  assert.equal(await guest.isEditable('#editor'),true)
  assert.equal(await guest.isVisible('#invite'),false)
  await guest.fill('#editor',marker)
  await admin.waitForFunction(value=>document.querySelector('#editor').value===value,marker)
  await guest.click('#snapshot')
  await guest.locator('#snapshot-status').filter({hasText:/enregistré/i}).waitFor()
  await guest.locator('#editor').evaluate(e=>{e.focus();e.setSelectionRange(0,4);e.dispatchEvent(new Event('select'))})
  await guest.fill('#comment-text',question)
  await guest.click('#comment-add')
  const comments=page=>page.locator('#comment-list article').filter({hasText:question})
  await comments(admin).waitFor()
  assert((await comments(admin).textContent()).includes(editor.device))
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
  await revoke(admin,editor.device)
  await restart(1)
  await open(editor.device+'-1',true)
  await assert.rejects(load('epoch-2/'+editor.device+'-2'),{code:'ENOENT'})
  const successor=await open('epoch-2/admin-2')
  await value(successor,marker)
  await comments(successor).waitFor()
  const forged={...await load(reader.device+'-public'),role:'editor'}
  await successor.setInputFiles('#guest-public',file('card',forged))
  await successor.click('#invite')
  await successor.locator('#invite-status[data-error="true"]').waitFor()
  assert.equal(confirmations.length,2)
  await assert.rejects(load(reader.device+'-2'),{code:'ENOENT'})
  const invitation=await invite(successor,reader,2)
  await accept(invitation,200)
  await restart(2,reader.device)
  await accept(invitation,403)
  const viewer=await open(reader.device+'-2')
  await value(viewer,marker)
  await comments(viewer).waitFor()
  assert.equal(await viewer.isEditable('#editor'),false)
  assert.equal(await viewer.isVisible('#comment-add'),false)
  assert.equal(await viewer.isVisible('#invite'),false)
  assert.equal(await viewer.isDisabled('#snapshot'),true)
  const data=await load(reader.device+'-2')
  assert.equal(data.role,'reader')
  const keys=[...data.keys,...data.commentKeys,...data.presenceKeys].map(([,key])=>key)
  assert.equal(new Set(keys).size,6)
  await Promise.all(responses)
  const traffic=wire.join('')
  for(const secret of [marker,question,'PRIVATE KEY',...keys])assert(!traffic.includes(secret))
  for(const secret of [data.token,active.inviteId,invitation.inviteId,reader.subject,editor.subject,...keys])assert(!urls.join('').includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'membres, admission différée, refus de promotion, révocation et historique OK')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
