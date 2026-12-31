import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {startDriveLab} from './drive-lab.mjs'

const app=await startDriveLab()
const browser=await chromium.launch()
const page=await browser.newPage({viewport:{width:1440,height:970}})
page.setDefaultTimeout(7000)
const errors=[]
const archiveSecret='archive indépendante de test'
async function backup(secret=archiveSecret){
  await page.fill('#copy-archive-password',secret)
  await page.click('#copy-backup')
}
async function recover(bytes){
  const dest=await browser.newPage({serviceWorkers:'block'})
  dest.setDefaultTimeout(7000)
  dest.on('pageerror',e=>errors.push(e.message))
  await dest.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url())
    if(origin!=='https://documents.invalid'||!/^\/(documents\/[a-z.-]+\.(html|js|css)|(crypto|argon2)\.js)$/.test(pathname))
      return route.abort()
    return route.fulfill({path:new URL('../../portable'+pathname,import.meta.url).pathname})
  })
  await dest.goto('https://documents.invalid/documents/index.html')
  await dest.fill('#password','nouveau profil de test')
  await dest.click('#unlock')
  await dest.click('summary')
  async function restore(buffer,password,ok){
    await dest.fill('#archivePassword',password)
    await dest.setInputFiles('#archiveFile',{name:'copies-drive.guuu',mimeType:'application/octet-stream',buffer})
    await dest.waitForFunction(()=>!document.body.inert)
    if(ok) await dest.getByText('Archive restaurée',{exact:true}).waitFor()
    else {
      await dest.waitForSelector('#status[data-error="true"]')
      assert.equal(await dest.locator('#list button').count(),0)
    }
  }
  const altered=Buffer.from(bytes)
  altered[altered.length-1]^=1
  await restore(bytes,'mot de passe incorrect',false)
  await restore(altered,archiveSecret,false)
  await restore(bytes,archiveSecret,true)
  assert.equal(await dest.locator('#list button').count(),2)
  for(const [file,text,count] of [['Note.txt','brouillon privé',2],['Essai.md','# Démo v1\nNote fictive\n',3]]){
    await dest.locator('#list button').filter({hasText:file}).click()
    await dest.waitForFunction(n=>document.querySelector('#history').options.length===n,count)
    assert.equal(await dest.inputValue('#editor'),text)
  }
  await dest.selectOption('#history',{index:1})
  await dest.click('#restore')
  await dest.waitForFunction(()=>document.querySelector('#history').options.length===4)
  assert.equal(await dest.inputValue('#editor'),'# Démo v1\nNote fictive\nmodifié')
  await dest.close()
}
page.on('pageerror',e=>errors.push(e.message))
await page.route('**/*',route=>{
  if(new URL(route.request().url()).origin===app.url) return route.continue()
  errors.push('requête externe')
  return route.abort()
})
await page.addInitScript(()=>{delete window.showSaveFilePicker})
await page.addInitScript(()=>document.addEventListener('portable-active',e=>window.owner=e.detail))
const status=text=>page.locator('#copy-status').filter({hasText:text}).waitFor()
const editor=page.locator('#copy-editor')
async function edit(file='Essai.md'){
  await page.locator('.entry').filter({hasText:file}).locator('.edit-copy').click()
  await page.fill('#copy-password','essai local uniquement')
  await page.click('#copy-open')
}
const change=index=>page.evaluate(i=>{
  const account=document.querySelector('#account')
  account.selectedIndex=i
  account.dispatchEvent(new Event('change'))
},index)
async function refused(target){
  const result=await target.evaluate(async()=>{
    const {installDriveLab}=await import('./app.js')
    if(typeof installDriveLab!=='function')return false
    try{await installDriveLab();return false}
    catch(error){return error.message==='Laboratoire Drive indisponible.'}
  })
  assert.equal(result,true)
}
async function ordinary(url,index){
  const target=await browser.newPage({serviceWorkers:'block'})
  const requests=[]
  target.on('pageerror',e=>errors.push(e.message))
  await target.route('**/*',async route=>{
    const resource=new URL(route.request().url())
    if(resource.origin!==new URL(url).origin){
      errors.push('Origine inattendue')
      return route.abort()
    }
    requests.push(resource.pathname+resource.search)
    if(resource.origin===app.url)return route.continue()
    // Fulfil the simulated HTTPS origin from local bytes only.
    const response=await fetch(app.url+resource.pathname+resource.search)
    return route.fulfill({status:response.status,contentType:response.headers.get('content-type')||'text/plain',
      body:Buffer.from(await response.arrayBuffer())})
  })
  const response=await target.goto(url)
  assert((await response.body()).equals(index))
  await refused(target)
  assert.equal(await target.locator('#drive-lab,.edit-copy,#copy-editor,#team-open').count(),0)
  assert.deepEqual(requests.filter(path=>/^\/(?:lab\.js|documents\/)/.test(path)),[])
  assert.deepEqual(requests.filter(path=>path.startsWith('/app.js')),['/app.js'])
  await target.close()
}
try{
  for(const name of ['app.js','accounts.js','account-kit.js','lab.js']){
    const source=new URL(name==='lab.js'?'./drive-fixture.js':'../../portable/'+name,import.meta.url)
    const response=await fetch(app.url+'/'+name)
    assert.equal(response.status,200)
    assert(Buffer.from(await response.arrayBuffer()).equals(await readFile(source)),name)
    assert.equal((await fetch(app.url+'/'+name+'?documents=1')).status,404)
  }
  const index=await readFile(new URL('../../portable/index.html',import.meta.url))
  for(const url of [app.url+'/',app.url+'/?documents=1','https://drive.invalid/?documents=1'])
    await ordinary(url,index)
  const modules=[]
  page.on('request',request=>{
    const {pathname,search}=new URL(request.url())
    if(pathname==='/app.js'||pathname==='/lab.js')modules.push(pathname+search)
  })
  await page.goto(app.url+'/drive-lab.html')
  await page.locator('.edit-copy').first().waitFor()
  await refused(page)
  assert.deepEqual(modules.sort(),['/app.js','/lab.js'])
  assert.equal(await page.locator('#drive-lab').count(),1)
  assert.equal(await page.locator('#team-open').count(),0)
  assert.equal(await page.locator('.edit-copy').count(),2)
  assert.equal(await page.locator('.entry').filter({hasText:'Exclu.bin'}).locator('.edit-copy').count(),0)
  for(const version of [1,2]){
    if(version===2) await change(1)
    await edit()
    await status('Copie locale ouverte')
    const initial='# Démo v'+version+'\nNote fictive\n'
    assert.equal(await editor.inputValue(),initial)
    await editor.fill(initial+'modifié')
    await status('Brouillon enregistré')
    await page.keyboard.press('Escape')
    await edit()
    await status('Brouillon récupéré')
    assert.equal(await editor.inputValue(),initial+'modifié')
    await page.click('#copy-save')
    await status('Version enregistrée')
    await page.click('#copy-export')
    await status('Copie exportée')
    const contents=await page.evaluate(async()=>{
      const results={}
      for(const e of owner.folderView('').entries.filter(e=>e.name.endsWith('.md'))){
        const blob=await owner.read(e.id)
        results[e.name]=new TextDecoder('utf-8',{ignoreBOM:true}).decode(await blob.arrayBuffer())
      }
      return results
    })
    const original='\uFEFF'+initial.replace('\n','\r\n')
    assert.equal(contents['Essai.md'],original)
    assert.equal(Object.keys(contents).length,2)
    assert.equal(contents[Object.keys(contents).find(n=>n.startsWith('Copie-'))],original+'modifié')
    await page.selectOption('#copy-history',{index:1})
    await page.click('#copy-restore')
    await status('Version restaurée')
    assert.equal(await editor.inputValue(),initial)
    assert.equal(await page.locator('#copy-history option').count(),3)
    await page.click('#copy-close')
    const [download]=await Promise.all([
      page.waitForEvent('download'),
      page.locator('.entry').filter({hasText:'Copie-'}).locator('.download').click()
    ])
    assert.equal(await readFile(await download.path(),'utf8'),original+'modifié')
  }
  await page.evaluate(()=>{
    const read=owner.read.bind(owner)
    owner.read=async id=>{
      const blob=await read(id)
      await new Promise(resolve=>window.resumeRead=resolve)
      return blob
    }
  })
  await edit('Note.txt')
  await page.waitForFunction(()=>!!window.resumeRead)
  await change(0)
  await page.evaluate(()=>window.resumeRead())
  await page.locator('#copy-panel').waitFor({state:'detached'})
  await edit('Note.txt')
  await status('Copie locale ouverte')
  assert.equal(await editor.inputValue(),'Texte v1')
  await editor.fill('brouillon privé')
  await status('Brouillon enregistré')
  await page.dispatchEvent('#lock','click')
  await page.locator('#copy-panel').waitFor({state:'detached'})
  await page.click('#reopen-1')
  await page.waitForFunction(()=>owner.version===1&&!owner.locked)
  await edit('Note.txt')
  await status('Brouillon récupéré')
  assert.equal(await editor.inputValue(),'brouillon privé')
  await backup()
  await status('Enregistrez le brouillon')
  await page.click('#copy-close')
  await edit()
  await status('Copie locale ouverte')
  await backup()
  await page.waitForSelector('#copy-status[data-error="true"]')
  assert.match(await page.textContent('#copy-status'),/brouillon/i)
  await page.click('#copy-close')
  await edit('Note.txt')
  await status('Brouillon récupéré')
  await page.click('#copy-save')
  await status('Version enregistrée')
  await backup('essai local uniquement')
  await page.waitForSelector('#copy-status[data-error="true"]')
  assert.match(await page.textContent('#copy-status'),/distinct|différent/i)
  let downloads=0
  page.on('download',()=>downloads++)
  await page.fill('#copy-archive-password',archiveSecret)
  await page.evaluate(async()=>{
    document.querySelector('#copy-backup').click()
    await Promise.resolve()
    if(!document.querySelector('#copy-status').textContent.includes('Préparation')) throw Error('Sauvegarde non démarrée')
    document.querySelector('#lock').dispatchEvent(new Event('click'))
  })
  await page.locator('#copy-panel').waitFor({state:'detached'})
  await page.click('#reopen-1')
  await page.waitForFunction(()=>owner.version===1&&!owner.locked)
  await edit('Note.txt')
  await status('Copie locale ouverte')
  assert.equal(downloads,0)
  const [archive]=await Promise.all([page.waitForEvent('download'),backup()])
  const bytes=await readFile(await archive.path())
  assert.equal(bytes.includes('brouillon privé'),false)
  await page.close()
  assert.equal(downloads,1)
  await app.close()
  await recover(bytes)
  assert.deepEqual(errors,[])
  console.log('Drive local v1/v2, originaux, versions, brouillon, réponses tardives et verrouillage OK')
}catch(error){
  console.error(errors,page.isClosed()?'Documents':await page.locator('#copy-status').allTextContents())
  throw error
}finally{
  await browser.close()
  await app.close()
}
