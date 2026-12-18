import {openSettings} from './settings-helper.mjs'
import {desktopAction} from "./desktop-action-browser.mjs"
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {decodeAccessFile} from '../access-file.js'
import {parseDirectShare} from '../link-origin.js'
import {randomId} from '../crypto.js'
import {bucket,objects,unexpected} from './mock-s3.mjs'

const app='https://app.example.org/portable/',web='https://share.example.org/'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'example-access',secretKey:randomId(),password:randomId()}
const phrase=randomId(),name='note.txt',content=Buffer.from('Document partagé')
const manifests=new Map(),publishedPaths=new Set()
let phase='initialisation',manifest,key,reads=0,downloads=0,attempts=0
async function intercept(route,guest){
  const req=route.request(),url=new URL(req.url()),method=req.method()
  if(method==='GET' && req.url().startsWith(app)){
    const file=req.url().slice(app.length)||'index.html'
    assert.match(file,/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/)
    const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
    return route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../'+file,import.meta.url))})
  }
  // No GUUU API, link website, or other network endpoint.
  assert.equal(url.origin,fields.url)
  const reply=(status,body='')=>route.fulfill({status,body,headers:{
    'access-control-allow-origin':new URL(app).origin,'access-control-expose-headers':'ETag',etag:'"fixture"'}})
  if(guest || url.searchParams.has('X-Amz-Signature')){
    assert.equal(method,'GET')
    assert.ok(!req.headers().authorization && !req.headers().referer && !req.headers().cookie)
    assert.match(url.searchParams.get('X-Amz-Signature'),/^[a-f0-9]{64}$/)
    if(publishedPaths.has(url.pathname)){
      reads++
      return manifests.has(url.pathname)?reply(200,manifests.get(url.pathname)):reply(404)
    }
    assert.ok(url.pathname.includes('/data/'))
    downloads++
  }else if(url.pathname.includes('/shares/')){
    assert.match(url.pathname,/^\/guuu-portable-v1\/[a-f0-9]{64}\/shares\/[a-f0-9]{64}\/manifest$/)
    assert.ok(req.headers().authorization)
    if(method==='PUT'){
      assert.ok(!publishedPaths.has(url.pathname))
      assert.equal(req.headers()['if-none-match'],'*')
      key=url.pathname
      manifest=req.postDataBuffer()
      publishedPaths.add(key)
      manifests.set(key,manifest)
      for(const value of [phrase,fields.password,fields.secretKey,name,'Archives']) assert.ok(!manifest.includes(value))
      return reply(200)
    }
    assert.equal(method,'DELETE')
    assert.equal(url.pathname,key)
    assert.equal(req.headers()['if-match'],'"fixture"')
    if(++attempts===1) return reply(412)
    manifests.delete(key)
    manifest=null
    return reply(204)
  }else if(url.searchParams.get('max-keys')==='1'){
    return reply(403,'<Error><Code>AccessDenied</Code></Error>')
  }
  return bucket(route,fields.url,objects)
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(guest){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:guest?390:1440,height:840}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('script'))
  await page.route('**/*',route=>intercept(route,guest).catch(()=>{unexpected.push('requête');return route.abort()}))
  await page.goto(app)
  return page
}
async function file(page,button){
  const download=page.waitForEvent('download')
  await page.click(button)
  const result=await download
  return {name:result.suggestedFilename(),data:await readFile(await result.path())}
}
try{
  const owner=await device(false),guest=await device(true)
  await owner.click('#link-origin-access')
  await owner.fill('#link-origin',web)
  assert.ok(await owner.isHidden('#link-relay'))
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  phase='kit local'
  await owner.click('#kit-manager > summary')
  const kit={bucket:'demo',user:'titulaire',url:fields.url,accessKey:randomId(),secretKey:randomId(),phrase,confirm:phrase}
  for(const [id,value] of Object.entries(kit)) await owner.fill('#kit-'+id,value)
  await owner.check('#kit-consent')
  const account=await file(owner,'#kit-create')
  assert.match(account.name,/\.guuuaccount$/)
  assert.ok(!account.data.includes(kit.secretKey))
  await owner.click('#kit-manager > summary')
  async function connect(){
    for(const [id,value] of Object.entries(fields)) await owner.fill('#'+id,value)
    await owner.click('#connect')
  }
  phase='création du compte'
  await owner.selectOption('#mode','create')
  await connect()
  await owner.check('#ack')
  await owner.click('#continue')
  phase='partage de dossier'
  await owner.click('#import-toggle')
  await owner.click('#mkdir')
  await owner.fill('#folder-name','Archives')
  await owner.click('#new-folder .primary')
  await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
  if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
  const chooser=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await chooser).setFiles({name,mimeType:'text/plain',buffer:content})
  await owner.locator('.entry').filter({hasText:name}).waitFor()
  await owner.click('#crumbs button')
  await openSettings(owner,'shares')
  await owner.click('#share-controls > summary')
  assert.equal(await owner.locator('#share-form,#share-output,#invitation-link,#share-invitation').count(),0)
  await owner.click('#share-temporary')
  assert.equal(await owner.getAttribute('#nav-files','aria-current'),'page')
  assert.equal(await owner.getAttribute('#select-files','aria-pressed'),'true')
  await owner.check('.select-entry')
  await owner.click('#share-selection')
  assert.ok(!await owner.isChecked('#link-relay-mode'))
  assert.ok(await owner.isDisabled('#link-ttl option[value=permanent]'))
  await owner.selectOption('#link-ttl','custom')
  await owner.fill('#link-custom','75')
  await owner.fill('#link-phrase',phrase)
  await owner.click('#link-create')
  await owner.waitForSelector('#link-qr')
  const link=await owner.inputValue('#link-url')
  assert.ok(manifest && link.startsWith(web+'#link=s3.'))
  assert.ok(!link.includes(fields.secretKey) && !link.includes(phrase))
  phase='équivalence lien, fichier et QR'
  async function equivalent(url,issued,history){
    const {id,descriptor}=await parseDirectShare(new URL(url).hash,web)
    assert.ok(key.endsWith('/shares/'+id+'/manifest'))
    const access=await file(owner,'#link-file')
    assert.match(access.name,/\.guuu$/)
    for(const secret of [fields.password,fields.secretKey,phrase]) assert.ok(!access.data.includes(secret))
    assert.ok(await decodeAccessFile(new Blob([access.data]))===url)
    assert.ok(await owner.locator('#link-qr').evaluate(async(canvas,url)=>{
      const {drawQR}=await import('./qr.js')
      const expected=document.createElement('canvas')
      drawQR(expected,url)
      return expected.toDataURL()===canvas.toDataURL()
    },url))
    assert.equal(await owner.inputValue('#link-list'),id)
    assert.equal(await owner.locator('#link-list option').count(),history)
    assert.equal(publishedPaths.size,issued)
    return {access,descriptor,id}
  }
  const {access,descriptor}=await equivalent(link,1,1)
  assert.equal(descriptor.ttl,75*60)
  await owner.click('#link-close')
  phase='ajout après partage'
  if(await owner.getAttribute('#select-files','aria-pressed')==='true') await owner.click('#select-files')
  await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
  if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
  const later=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await later).setFiles({name:'après.txt',mimeType:'text/plain',buffer:Buffer.from('Privé')})
  await owner.locator('.entry').filter({hasText:'après.txt'}).waitFor()
  async function paste(allow){
    await guest.fill('#paste-link-url',link)
    let verified=false
    guest.once('dialog',d=>{
      verified=d.message().includes(fields.url)
      return allow?d.accept():d.dismiss()
    })
    await guest.click('#paste-link-open')
    assert.ok(verified)
  }
  phase='bouton bureau'
  await desktopAction(browser,web,link,'guest',fields.url)
  phase='accès invité'
  await guest.click('#open-link-access')
  await paste(false)
  await paste(true)
  await guest.waitForSelector('#guest-phrase')
  assert.equal(reads,0)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.locator('.guest-folder').filter({hasText:'Archives'}).click()
  assert.equal(reads,1)
  assert.equal(downloads,0)
  const result=await file(guest,'.guest-download')
  assert.equal(result.name,name)
  assert.deepEqual(result.data,content)
  assert.equal(downloads,1)
  await guest.click('#guest-close')
  phase='import sur un compte actif'
  await openSettings(owner,'shares')
  await owner.click('#open-link-drive')
  await owner.setInputFiles('#paste-link-file',{name:access.name,mimeType:'application/octet-stream',buffer:access.data})
  await owner.locator('#paste-preview').filter({hasText:fields.url}).waitFor()
  assert.ok(await owner.inputValue('#paste-link-url')===link)
  assert.equal(reads,1)
  owner.once('dialog',d=>d.message().includes(fields.url)?d.accept():d.dismiss())
  await owner.click('#paste-link-open')
  await owner.fill('#guest-phrase',phrase)
  await owner.click('#guest-open')
  await owner.locator('.guest-folder').filter({hasText:'Archives'}).click()
  await owner.locator('#guest-files').filter({hasText:name}).waitFor()
  assert.equal(await owner.locator('.guest-download').count(),1)
  assert.ok(!(await owner.innerText('#guest-files')).includes('après.txt'))
  assert.equal(reads,2)
  await owner.click('#guest-close')
  if(await owner.isHidden('#drive .workspace')) await owner.click('#nav-files')
  await owner.locator('#drive .entry').filter({hasText:'après.txt'}).waitFor()
  phase='historique et révocation'
  await owner.reload()
  await connect()
  await openSettings(owner,'shares')
  await owner.click('#manage-links')
  await owner.waitForSelector('#link-file')
  assert.ok(await owner.inputValue('#link-url')===link)
  assert.ok(await owner.isHidden('#link-update') && await owner.isHidden('#link-renew'))
  const expiry=await owner.evaluate(end=>new Date(end).toLocaleString('fr-FR'),descriptor.issued+descriptor.ttl*1000)
  for(const expected of ['non confirmée','Lien révoqué']){
    let warned=false
    owner.once('dialog',d=>{
      warned=d.message().includes(expiry) && d.message().includes('autorisations S3')
      return d.accept()
    })
    await owner.click('#link-revoke')
    await owner.locator('#link-status').filter({hasText:expected}).waitFor()
    assert.ok(warned)
    if(attempts===1) assert.ok(manifest && await owner.inputValue('#link-url')===link)
  }
  assert.ok(!manifest && attempts===2)
  assert.ok((await owner.innerText('#link-status')).includes(expiry))
  await guest.click('#open-link-access')
  await paste(true)
  await guest.fill('#guest-phrase',phrase)
  await guest.click('#guest-open')
  await guest.waitForSelector('#guest-status:not(:empty)')
  await guest.waitForFunction(()=>!document.querySelector('#guest-status').textContent.includes('Ouverture'))
  assert.equal(reads,3)
  assert.ok(await guest.isHidden('#guest-library'))
  assert.equal(downloads,1)
  phase='retrait local sans révocation'
  await owner.click('#link-close')
  await owner.click('#nav-files')
  await owner.click('#select-files')
  await owner.check('.select-entry')
  await owner.click('#share-selection')
  await owner.click('#link-create')
  await owner.waitForSelector('#link-qr')
  const second=await owner.inputValue('#link-url')
  assert.ok(second!==link && manifest)
  const published=manifest
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-forget')
  await owner.locator('#link-status').filter({hasText:'Aucune révocation demandée'}).waitFor()
  assert.equal(await owner.locator('#link-list option').count(),0)
  assert.ok(manifest===published && attempts===2)
  phase='fichier seul et sélection de deux fichiers'
  await owner.click('#link-close')
  await owner.click('#select-files')
  await owner.locator('.entry .open').filter({hasText:'Archives'}).click()
  await owner.click('#select-files')
  const history=new Map()
  for(const [index,filename] of [name,'après.txt'].entries()){
    await owner.locator('.entry').filter({hasText:filename}).locator('.select-entry').check()
    await owner.click('#share-selection')
    assert.match(await owner.innerText('#link-summary'),index===0?/\b1 fichier\b/:/\b2 fichiers\b/)
    assert.ok(!await owner.isChecked('#link-relay-mode'))
    await owner.selectOption('#link-ttl','3600')
    await owner.fill('#link-phrase',phrase)
    await owner.click('#link-create')
    await owner.waitForSelector('#link-qr')
    const url=await owner.inputValue('#link-url')
    const current=await equivalent(url,3+index,1+index)
    assert.equal(current.descriptor.ttl,3600)
    history.set(current.id,url)
    await owner.click('#link-close')
  }
  assert.equal(history.size,2)
  assert.equal(manifests.size,3)
  assert.equal(attempts,2)
  await openSettings(owner,'shares')
  await owner.click('#manage-links')
  await owner.waitForSelector('#link-file')
  assert.equal(await owner.locator('#link-list option').count(),2)
  const reader=await device(true)
  let count=0
  for(const [id,url] of history){
    await owner.selectOption('#link-list',id)
    assert.ok(await owner.inputValue('#link-url')===url)
    await reader.click('#open-link-access')
    await reader.fill('#paste-link-url',url)
    reader.once('dialog',d=>d.message().includes(fields.url)?d.accept():d.dismiss())
    await reader.click('#paste-link-open')
    await reader.fill('#guest-phrase',phrase)
    await reader.click('#guest-open')
    await reader.waitForSelector('#guest-library')
    await reader.fill('#guest-search','.txt')
    assert.equal(await reader.locator('.guest-download').count(),++count)
    const shown=await reader.innerText('#guest-files')
    assert.ok(shown.includes(name))
    assert.equal(shown.includes('après.txt'),count===2)
    assert.ok(await reader.isHidden('#drive'))
    await reader.click('#guest-close')
  }
  assert.equal(publishedPaths.size,4)
  assert.equal(reads,5)
  assert.equal(downloads,1)
  assert.deepEqual(unexpected,[])
  console.log('S3 direct simulé OK · kit, partage figé, accord, téléchargement, échéance, révocation et retrait local')
}catch{throw Error('Échec du partage S3 simulé · '+phase)}
finally{await browser.close()}
