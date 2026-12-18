import {manualWeb} from './validated-consent.mjs'
import {openSettings} from './settings-helper.mjs'
import {desktopAction} from "./desktop-action-browser.mjs"
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium,firefox} from '../../tests/browser/node_modules/playwright/index.mjs'
import {decodeAccessFile} from '../access-file.js'
import {parseDirectShare,parseLink,accessCode,launchUrl} from '../link-origin.js'
import {randomId} from '../crypto.js'
import {bucket,objects,unexpected} from './mock-s3.mjs'

const autonomous=process.argv.includes('--code-only')
const app='https://app.example.org/portable/',web=autonomous?'':'https://share.example.org/'
const other='https://b.example.org:8443/s/'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'example-access',secretKey:randomId(),password:randomId()}
const phrase=randomId(),name='note.txt',content=Buffer.from('Document partagé')
const manifests=new Map(),publishedPaths=new Set()
let external=0,phase='initialisation',manifest,key,reads=0,downloads=0,attempts=0
async function intercept(route,guest){
  const req=route.request(),url=new URL(req.url()),method=req.method()
  const client=guest?other:app
  if(method==='GET' && req.url().startsWith(client)){
    const file=req.url().slice(client.length)||'index.html'
    assert.match(file,/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/)
    const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
    return route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../'+file,import.meta.url))})
  }
  // No GUUU API, link website, or other network endpoint.
  external++
  assert.equal(url.origin,fields.url)
  const reply=(status,body='')=>route.fulfill({status,body,headers:{
    'access-control-allow-origin':new URL(client).origin,'access-control-expose-headers':'ETag',etag:'"fixture"'}})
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
    if(method==='GET') return manifests.has(url.pathname)?reply(200,manifests.get(url.pathname)):reply(404)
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
const browser=process.argv.includes('--firefox') ? await firefox.launch() : await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(guest){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:guest?390:1440,height:840}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('script'))
  await page.route('**/*',route=>intercept(route,guest).catch(()=>{unexpected.push('requête');return route.abort()}))
  await page.goto(guest?other:app)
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
  assert.ok(manifest && link.startsWith(autonomous?'GUUU2.':web+'#link=s3.'))
  assert.ok(!link.includes(fields.secretKey) && !link.includes(phrase))
  phase='équivalence lien, fichier et QR'
  async function equivalent(url,issued,history){
    const {fragment,webBase}=parseLink(url)
    assert.equal(webBase,web||null)
    const {id,descriptor}=await parseDirectShare(fragment,webBase)
    assert.ok(key.endsWith('/shares/'+id+'/manifest'))
    const access=await file(owner,'#link-file')
    assert.match(access.name,/\.guuu$/)
    for(const secret of [fields.password,fields.secretKey,phrase]) assert.ok(!access.data.includes(secret))
    assert.ok(await decodeAccessFile(new Blob([access.data]))===url)
    assert.ok(await owner.locator('#link-qr').evaluate(async(canvas,url)=>{
      const {drawQR}=await import('./qr.js')
      const expected=document.createElement('canvas')
      drawQR(expected,(await import('./link-origin.js')).accessCode(url))
      return expected.toDataURL()===canvas.toDataURL()
    },url))
    assert.equal(await owner.inputValue('#link-list'),id)
    assert.equal(await owner.locator('#link-list option').count(),history)
    assert.equal(publishedPaths.size,issued)
    return {access,descriptor,id}
  }
  const {access,descriptor}=await equivalent(link,1,1)
  assert.equal(descriptor.ttl,75*60)
  await owner.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,
    value:{writeText:async text=>{window.copied=text}}}))
  await owner.click('#link-code')
  const copied=await owner.evaluate(()=>window.copied)
  assert.ok(copied===accessCode(link))
  assert.equal(await owner.isHidden('#link-copy'),autonomous)
  assert.equal(await owner.isHidden('#link-web'),autonomous)
  if(!autonomous){
    await owner.click('#link-web')
    assert.ok((await owner.evaluate(()=>window.copied))===launchUrl(link,web))
  }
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
    await guest.fill('#paste-link-url',allow?copied:launchUrl(copied,other))
    const pending=guest.waitForEvent('dialog')
    const click=guest.click('#paste-link-open')
    const dialog=await pending
    const verified=dialog.message().includes(fields.url)
    await (allow?dialog.accept():dialog.dismiss())
    await click
    assert.ok(verified)
  }
  phase='bouton bureau'
  if(!autonomous) await desktopAction(browser,web,link,'guest',fields.url)
  const pageLink=await device(true)
  const consent=pageLink.waitForEvent('dialog')
  await pageLink.evaluate(value=>{location.hash=value},'#code='+copied)
  const dialog=await consent
  assert.ok(dialog.message().includes(fields.url))
  await dialog.dismiss()
  assert.equal(pageLink.url(),other)
  await pageLink.close()
  assert.equal(reads,0)
  phase='accès invité'
  await guest.click('#open-link-access')
  phase='collage invalide sans requête externe'
  const beforePaste=external
  await guest.fill('#paste-link-url','GUUU_PRIVATE_CANARY_invalid')
  const invalid='Lien GUUU invalide. Copiez le lien HTTPS complet avec son adresse d’origine ou demandez un nouveau code.'
  await guest.locator('#paste-preview').filter({hasText:invalid}).waitFor()
  assert.equal(await guest.innerText('#paste-preview'),invalid)
  await guest.click('#paste-link-open')
  await guest.locator('#paste-link-status').filter({hasText:invalid}).waitFor()
  assert.equal(await guest.innerText('#paste-link-status'),invalid)
  assert.equal(await guest.inputValue('#paste-link-url'),'')
  assert.equal(external,beforePaste)
  phase='accord invité'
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
  await owner.click('#link-check')
  await owner.locator('#link-status').filter({hasText:'Manifeste identique'}).waitFor()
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
  phase='copie manuelle et remasquage'
  await owner.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,
    value:{writeText:async()=>{throw new DOMException('Denied','NotAllowedError')}}}))
  for(const reason of ['blur','copy','hidden','timeout']){
    await owner.click(autonomous?'#link-code':'#link-copy')
    await owner.waitForSelector('#link-url[type=text]')
    assert.ok(await owner.locator('#link-url').evaluate(el=>el===document.activeElement &&
      el.selectionStart===0 && el.selectionEnd===el.value.length && el.value.length>0))
    if(reason==='blur') await owner.focus('#link-close')
    if(reason==='copy') await owner.dispatchEvent('#link-url','copy')
    if(reason==='hidden') await owner.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true})
      try{document.dispatchEvent(new Event('visibilitychange'))}
      finally{delete document.hidden}
    })
    await owner.waitForSelector('#link-url[type=password]',{timeout:reason==='timeout'?18000:3000})
  }
  await owner.evaluate(()=>{delete navigator.clipboard})
  await owner.click('#link-close')
  await owner.click('#nav-files')
  if(await owner.getAttribute('#select-files','aria-pressed')==='true') await owner.click('#select-files')
  phase='liste de lecture non alphabétique'
  const tracks=['Zulu.wav','Alpha.wav','Bonus.wav']
  const list='Concert'
  if(!await owner.isVisible('#upload-files')) await owner.click('#import-toggle')
  const choose=owner.waitForEvent('filechooser')
  await owner.click('#upload-files')
  await (await choose).setFiles(tracks.map((name,i)=>({name,mimeType:'audio/wav',buffer:tone(i)})))
  const row=filename=>owner.locator('#entries .entry').filter({hasText:filename})
  await row(tracks[2]).waitFor()
  async function addTrack(index){
    const entry=row(tracks[index])
    if(!await entry.locator('.playlist-add').isVisible()) await entry.locator('.more').click()
    await entry.locator('.playlist-add').click()
    if(index===0) await owner.fill('#playlist-name',list)
    else await owner.selectOption('#playlist-select',list)
    await owner.click('#playlist-save')
    await owner.waitForFunction(()=>document.querySelector('#status').textContent==='Fichier ajouté à la liste.')
  }
  async function openPlaylist(){
    await owner.click('#nav-media')
    if(!await owner.locator('.lists').evaluate(el=>el.open)) await owner.click('.lists > summary')
    await owner.locator('#playlists').getByRole('button',{name:list,exact:true}).click()
  }
  await addTrack(0)
  await addTrack(1)
  await openPlaylist()
  await owner.click('#share-playlist')
  assert.match(await owner.innerText('#link-summary'),/2 fichiers/)
  await owner.fill('#link-phrase',phrase)
  await owner.click('#link-create')
  await owner.waitForSelector('#link-qr')
  const playlistURL=await owner.inputValue('#link-url')
  await equivalent(playlistURL,5,3)
  await owner.click('#link-close')
  await owner.click('#nav-files')
  await addTrack(2)
  await openPlaylist()
  await row(tracks[2]).waitFor()
  phase='lecture invitée de la liste figée'
  await reader.click('#open-link-access')
  await reader.fill('#paste-link-url',playlistURL)
  reader.once('dialog',d=>d.message().includes(fields.url)?d.accept():d.dismiss())
  await reader.click('#paste-link-open')
  await reader.fill('#guest-phrase',phrase)
  await reader.click('#guest-open')
  await reader.waitForSelector('#guest-library')
  const shownTracks=()=>reader.locator('#guest-files li > span').evaluateAll(nodes=>nodes.map(el=>el.firstChild.textContent))
  assert.equal(await reader.inputValue('#guest-sort'),'shared')
  assert.deepEqual(await shownTracks(),tracks.slice(0,2))
  await reader.selectOption('#guest-sort','name-asc')
  assert.deepEqual(await shownTracks(),[tracks[1],tracks[0]])
  await reader.selectOption('#guest-sort','shared')
  await reader.click('#guest-play')
  for(const title of tracks.slice(0,2)){
    await reader.waitForFunction(title=>{
      const dialog=document.querySelector('dialog.guuu-viewer'),audio=dialog?.querySelector('audio')
      return dialog?.querySelector('h2')?.textContent===title && audio && !audio.paused && audio.currentTime>0
    },title)
  }
  await reader.keyboard.press('Escape')
  await reader.fill('#guest-search',tracks[2])
  assert.equal(await reader.locator('.guest-download').count(),0)
  phase='conservation reçue sur consentement et réouverture après relance'
  const saved=await device(false)
  await saved.check('#remember-direct')
  for(const [id,value] of Object.entries(fields)) await saved.fill('#'+id,value)
  await saved.click('#connect')
  await manualWeb(saved,fields.url)
  await openSettings(saved,'shares')
  await saved.click('#open-link-drive')
  await saved.fill('#paste-link-url',playlistURL)
  saved.once('dialog',d=>d.message().includes(fields.url)?d.accept():d.dismiss())
  await saved.click('#paste-link-open')
  await saved.fill('#guest-phrase',phrase)
  await saved.click('#guest-open')
  await saved.waitForSelector('#keep-guest')
  const stored=()=>saved.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('guuu:received:')))
  assert.equal((await stored()).length,0)
  saved.once('dialog',d=>d.accept())
  await saved.click('#keep-guest')
  await saved.locator('#keep-status').filter({hasText:'conservé'}).waitFor()
  const records=await stored()
  assert.equal(records.length,1)
  for(const value of [phrase,playlistURL]) assert.ok(!JSON.stringify(records).includes(value))
  await saved.reload()
  await saved.fill('#local-password',fields.password)
  await saved.click('#unlock')
  await openSettings(saved,'shares')
  await saved.click('#manage-links')
  await saved.click('#view-received')
  await saved.click('#saved-received button')
  assert.ok(await saved.inputValue('#paste-link-url')===playlistURL)
  saved.once('dialog',d=>d.accept())
  await saved.click('#paste-link-open')
  await saved.waitForSelector('#guest-phrase')
  assert.equal(await saved.inputValue('#guest-phrase'),'')
  await saved.click('#guest-close')
  await saved.click('#open-link-drive')
  saved.once('dialog',d=>d.accept())
  await saved.click('#forget-received')
  assert.equal((await stored()).length,0)
  assert.deepEqual(unexpected,[])
  console.log((autonomous?'Code seul · ':'Ticket compatible · ')+'A → B HTTPS, S3 direct simulé OK · kit, partage figé, accord, téléchargement, échéance, révocation et retrait local')
}catch(error){throw Error('Échec du partage S3 simulé · '+phase+' · '+error.name+' · ligne '+error.stack?.match(/direct-sharing-browser[.]mjs:([0-9]+)/)?.[1])}
finally{await browser.close()}

function tone(index){
  const n=8000*3,wav=Buffer.alloc(44+n)
  for(const [offset,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) wav.write(text,offset)
  for(const [offset,value] of [[4,36+n],[16,16],[24,8000],[28,8000],[40,n]]) wav.writeUInt32LE(value,offset)
  for(const [offset,value] of [[20,1],[22,1],[32,1],[34,8]]) wav.writeUInt16LE(value,offset)
  for(let i=44;i<wav.length;i++) wav[i]=128+8*Math.sin(i*Math.PI/(10+index))
  return wav
}
