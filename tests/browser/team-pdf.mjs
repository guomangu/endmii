import {createRequire} from "node:module"
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-pdf-'))
const kits=join(root,'kits')
const errors=[],frames=[],replies=[]
const profiles=new Map()
let service,browser
async function profile(id,width=1280){
  const page=await browser.newPage({viewport:{width,height:850}})
  profiles.set(id,page)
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
  await page.locator('#editor:visible,#pdf-frame:visible').first().waitFor()
  return page
}
const {jsPDF}=createRequire(new URL("../studio/package.json",import.meta.url))("jspdf")
const marker='TEXTE_PDF_PRIVE_825',note='Annotation privée 862'
const original=new jsPDF({unit:'pt',format:[300,400]})
original.text(marker,20,40)
const bytes=Buffer.from(original.output('arraybuffer'))
const other=Buffer.from(bytes)
assert(other.includes(marker))
other[other.indexOf(marker)]=65
const pdf=(page,id)=>page.frameLocator('#pdf-frame').locator('#pdf-'+id)
const state=(page,text)=>pdf(page,'team-status').filter({hasText:text}).waitFor()
async function open(page,buffer=bytes){
  await pdf(page,'file').setInputFiles({name:'source-privee.pdf',mimeType:'application/pdf',buffer})
  await pdf(page,'canvas').waitFor()
  assert.equal(await pdf(page,'canvas').evaluate(()=>self.origin),'null')
}
async function prepare(page,tool,x,y,u=x,v=y){
  await pdf(page,'tool').selectOption(tool)
  const canvas=pdf(page,'canvas')
  await canvas.waitFor()
  await canvas.evaluate(node=>node.scrollIntoView({block:'center',inline:'center'}))
  await canvas.hover({trial:true})
  const {width,height}=await canvas.evaluate(node=>({width:node.width,height:node.height}))
  const box=await canvas.boundingBox()
  const point=(px,py)=>{
    const left=box.x+px*box.width/width,top=box.y+py*box.height/height
    const viewport=page.viewportSize()
    assert(left>0 && left<viewport.width && top>0 && top<viewport.height,tool+' hors écran')
    return [left,top]
  }
  const start=point(x,y),end=point(u,v)
  await page.mouse.move(...start)
  assert(await canvas.evaluate(node=>node.matches(':hover')),tool+' hors du canevas')
  assert(await pdf(page,'tool').isEnabled())
  return async()=>{
    await page.mouse.down()
    if(tool!=='note')await page.mouse.move(...end,{steps:12})
    await page.mouse.up()
  }
}
async function verify(page){
  const list=pdf(page,'list')
  for(const text of [note,'Surlignage','Tracé libre'])await list.getByText(text,{exact:false}).waitFor()
  assert.equal(await list.locator('li').count(),3)
  const canvas=pdf(page,'canvas')
  await canvas.waitFor()
  const [red,yellow,blue]=await canvas.evaluate(node=>{
    const ctx=node.getContext('2d')
    return [[40,80],[100,200],[200,250]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data].slice(0,3))
  })
  assert.deepEqual(red,[178,64,17])
  assert(yellow[0]>245 && yellow[1]>220 && yellow[2]>140 && yellow[2]<165)
  assert.deepEqual(blue,[21,87,176])
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,b]=await Promise.all([profile('admin-1'),profile('alice-1'),profile('bob-1')])
  await admin.click('#pdf-start')
  await open(admin)
  await admin.click('#pdf-confirm')
  await Promise.all([open(a),open(b)])
  await Promise.all([admin,a,b].map(page=>state(page,/annotations synchronisées/)))
  await pdf(admin,'comment').fill(note)
  const gestures=await Promise.all([
    prepare(admin,'note',40,80),
    prepare(a,'highlight',60,180,140,220),
    prepare(b,'ink',150,250,250,250)
  ])
  await Promise.all(gestures.map(gesture=>gesture()))
  await Promise.all([admin,a,b].map(verify))
  const reader=await profile('reader-1')
  await open(reader,other)
  await state(reader,/Autre révision/)
  assert.equal(await pdf(reader,'list').locator('li').count(),0)
  assert(await pdf(reader,'tool').isDisabled())
  await pdf(reader,'lock').click()
  await open(reader)
  await state(reader,/lecture seule/)
  await verify(reader)
  assert(await pdf(reader,'comment').isDisabled())
  assert(await pdf(reader,'tool').isDisabled())
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  if(await b.isVisible('#pdf-frame'))await state(b,/lecture seule/)
  const fresh=await profile('alice-2')
  await open(fresh)
  await verify(fresh)
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  assert(frames.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [marker,note,'source-privee.pdf','%PDF-',bytes.toString('base64').slice(0,64),'PRIVATE KEY'])
      assert(!body.includes(secret))
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'PDF partagé, trois gestes, contrôle de révision, droits et reprise OK')
}catch(error){
  for(const [id,page] of profiles){
    const info=await Promise.all(['status','team-status'].map(name=>pdf(page,name).allTextContents().catch(()=>[])))
    console.error(id,{status:info[0],team:info[1],count:await pdf(page,'list').locator('li').count().catch(()=>null)})
  }
  throw error
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
