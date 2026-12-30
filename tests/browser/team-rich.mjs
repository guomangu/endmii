import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-rich-'))
const kits=join(root,'kits')
const marker='PARAGRAPHE_PRIVE_630',heading='TITRE_LOCAL_240',item='ELEMENT_SECRET_823'
const cell='CELLULE_PRIVEE_920',privateText='COPIE_SEULE_124'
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
  await page.locator('#editor:visible,#rich-editor:visible').first().waitFor()
  return page
}
const field=(page,name)=>page.locator('#rich-editor .rich-'+name).first()
const wait=(page,name,value)=>page.waitForFunction(([name,value])=>
  document.querySelector('#rich-editor .rich-'+name)?.value===value,[name,value])
const pending=page=>page.waitForFunction(()=>Number(document.querySelector('#pending').textContent)>0)
async function copy(page){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')])
  assert.match(file.suggestedFilename(),/\.json$/)
  return JSON.parse(await readFile(await file.path(),'utf8'))
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,b]=await Promise.all([profile('admin-1'),profile('alice-1'),profile('bob-1',390)])
  await admin.click('#rich-init')
  await field(admin,'paragraph').fill(marker)
  await wait(b,'paragraph',marker)
  for(const type of ['heading','list','table']) await admin.click('#rich-add-'+type)
  await Promise.all([a,b].map(page=>field(page,'cell').waitFor()))

  await b.context().setOffline(true)
  await field(b,'paragraph').fill(marker+' 🌿')
  await pending(b)
  await field(b,'heading').fill(heading)
  await b.waitForFunction(()=>Number(document.querySelector('#pending').textContent)>=2)
  await field(a,'paragraph').fill('Début '+marker)
  await field(a,'item').fill(item)
  await field(admin,'cell').fill(cell)
  await wait(admin,'paragraph','Début '+marker)
  await wait(admin,'item',item)
  await wait(a,'cell',cell)
  assert.equal(await field(b,'paragraph').inputValue(),marker+' 🌿')
  await b.waitForFunction(()=>document.querySelector('#durability').textContent.includes('enregistrée'))
  // A fresh page must replay the encrypted outbox against the remote prefix.
  await b.context().setOffline(false)
  await b.reload()
  await b.setInputFiles('#kit',join(kits,'bob-1.json'))
  const merged='Début '+marker+' 🌿'
  const verify=page=>Promise.all(Object.entries({paragraph:merged,heading,item,cell})
    .map(([name,value])=>wait(page,name,value)))
  await Promise.all([admin,a,b].map(verify))
  const reader=await profile('reader-1')
  await verify(reader)
  assert.equal(await field(reader,'paragraph').isEditable(),false)
  assert.equal(await reader.isVisible('#rich-add-heading'),false)
  const doc=await copy(reader)
  assert.deepEqual(doc.blocks.map(block=>block.type),['paragraph','heading','list','table'])
  assert.equal(doc.blocks[0].text,merged)
  assert.equal(doc.blocks[1].text,heading)
  assert.equal(doc.blocks[2].items[0],item)
  assert.equal(doc.blocks[3].rows[0][0],cell)
  for(const page of [admin,a,b,reader]){
    assert.deepEqual(await page.locator('.rich-block[data-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),
      doc.blocks.map(block=>block.id))
  }
  await b.click('#toggle')
  await field(b,'paragraph').fill(privateText)
  await pending(b)
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await b.click('#toggle')
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal((await copy(b)).blocks[0].text,privateText)
  const fresh=await profile('alice-2')
  await verify(fresh)
  assert.deepEqual(await copy(fresh),doc)
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  assert(frames.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [marker,heading,item,cell,privateText,'PRIVATE KEY']) assert(!body.includes(secret))
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'blocs riches, concurrence, reprise, lecteur, export et révocation OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
