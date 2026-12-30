import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const lab=await startSyncLab()
const browser=await chromium.launch()
const password='profil fictif de test',secret='archive séparée fictive'
const title="Guide local",url="https://guide.invalid/notice",alt="Illustration <script> privée"
const errors=[]
const status=(page,text)=>page.locator('#status').filter({hasText:text}).waitFor()
const rich=page=>page.locator('#rich-editor')
async function login(page,pass=password){
  await page.fill('#password',pass)
  await page.click('#unlock')
  await page.locator('#workspace').waitFor()
}
async function open(context,standalone=false){
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  if(standalone)await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url())
    if(origin!=='https://documents.invalid'||!/^\/(documents\/[a-z.-]+\.(html|js|css)|(crypto|argon2)\.js)$/.test(pathname))
      return route.abort()
    return route.fulfill({path:new URL('../../portable'+pathname,import.meta.url).pathname})
  })
  await page.goto(standalone?'https://documents.invalid/documents/index.html':lab.url)
  await login(page,standalone?'profil autonome fictif':password)
  return page
}
async function select(page){
  await page.locator('#list button').filter({hasText:title}).click()
  await rich(page).waitFor()
}
async function download(page,selector){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click(selector)])
  return readFile(await file.path())
}
async function jpeg(page){
  const image=await page.evaluate(()=>{
    const c=document.createElement('canvas')
    c.width=12
    c.height=9
    return c.toDataURL('image/jpeg').split(',')[1]
  })
  const bytes=Buffer.from(image,'base64')
  const comment=Buffer.from('JPEG metadata sentinel')
  return Buffer.concat([bytes.subarray(0,2),Buffer.from([255,254,0,comment.length+2]),comment,bytes.subarray(2)])
}
async function verify(page){
  assert.equal(await page.textContent('.rich-address'),url)
  assert.equal(await page.getAttribute('.rich-image','alt'),alt)
  assert.deepEqual(await page.locator('.rich-image').evaluate(async img=>{
    await img.decode()
    return [img.naturalWidth,img.naturalHeight]
  }),[12,9])
}
try{
  const context=await browser.newContext()
  const requests=[]
  await context.route('https://guide.invalid/**',route=>{
    requests.push(route.request())
    return route.fulfill({contentType:'text/html',body:'Guide fictif'})
  })
  const a=await open(context)
  await a.click('#new-rich')
  await a.fill('#name',title)
  await a.fill('.rich-title',title)
  await a.click('.rich-add-link')
  await a.fill('.rich-link-label','Guide <script>')
  for(const invalid of ['javascript:alert(1)','https://user:secret@guide.invalid/']){
    await a.fill('.rich-link-url',invalid)
    await a.click('.rich-link-confirm')
    await a.locator('.rich-error',{hasText:'Adresse refusée'}).waitFor()
    assert.equal(await a.locator('.rich-link-open').count(),0)
  }
  await a.fill('.rich-link-url',url)
  await a.click('.rich-link-confirm')
  await a.click('.rich-add-image')
  await a.setInputFiles('.rich-image-file',{name:'image.svg',mimeType:'image/svg+xml',
    buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')})
  await a.locator('.rich-error',{hasText:'Image refusée'}).waitFor()
  assert(await a.isDisabled('.rich-image-confirm'))
  await a.setInputFiles('.rich-image-file',{name:'image.jpg',mimeType:'image/jpeg',buffer:await jpeg(a)})
  await a.locator('.rich-image-preview').waitFor()
  await a.click('.rich-image-confirm')
  await a.locator('.rich-error',{hasText:'Saisissez'}).waitFor()
  await a.fill('.rich-image-alt',alt)
  await a.click('.rich-image-confirm')
  await verify(a)
  await status(a,'Brouillon enregistré')
  await a.click('#create')
  await status(a,'Note créée')
  const doc=JSON.parse(await download(a,'#download'))
  assert.equal(doc.v,2)
  const image=doc.blocks.find(b=>b.type==='image')
  const png=Buffer.from(image.data,'base64')
  assert.equal(png.toString('ascii',1,4),'PNG')
  assert(!png.includes('JPEG metadata sentinel'))
  const html=(await download(a,'.rich-export')).toString()
  assert.doesNotMatch(html,/<script|<a\b|href=/i)
  assert(html.includes(url)&&html.includes('data:image/png;base64,'+image.data))
  assert(html.includes('&lt;script&gt;'))
  const dialogs=[]
  a.on('dialog',d=>{
    dialogs.push(d.message())
    return dialogs.length===1?d.dismiss():d.accept()
  })
  await a.click('.rich-link-open')
  assert(dialogs[0].includes(url))
  assert.equal(requests.length,0)
  assert.equal(context.pages().length,1)
  const [popup]=await Promise.all([context.waitForEvent('page',{timeout:12000}),a.click('.rich-link-open')])
  await popup.waitForURL(url)
  assert(dialogs[1].includes(url))
  assert.equal(requests.length,1)
  assert.equal(requests[0].headers().referer,undefined)
  assert(await popup.evaluate(()=>window.opener===null&&!document.referrer))
  await popup.close()
  if(!await a.isVisible('#archivePassword'))await a.click('summary')
  await a.fill('#archivePassword',secret)
  const bytes=await download(a,'#backup')
  for(const marker of [url,alt,image.data])assert(!bytes.includes(marker))
  await a.click('#lock')
  await a.locator('#password').waitFor()
  assert.equal(await a.locator('#rich-editor img,#rich-editor .rich-address').count(),0)
  await context.close()
  await lab.close()

  const dest=await open(await browser.newContext(),true)
  dest.on('dialog',d=>d.accept())
  await dest.click('summary')
  await dest.fill('#archivePassword',secret)
  await dest.setInputFiles('#archiveFile',{name:'archive.guuu',mimeType:'application/octet-stream',buffer:bytes})
  await status(dest,'Archive restaurée')
  await select(dest)
  await verify(dest)
  await dest.click('.rich-add-heading')
  await dest.fill('.rich-heading','Révision autonome')
  await dest.click('#save')
  await status(dest,'Version enregistrée')
  await verify(dest)
  assert.deepEqual(errors,[])
  console.log('Médias riches, refus, sortie confirmée, exports, verrouillage et restauration autonome OK')
}finally{
  await browser.close()
  await lab.close()
}
