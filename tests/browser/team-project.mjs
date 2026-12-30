import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-project-'))
const kits=join(root,'kits')
const errors=[],frames=[],replies=[]
let service,browser
async function profile(id,width=1280){
  const page=await browser.newPage({viewport:{width,height:850}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('request',r=>{
    if(new URL(r.url()).origin!==service.url) errors.push('Destination inattendue')
    if(r.method()==='POST') frames.push(r.postData())
  })
  page.on('response',r=>{
    if(r.request().method()==='POST') replies.push(r.text().catch(()=>''))
  })
  await page.goto(service.url)
  await page.setInputFiles('#kit',join(kits,id+'.json'))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
  return page
}
const project='PROJET_DISCRET_434',first='TACHE_INITIALE_932',local='VERSION_LOCALE_217',remote='VERSION_DISTANTE_150'
const cards=(page,view='board')=>page.locator('#project-'+view+' button[data-id]')
const card=(page,title,view)=>cards(page,view).filter({hasText:title})
const saved=page=>page.locator('#project-form').waitFor({state:'hidden'})
async function checkViews(page,title,id){
  for(const view of ['mine','board','calendar']){
    const button=card(page,title,view)
    await button.waitFor()
    assert.equal(await button.getAttribute('data-id'),id)
  }
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,b]=await Promise.all([profile('admin-1'),profile('alice-1'),profile('bob-1')])
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  await admin.click('#project-new')
  await admin.fill('#project-title',first)
  await admin.fill('#project-assignee','alice')
  await admin.selectOption('#project-priority','high')
  await admin.selectOption('#project-status','doing')
  await admin.fill('#project-due','2032-04-18')
  await admin.fill('#project-order','9')
  await admin.click('#project-save')
  await saved(admin)
  const id=await card(a,first).getAttribute('data-id')
  assert(id)
  await checkViews(a,first,id)
  await card(b,first).waitFor()
  assert.equal(await cards(b,'mine').count(),0)
  await card(a,first,'calendar').click()
  assert.equal(await a.inputValue('#project-due'),'2032-04-18')
  assert.equal(await a.inputValue('#project-priority'),'high')
  assert.equal(await a.inputValue('#project-status'),'doing')
  await a.fill('#project-title',local)
  await a.fill('#project-order','1')
  await card(b,first).click()
  await b.fill('#project-title',remote)
  await b.click('#project-save')
  await saved(b)
  await a.locator('#project-conflict',{hasText:remote}).waitFor()
  assert.equal(await a.inputValue('#project-title'),local)
  assert(!await a.isVisible('#project-save'))
  await a.click('#project-copy')
  await saved(a)
  const second=await card(a,local).getAttribute('data-id')
  assert(second && second!==id)
  await checkViews(a,remote,id)
  await checkViews(a,local,second)
  assert.deepEqual(await cards(a).evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),[second,id])
  await card(a,local,'mine').click()
  await a.selectOption('#project-status','done')
  await a.click('#project-save')
  await saved(a)
  await card(admin,local).filter({hasText:'Terminée'}).waitFor()
  await checkViews(a,local,second)
  const reader=await profile('reader-1')
  await card(reader,local).click()
  assert(!await reader.isVisible('#project-new'))
  assert(!await reader.isEditable('#project-title'))
  assert(!await reader.isVisible('#project-save'))
  assert.equal(await reader.inputValue('#project-status'),'done')
  const draft='Saisie locale du membre retiré 517'
  await card(b,remote).click()
  await b.fill('#project-title',draft)
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert(!await b.isVisible('#project-new'))
  assert(!await b.isEditable('#project-title'))
  assert.equal(await b.inputValue('#project-title'),draft)
  assert(await b.isVisible('#project-warning'))
  const fresh=await profile('alice-2')
  await checkViews(fresh,remote,id)
  await checkViews(fresh,local,second)
  assert.equal(await cards(fresh).count(),2)
  await fresh.click('#close')
  await fresh.locator('#kit').waitFor()
  assert.equal(await fresh.textContent('#project-panel'),'')
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  assert(frames.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [project,first,local,remote,draft,'2032-04-18','PRIVATE KEY']) assert(!body.includes(secret))
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'projet partagé, trois vues, conflit, copie, lecture seule et rotation OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
