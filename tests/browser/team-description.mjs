import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-description-'))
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
const project='PROJET_DISCRET_434',first='TACHE_INITIALE_932'
const cards=(page,view='board')=>page.locator('#project-'+view+' button[data-id]')
const card=(page,title,view)=>cards(page,view).filter({hasText:title})
const saved=page=>page.locator('#project-form').waitFor({state:'hidden'})
const second='TACHE_DISTINCTE_413',base='TEXTE_PRIVE_012',prefix='ALICE_936 ',suffix=' BOB_183'
const other='DESCRIPTION_ISOLEE_349',draft='BROUILLON_REVOQUE_415',due='2032-06-19'
const description='#project-description',publish='#project-description-save'
const waitText=(page,text)=>page.waitForFunction(value=>document.querySelector('#project-description')?.value===value,text)
async function save(page,text){
  await page.fill(description,text)
  await page.click(publish)
  await page.locator('#project-description-status',{hasText:'Description enregistrée'}).waitFor()
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,b]=await Promise.all([profile('admin-1'),profile('alice-1'),profile('bob-1')])
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  for(const [title,text] of [[first,base],[second,other]]){
    await admin.click('#project-new')
    await admin.fill('#project-title',title)
    await admin.click('#project-save')
    await saved(admin)
    await card(admin,title).click()
    await save(admin,text)
    await admin.click('#project-cancel')
  }
  for(const page of [a,b]){
    await card(page,first).click()
    await waitText(page,base)
  }
  await b.context().setOffline(true)
  await b.fill(description,base+suffix)
  await a.fill('#project-due',due)
  await save(a,prefix+base)
  assert.equal(await a.inputValue('#project-due'),due)
  assert.equal(await b.inputValue(description),base+suffix)
  await b.context().setOffline(false)
  await b.click('#sync')
  await b.locator('#project-description-remote',{hasText:prefix+base}).waitFor()
  assert.equal(await b.inputValue(description),base+suffix)
  assert(!await b.isVisible('#project-conflict'))
  await b.click(publish)
  const merged=prefix+base+suffix
  await Promise.all([a,b].map(page=>waitText(page,merged)))
  assert(!await a.isVisible('#project-conflict'))
  assert.equal(await a.inputValue('#project-due'),due)
  await a.click('#project-save')
  await saved(a)
  await card(admin,first,'calendar').waitFor()
  await card(a,second).click()
  await waitText(a,other)
  const reader=await profile('reader-1')
  await card(reader,first).click()
  await waitText(reader,merged)
  assert.equal(await reader.inputValue('#project-due'),due)
  assert(!await reader.isEditable(description))
  assert(!await reader.isVisible(publish))
  await b.fill(description,draft)
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal(await b.inputValue(description),draft)
  assert(!await b.isEditable(description))
  assert(!await b.isVisible(publish))
  const fresh=await profile('alice-2')
  await card(fresh,first).click()
  await waitText(fresh,merged)
  assert.equal(await fresh.inputValue('#project-due'),due)
  await card(fresh,second).click()
  await waitText(fresh,other)
  await fresh.click('#close')
  await fresh.locator('#kit').waitFor()
  assert.equal(await fresh.textContent('#project-panel'),'')
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  assert(frames.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [project,first,second,base,prefix.trim(),suffix.trim(),other,draft,due,'PRIVATE KEY'])
      assert(!body.includes(secret))
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'descriptions, fusion après coupure, échéance, isolation et révocation OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
