import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'
import {startSyncLab} from './sync-lab.mjs'
import {startDriveLab} from './drive-lab.mjs'

const root=await mkdtemp(join(tmpdir(),'drive-transfer-'))
const kits=join(root,'kits'),kit=id=>join(kits,id+'.json')
const browser=await chromium.launch()
const drive=await startDriveLab(),lab=await startSyncLab()
const profile='profil local fictif',pass='transfert personnel fictif'
const account='notes fictives locales',share='copie collective fictive'
const errors=[],frames=[],copies=[]
let server
const status=(page,id,text)=>page.locator('#'+id).filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(v=>document.querySelector('#editor').value===v,text)
const idle=page=>page.waitForFunction(()=>!document.querySelector('#workspace').inert)
async function open(url){
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('dialog',d=>d.accept())
  page.on('request',req=>{
    frames.push(req.url())
    if(req.postDataBuffer())frames.push(req.postDataBuffer())
  })
  await page.goto(url)
  return page
}
async function download(page,id,name){
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#'+id)])
  if(name)assert.equal(file.suggestedFilename(),name)
  return readFile(await file.path())
}
async function login(page){
  await page.fill('#password',account)
  await page.click('#unlock')
  await page.locator('#workspace').waitFor()
  await idle(page)
}
const file=buffer=>({name:'copie.guuu',mimeType:'application/octet-stream',buffer})
async function preview(page,copy,bad=false){
  await page.setInputFiles('#drive-file',file(copy.bytes))
  await page.fill('#drive-password',pass)
  await page.click('#drive-preview')
  await status(page,'drive-status',bad?/invalide/:/vérifiée/)
  await idle(page)
  assert.equal(await page.inputValue('#drive-password'),'')
  if(bad)return assert.equal(await page.isVisible('#drive-review'),false)
  assert.equal(await page.inputValue('#drive-text'),copy.text)
  assert.equal(await page.textContent('#drive-name'),'Essai.md')
  assert.equal(await page.textContent('#drive-revision'),copy.revision)
}
try{
  const source=await open(drive.url+'/drive-lab.html')
  let count=0
  source.on('download',()=>count++)
  for(const version of [1,2]){
    if(version===2)await source.locator('#account').evaluate(el=>{el.selectedIndex=1;el.dispatchEvent(new Event('change'))})
    await source.locator('.entry').filter({hasText:'Essai.md'}).locator('.edit-copy').click()
    await source.fill('#copy-password',profile)
    await source.click('#copy-open')
    await status(source,'copy-status','Copie locale ouverte')
    const text='# Démo v'+version+'\nNote fictive\n'
    const revision=await source.inputValue('#copy-history')
    await source.fill('#copy-editor',text+'suite non transférée')
    await status(source,'copy-status','Brouillon enregistré')
    await source.fill('#copy-transfer-password',pass)
    await source.click('#copy-transfer')
    await status(source,'copy-status',/Enregistrez le brouillon/)
    await source.click('#copy-save')
    await status(source,'copy-status','Version enregistrée')
    await source.selectOption('#copy-history',revision)
    await source.fill('#copy-transfer-password',profile)
    await source.click('#copy-transfer')
    await status(source,'copy-status',/différent/)
    assert.equal(count,version-1)
    await source.fill('#copy-transfer-password',pass)
    const bytes=await download(source,'copy-transfer','copie-drive.guuu')
    assert.equal(count,version)
    frames.push(bytes)
    copies.push({bytes,revision,text})
    await source.click('#copy-close')
  }
  await source.close()
  const notes=await open(lab.url)
  await login(notes)
  const before=structuredClone(lab.provider.objects)
  const damaged=Buffer.from(copies[0].bytes)
  damaged[damaged.length-1]^=1
  await preview(notes,{bytes:damaged},true)
  await preview(notes,copies[0])
  await notes.click('#drive-cancel')
  assert.equal(await notes.inputValue('#drive-text'),'')
  await preview(notes,copies[0])
  await notes.click('#lock')
  await notes.locator('#password').waitFor()
  assert.equal(await notes.inputValue('#drive-text'),'')
  assert.deepEqual(structuredClone(lab.provider.objects),before)
  await login(notes)
  assert.equal(await notes.locator('#list button').count(),0)
  for(const [index,copy] of copies.entries()){
    await preview(notes,copy)
    assert.equal(await notes.locator('#list button').count(),index)
    await notes.click('#drive-confirm')
    await status(notes,'drive-status',/Copie importée/)
    await idle(notes)
    await value(notes,copy.text)
    assert.equal(await notes.locator('#history option').count(),1)
    const expected=Buffer.from('\uFEFF'+copy.text.replace('\n','\r\n'))
    assert.deepEqual(await download(notes,'download'),expected)
    await preview(notes,copy)
    await notes.click('#drive-confirm')
    await status(notes,'drive-status',/Déjà importée/)
    await idle(notes)
    assert.equal(await notes.locator('#list button').count(),index+1)
  }
  const second=await open(lab.url)
  await login(second)
  await preview(second,copies[1])
  await second.click('#drive-confirm')
  await status(second,'drive-status',/Déjà importée/)
  await idle(second)
  await value(second,copies[1].text)
  assert.equal(await second.locator('#list button').count(),2)
  assert.equal(await second.locator('#history option').count(),1)
  await second.fill('#team-password',share)
  const payload=await download(second,'team-export','copie-equipe.guuu')
  frames.push(payload)
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  server=await startBrowserServer(kit('relay'))
  const team=await open(server.url)
  await team.setInputFiles('#kit',kit('alice-1'))
  await team.setInputFiles('#transfer-file',file(payload))
  await team.fill('#transfer-password',share)
  await team.click('#transfer-preview')
  await status(team,'transfer-status',/Aperçu privé/)
  assert.equal(await team.inputValue('#transfer-text'),copies[1].text)
  assert.equal(await team.inputValue('#editor'),'')
  await team.click('#transfer-confirm')
  await value(team,copies[1].text)
  for(const frame of frames)for(const marker of [profile,pass,account,share,'suite non transférée','Note fictive','PRIVATE KEY'])
    assert(!frame.includes(marker),'Contenu privé exposé')
  assert.deepEqual(errors,[])
  console.log('Drive v1/v2, copie confirmée, octets, dédoublonnage, reprise et partage équipe OK')
}finally{
  await browser.close()
  await server?.close()
  await lab.close()
  await drive.close()
  await rm(root,{recursive:true,force:true})
}
