import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-advanced-'))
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
const project='PROJET_394',parent='LOT_462',prior='PREALABLE_735',child='ETAPE_837'
const comment='REMARQUE_942',draft='SAISIE_LOCALE_371'
const card=(page,name)=>page.locator('#project-board button[data-id]').filter({hasText:name})
const discussion=page=>page.locator('#project-comments li',{hasText:comment})
const archived=page=>page.locator('#project-archive-status',{hasText:'Projet archivé'}).waitFor()
async function create(page,name,setup){
  await page.click('#project-new')
  await page.fill('#project-title',name)
  if(setup)await setup()
  await page.click('#project-save')
  await page.locator('#project-form').waitFor({state:'hidden'})
  return card(page,name).getAttribute('data-id')
}
async function verify(page,parentId,priorId){
  assert.equal(await page.inputValue('#project-parent'),parentId)
  assert.deepEqual(await page.locator('#project-depends').evaluate(el=>Array.from(el.selectedOptions,o=>o.value)),[priorId])
  await discussion(page).waitFor()
  assert.equal(await discussion(page).textContent(),'commenter · '+comment)
  assert.match(await page.textContent('#project-progress'),/1\s*\/\s*3.*33/)
}
async function frozen(page){
  await archived(page)
  for(const id of ['project-title','project-description'])assert(!await page.isEditable('#'+id))
  for(const id of ['project-new','project-save','project-description-save','project-comment-send','agenda-new','agenda-file'])
    assert(!await page.isVisible('#'+id),id)
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,c]=await Promise.all(['admin-1','alice-1','commenter-1'].map(id=>profile(id)))
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  const parentId=await create(admin,parent)
  const priorId=await create(admin,prior,()=>admin.selectOption('#project-status','done'))
  await create(admin,child,async()=>{
    await admin.selectOption('#project-parent',parentId)
    await admin.selectOption('#project-depends',[priorId])
  })
  // A parent already depends on its child. The opposite edge must be rejected.
  await card(admin,child).click()
  await admin.selectOption('#project-depends',[priorId,parentId])
  await admin.click('#project-save')
  await admin.locator('#project-message',{hasText:/cycle/i}).waitFor()
  assert.equal(await admin.inputValue('#project-title'),child)
  await admin.click('#project-cancel')
  await card(a,child).click()
  await a.fill('#project-description',draft)
  await card(c,child).click()
  assert(!await c.isEditable('#project-title'))
  assert(!await c.isEditable('#project-description'))
  assert(!await c.isVisible('#project-archive'))
  assert(!await a.isVisible('#project-archive'))
  await c.fill('#project-comment',comment)
  await c.click('#project-comment-send')
  await verify(a,parentId,priorId)
  assert(!await a.isVisible('#project-conflict'))
  await admin.locator('#project-progress',{hasText:'33 %'}).waitFor()
  await card(admin,child).click()
  await discussion(admin).waitFor()
  await admin.click('#project-cancel')
  await admin.click('#project-archive')
  await Promise.all([frozen(a),frozen(c)])
  assert.equal(await a.inputValue('#project-description'),draft)
  const fresh=await profile('bob-1')
  await archived(fresh)
  await card(fresh,child).click()
  await frozen(fresh)
  await verify(fresh,parentId,priorId)
  assert.equal(await fresh.inputValue('#project-description'),'')
  await admin.click('#project-archive')
  await a.locator('#project-description-save').waitFor()
  await c.locator('#project-comment-send').waitFor()
  await fresh.locator('#agenda-new').waitFor()
  assert(await a.isEditable('#project-description'))
  assert.equal(await a.inputValue('#project-description'),draft)
  await a.click('#project-description-save')
  await fresh.waitForFunction(value=>document.querySelector('#project-description').value===value,draft)
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses])
    for(const secret of [project,parent,prior,child,comment,draft,'PRIVATE KEY'])assert(!body.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'sous-tâches, cycle, progression, commentaire, archive et réouverture OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
