import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'

const require = createRequire(new URL('../studio/package.json',import.meta.url))
const {jsPDF} = require('jspdf')
const source = new jsPDF({unit:'pt',format:[300,400]})
source.text('ORIGINAL PAGE UN',30,75)
source.addPage()
source.text('ORIGINAL PAGE DEUX',30,75)
source.addJS('app.alert("ACTION_INTERDITE")')
const original = Buffer.from(source.output('arraybuffer'))
const browser = await chromium.launch()
const context = await browser.newContext({serviceWorkers:'block',viewport:{width:1200,height:850}})
const failures = []
const page = await context.newPage()
page.setDefaultTimeout(10000)
page.on('pageerror',error=>failures.push(error.message))
page.on('dialog',async dialog=>{ failures.push(dialog.message()); await dialog.dismiss() })
const base = 'https://studio.invalid'
await context.route('**/*',async route=>{
  const {origin,pathname} = new URL(route.request().url())
  if (origin!==base || !/^\/(index\.html|pdf\.html|studio\.css|(studio|viewer)\.bundle\.js)$/.test(pathname)) {
    if (pathname!=='/favicon.ico') failures.push('Requête bloquée '+pathname)
    return route.abort()
  }
  await route.fulfill({path:new URL('../studio'+pathname,import.meta.url).pathname})
})
async function download(button) {
  const [file] = await Promise.all([page.waitForEvent('download'),button.click()])
  return readFile(await file.path())
}
try {
  await page.goto(base+'/index.html')
  await page.fill('#title','Recette fictive')
  const dangerous = '<img src="https://external.invalid/image" onerror="alert(1)">'
  for (const [type,value] of [['heading','Titre'],['paragraph',dangerous],['list','Un\nDeux'],['table','A|B\n1|2']]) {
    await page.selectOption('#type',type)
    await page.fill('#text',value)
    await page.click('#add')
  }
  await page.fill('#comment','Note liée au tableau')
  await page.click('#annotate')
  assert.equal(await page.locator('#blocks img').count(),0)
  const json = await download(page.locator('#json'))
  const model = JSON.parse(json)
  assert.equal(model.v,1)
  assert.equal(model.comments.length,1)
  const html = (await download(page.locator('#html'))).toString()
  assert.ok(html.includes('<table') && html.includes('&lt;img') && !html.includes('<img'))
  await page.reload()
  await page.setInputFiles('#import',{name:'document.json',mimeType:'application/json',buffer:json})
  await page.locator('#blocks article').nth(3).waitFor()
  assert.deepEqual(JSON.parse(await download(page.locator('#json'))),model)
  // Older Studio cannot edit v2. A refusal must leave the active v1 intact.
  const v2={...model,v:2,blocks:[...model.blocks,{id:'site',type:'link',label:'Essai',url:'https://example.invalid/'}]}
  await page.setInputFiles('#import',{name:'v2.guuu.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(v2))})
  await page.locator('#status.error').waitFor()
  assert.deepEqual(JSON.parse(await download(page.locator('#json'))),model)
  await page.click('#pdf-tab')
  const frame = page.frameLocator('#pdf-frame')
  const pdf = id=>frame.locator('#pdf-'+id)
  const file = buffer=>pdf('file').setInputFiles({name:'fictif.pdf',mimeType:'application/pdf',buffer})
  await pdf('file').waitFor({state:'attached'})
  assert.equal(await pdf('file').evaluate(()=>self.origin),'null')
  await file(Buffer.from('document invalide'))
  await pdf('status').getByText(/Opération impossible/).waitFor()
  assert.ok(await pdf('export').isDisabled())
  await file(original)
  await pdf('canvas').waitFor()
  const pixels = () => pdf('canvas').evaluate(canvas=>{
    const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    let dark = 0, yellow = 0
    for (let i=0;i<data.length;i+=4) {
      if (data[i]<90 && data[i+1]<90 && data[i+2]<90) dark++
      if (data[i]>235 && data[i+1]>212 && data[i+2]<194) yellow++
    }
    return {dark,yellow}
  })
  assert.ok((await pixels()).dark>30,'Le texte du PDF doit être visible')
  await pdf('page').fill('2')
  await pdf('page').press('Tab')
  await pdf('zoom').selectOption('1.5')
  await pdf('rotate').click()
  await pdf('comment').fill('Note page deux')
  await pdf('canvas').click({position:{x:120,y:110}})
  await pdf('list').getByText(/Note page deux/).first().waitFor()
  assert.deepEqual(await download(pdf('original')),original)
  const copy = await download(pdf('export'))
  assert.ok(copy.subarray(0,5).toString()==='%PDF-')
  assert.notDeepEqual(copy,original)
  assert.equal(copy.includes('ACTION_INTERDITE'),false)
  assert.equal((copy.toString('latin1').match(/\/Type\s*\/Page\b/g)??[]).length,2)
  assert.deepEqual(await download(pdf('original')),original)
  await file(copy)
  await pdf('status').getByText(/Page 1 sur 2/).waitFor()
  assert.equal((await pixels()).yellow,0)
  assert.equal(await pdf('list').locator('li').count(),0)
  await pdf('page').fill('2')
  await pdf('page').press('Tab')
  await pdf('status').getByText(/Page 2 sur 2/).waitFor()
  assert.ok((await pixels()).yellow>500,'Note attendue uniquement en page deux')
  await page.setViewportSize({width:375,height:810})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(failures,[])
  console.log('Chromium',browser.version(),'modèle riche, contenu inerte et copie PDF isolée OK')
} catch (error) {
  console.error(failures,await page.locator('#status').allTextContents(),
    await page.frameLocator('#pdf-frame').locator('#pdf-status').allTextContents())
  throw error
} finally { await browser.close() }
