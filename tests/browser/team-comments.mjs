import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {verifyMessage} from '../team/signatures.mjs'

const root=await mkdtemp(join(tmpdir(),'team-comments-'))
const kits=join(root,'kits')
const kit=id=>join(kits,id+'.json')
const script=name=>fileURLToPath(new URL('../team/'+name+'.mjs',import.meta.url))
const note='Passage privé 021',initial='Avant '+note+' après',prefix='🌱 Début · '
const comment='Question <em>privée</em> 497',reply='Réponse confidentielle 080',later='Nouvelle discussion 412'
const errors=[],wire=[],messages=[],reads=[]
let browser,server,url

const text=(page,expected)=>page.waitForFunction(value=>document.querySelector('#editor').value===value,expected)
const thread=page=>page.locator('#comment-list article[data-id]').filter({hasText:comment})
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
    if(target.pathname==='/append')messages.push(req.postDataJSON())
  })
  page.on('response',res=>{
    if(res.request().method()==='POST')reads.push(res.text().then(data=>wire.push(data)).catch(()=>{}))
  })
  await page.goto(url)
  await page.setInputFiles('#kit',kit(id))
  await page.locator('#editor').waitFor()
  return page
}
async function annotate(page,passage,value){
  await page.locator('#editor').evaluate((editor,part)=>{
    const start=editor.value.indexOf(part)
    if(start<0)throw Error('Passage absent')
    editor.focus()
    editor.setSelectionRange(start,start+part.length)
    editor.dispatchEvent(new Event('select',{bubbles:true}))
  },passage)
  await page.fill('#comment-text',value)
  await page.click('#comment-add')
}
try{
  execFileSync(process.execPath,[script('browser-kits'),kits])
  const seeds=JSON.parse(await readFile(kit('relay'),'utf8'))
  const {commentKeys,keys}=JSON.parse(await readFile(kit('commenter-2'),'utf8'))
  const secrets=[...commentKeys,...keys].map(([,key])=>key)
  assert.equal(new Set(secrets).size,4)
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
  const [admin,author,reader,bob]=await Promise.all([
    open('admin-1'),open('commenter-1',390),open('reader-1'),open('bob-1')
  ])
  await admin.fill('#editor',initial)
  await Promise.all([author,reader,bob].map(p=>text(p,initial)))
  assert.equal(await author.isEditable('#editor'),false)
  assert.equal(await author.isVisible('#transfer'),false)
  assert.equal(await reader.isVisible('#comment-add'),false)
  await annotate(author,note,comment)
  await thread(bob).waitFor()
  await thread(bob).locator('.reply-text').fill(reply)
  await thread(bob).locator('.reply-add').click()
  await thread(reader).locator('.reply').filter({hasText:reply}).waitFor()
  assert.equal(await thread(reader).locator('.reply-add').isVisible(),false)
  assert.equal(await thread(reader).locator('em').count(),0)
  await admin.fill('#editor',prefix+initial)
  await text(author,prefix+initial)
  await thread(author).locator('.comment-anchor').click()
  assert.equal(await author.locator('#editor').evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),note)
  const [file]=await Promise.all([reader.waitForEvent('download'),reader.click('#download')])
  const exported=await readFile(await file.path(),'utf8')
  assert([initial,prefix+initial].includes(exported))
  await admin.fill('#editor',prefix+initial.replace(note,''))
  await reader.locator('#comment-list article[data-detached="true"]').filter({hasText:reply}).waitFor()
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await bob.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal(await bob.locator('#comment-add:visible:enabled').count(),0)
  await author.click('#close')
  assert.equal(await author.locator('#comment-list').textContent(),'')
  const fresh=await open('commenter-2')
  await thread(fresh).locator('.reply').filter({hasText:reply}).waitFor()
  await annotate(fresh,'Avant',later)
  const viewer=await open('reader-2')
  await viewer.locator('#comment-list article').filter({hasText:later}).waitFor()
  assert.equal((await bob.locator('#comment-list').textContent()).includes(later),false)
  const comments=messages.filter(m=>m.channel==='comment')
  assert.deepEqual(comments.map(m=>[m.device,m.epoch]),[['commenter',1],['bob',1],['commenter',2]])
  for(const msg of comments)assert(verifyMessage(msg,seeds.find(s=>s.device===msg.device).publicKey))
  await Promise.all(reads)
  const recorded=wire.join('')
  for(const secret of [note,comment,reply,later,'PRIVATE KEY',...secrets])assert(!recorded.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'commentaires, ancrage, réponses, export, retrait et rotation OK')
}finally{
  await browser?.close()
  if(server?.exitCode===null && !server.signalCode){
    const stopped=once(server,'exit')
    server.kill()
    await stopped
  }
  await rm(root,{recursive:true,force:true})
}
