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
import {generateKeyPairSync} from 'node:crypto'

const root=await mkdtemp(join(tmpdir(),'team-invite-'))
const directory=join(root,'state'),kits=join(root,'kits')
const kit=name=>join(kits,name+'.json')
const load=async name=>JSON.parse(await readFile(kit(name),'utf8'))
const file=(name,obj)=>({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
const browser=await chromium.launch()
const errors=[],wire=[],urls=[]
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
async function restart(){
  await Promise.all(browser.contexts().map(context=>context.close()))
  await server.close()
  server=await startBrowserServer(undefined,{directory,create:false})
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const {port}=listener.address()
  await new Promise(resolve=>listener.close(resolve))
  server=await startBrowserServer(kit('relay'),{directory,create:true,port})
  const owner=await open('admin-1')
  const cancelled=await invite(owner)
  await owner.setInputFiles('#cancel-file',file('invitation',cancelled))
  const [cancel]=await Promise.all([owner.waitForResponse(r=>r.url().endsWith('/cancel')),owner.click('#cancel-invite')])
  assert(cancel.ok())
  const active=await invite(owner)
  assert.notEqual(cancelled.inviteId,active.inviteId)
  await restart()
  await open('guest-1',true)
  await accept(cancelled,403)
  const identity=await load('guest-identity')
  const pair=generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}})
  await accept(active,403,file('guest-identity',{...identity,...pair}))
  await accept(active,200)
  await restart()
  await accept(active,403)
  const admin=await open('admin-1'),guest=await open('guest-1')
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
  const [rotation]=await Promise.all([admin.waitForResponse(r=>r.url().endsWith('/rotate')),admin.click('#revoke-guest')])
  assert(rotation.ok())
  await guest.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal(await guest.locator('#comment-add:visible:enabled').count(),0)
  await restart()
  await open('guest-1',true)
  await accept(active,403)
  const successor=await open('admin-2')
  await comments(successor).waitFor()
  assert.equal(await successor.inputValue('#editor'),marker)
  const data=await load('guest-1')
  const secrets=[marker,question,'PRIVATE KEY',...[...data.keys,...data.commentKeys,...data.presenceKeys].map(([,key])=>key)]
  for(const secret of secrets)assert(!wire.join('').includes(secret))
  for(const secret of [...secrets,identity.token,active.inviteId,cancelled.inviteId,active.subject])assert(!urls.join('').includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'invitation, identité, annulation, usage unique, reprise et révocation OK')
}finally{
  await browser.close()
  await server?.close()
  await rm(root,{recursive:true,force:true})
}
