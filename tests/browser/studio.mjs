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
async function newPage(){
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>failures.push(error.message))
  page.on('dialog',async dialog=>{ failures.push(dialog.message()); await dialog.dismiss() })
  return page
}
let page = await newPage()
const base = 'https://studio.invalid'
await context.route('**/*',async route=>{
  const {origin,pathname} = new URL(route.request().url())
  if (origin!==base || !/^\/(index\.html|pdf\.html|studio\.css|(studio|viewer)\.bundle\.js)$/.test(pathname)) {
    if (pathname!=='/favicon.ico') failures.push('Requête bloquée '+pathname)
    return route.abort()
  }
  await route.fulfill({path:new URL('../studio'+pathname,import.meta.url).pathname})
})
async function download(button,name) {
  const [file] = await Promise.all([page.waitForEvent('download'),button.click()])
  if(name) assert.equal(file.suggestedFilename(),name)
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
  const pdf = id=>page.frameLocator('#pdf-frame').locator('#pdf-'+id)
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
  await pdf('tool').selectOption('note')
  await pdf('comment').fill('Note page deux')
  await pdf('canvas').click({position:{x:120,y:110}})
  await pdf('list').getByText(/Note page deux/).first().waitFor()
  assert.deepEqual(await download(pdf('original')),original)
  const pin = async(x,y)=>{
    const rgb=await pdf('canvas').evaluate((canvas,[x,y])=>
      [...canvas.getContext('2d').getImageData(x,y,1,1).data].slice(0,3),[x,y])
    assert.deepEqual(rgb,[178,64,17], 'Repère attendu en '+x+','+y)
  }
  await pin(120,110)
  const drag=async(tool,x,y,endX,endY,cancel=false)=>{
    await pdf('tool').selectOption(tool)
    const canvas=pdf('canvas')
    await canvas.evaluate(node=>node.scrollIntoView({block:'center',inline:'center'}))
    const box=await canvas.boundingBox()
    await page.mouse.move(box.x+x,box.y+y)
    await page.mouse.down()
    await page.mouse.move(box.x+endX,box.y+endY,{steps:12})
    if(cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const pixel=(x,y)=>pdf('canvas').evaluate((canvas,[x,y])=>
    [...canvas.getContext('2d').getImageData(x,y,1,1).data].slice(0,3),[x,y])
  // The two centres in the unrotated document are (150,200) and (200,200).
  const shapes=async(scale,rotated=false,jpeg=false)=>{
    const [r,g,b]=await pixel((rotated?200:150)*scale,(rotated?150:200)*scale)
    assert.ok(r>235 && g>220 && b>125 && b<180,'Surlignage absent '+[r,g,b])
    const ink=await pixel(200*scale,200*scale)
    // Rasterisation and JPEG chroma subsampling soften thin strokes on export.
    if(jpeg) assert.ok(ink[2]>110 && ink[2]-ink[0]>50 && ink[1]<165,'Encre absente '+ink)
    else assert.deepEqual(ink,[21,87,176])
  }
  await drag('highlight',270,210,330,240,true)
  await pdf('status').getByText(/Geste annulé/).waitFor()
  assert.equal(await pdf('list').locator('li').count(),1)
  assert.deepEqual(await pixel(300,225),[255,255,255])
  await drag('highlight',270,210,330,240)
  await drag('ink',300,270,300,330)
  await shapes(1.5,true)
  await pdf('undo').click()
  await pdf('status').getByText(/Dernier ajout annulé/).waitFor()
  assert.equal(await pdf('list').locator('li').count(),2)
  assert.deepEqual(await pixel(300,300),[255,255,255])
  await drag('ink',300,270,300,330)
  await shapes(1.5,true)
  const password='Annotations fictives 756'
  await pdf('password').fill(password)
  const archive=await download(pdf('save'),'annotations.guuu')
  assert.equal(await pdf('password').inputValue(),'')
  for(const value of [password,'Note page deux','%PDF-','ACTION_INTERDITE']) assert(!archive.includes(value))
  // Same geometry and length, different revision.
  const other=Buffer.from(original)
  const offset=other.indexOf('ACTION_INTERDITE')
  assert(offset>=0)
  other[offset]=66
  await file(other)
  await pdf('status').getByText(/Remplacement refusé/).waitFor()
  await pin(120,110)
  assert.deepEqual(await download(pdf('original')),original)
  await page.close()
  page=await newPage()
  await page.goto(base+'/index.html')
  await page.click('#pdf-tab')
  const restore=async(buffer,secret,success=false)=>{
    await pdf('archive').setInputFiles({name:'annotations.guuu',mimeType:'application/octet-stream',buffer})
    await pdf('password').fill(secret)
    await pdf('restore').click()
    await pdf('status').getByText(success?/Annotations restaurées/:/Restauration refusée/).waitFor()
    assert.equal(await pdf('password').inputValue(),'')
    assert.equal(await pdf('archive').inputValue(),'')
  }
  await file(other)
  await pdf('status').getByText(/Page 1 sur 2/).waitFor()
  await restore(archive,password)
  assert.deepEqual(await download(pdf('original')),other)
  await file(original)
  await pdf('status').getByText(/Page 1 sur 2/).waitFor()
  await restore(archive,'Mauvais secret 004')
  const damaged=Buffer.from(archive)
  damaged[Math.floor(damaged.length/2)]^=1
  await restore(damaged,password)
  assert.equal(await pdf('list').locator('li').count(),0)
  await restore(archive,password,true)
  assert.equal(await pdf('page').inputValue(),'2')
  const entries=await pdf('list').locator('li').allTextContents()
  assert.equal(entries.length,3)
  assert.deepEqual(entries.slice(0,2),['Page 2 · Note page deux','Page 2 · Surlignage rectangulaire'])
  assert.match(entries[2],/^Page 2 · Tracé libre/)
  assert(await pdf('undo').isDisabled())
  await shapes(1)
  // At 90° and scale 1.5, (120,110) maps to PDF point (73.33,80).
  await pin(73,320)
  await restore(damaged,password)
  await pin(73,320)
  await pdf('zoom').selectOption('2')
  await pdf('status').getByText(/Page 2 sur 2 · 0°/).waitFor()
  await pin(147,640)
  await shapes(2)
  await pdf('rotate').click()
  await pdf('status').getByText(/Page 2 sur 2 · 90°/).waitFor()
  await pin(160,147)
  await shapes(2,true)
  const copy = await download(pdf('export'))
  assert.ok(copy.subarray(0,5).toString()==='%PDF-')
  assert.notDeepEqual(copy,original)
  assert.equal(copy.includes('ACTION_INTERDITE'),false)
  assert.equal((copy.toString('latin1').match(/\/Type\s*\/Page\b/g)??[]).length,2)
  assert.deepEqual(await download(pdf('original')),original)
  await pdf('password').fill(password)
  await pdf('lock').click()
  await pdf('status').getByText(/verrouillé/).waitFor()
  assert.equal(await pdf('password').inputValue(),'')
  assert.equal(await pdf('list').locator('li').count(),0)
  assert(await pdf('original').isDisabled())
  await file(copy)
  await pdf('status').getByText(/Page 1 sur 2/).waitFor()
  assert.equal((await pixels()).yellow,0)
  assert.equal(await pdf('list').locator('li').count(),0)
  await pdf('page').fill('2')
  await pdf('page').press('Tab')
  await pdf('status').getByText(/Page 2 sur 2/).waitFor()
  assert.ok((await pixels()).yellow>500,'Note attendue uniquement en page deux')
  await shapes(1,false,true)
  const red=await pixel(73,320)
  assert.ok(red[0]-red[1]>50,'Repère absent de la copie')
  await page.setViewportSize({width:375,height:810})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(failures,[])
  console.log('Chromium',browser.version(),'modèle riche, contenu inerte et copie PDF isolée OK')
} catch (error) {
  console.error(failures,await page.locator('#status').allTextContents(),
    await page.frameLocator('#pdf-frame').locator('#pdf-status').allTextContents())
  throw error
} finally { await browser.close() }
