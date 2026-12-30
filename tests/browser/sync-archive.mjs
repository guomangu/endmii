import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const lab=await startSyncLab()
const browser=await chromium.launch()
const password='profil synchronisé test'
const secret='sauvegarde distincte test'
const note='Journal confidentiel.txt'
const original='Version de départ'
const winner='Publication prioritaire'
const branch='Branche privée conservée'
const latest='Résolution manuelle'
const errors=[]
let downloads=0
const status=(page,text)=>page.locator('#status').filter({hasText:text}).waitFor()
const value=(page,text)=>page.waitForFunction(expected=>document.querySelector('#editor').value===expected,text)
async function profile(){
  const page=await browser.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  return page
}
async function login(page,pass=password){
  await page.fill('#password',pass)
  await page.click('#unlock')
  await page.locator('#workspace').waitFor()
}
async function client(){
  const page=await profile()
  page.on('download',()=>downloads++)
  // Stop between two real signed reads. No network response is fabricated.
  await page.addInitScript(()=>{
    const request=window.fetch.bind(window)
    window.fetch=async(...args)=>{
      const response=await request(...args)
      if(window.pauseBlock && response.url.includes('/blocks/')){
        window.pauseBlock=false
        await new Promise(resolve=>window.releaseBlock=resolve)
      }
      return response
    }
  })
  await page.goto(lab.url)
  await login(page)
  return page
}
async function backup(page,pass=secret,paused=false){
  if(paused) await page.evaluate(()=>{window.pauseBlock=true;window.releaseBlock=null})
  if(!await page.locator('#archivePassword').isVisible()) await page.click('summary')
  await page.fill('#archivePassword',pass)
  await page.click('#backup')
  if(paused) await page.waitForFunction(()=>!!window.releaseBlock)
}
async function refused(page){
  await page.waitForFunction(()=>!document.querySelector('#workspace').inert)
  await page.waitForSelector('#status[data-error=true]')
  assert.equal(await page.inputValue('#archivePassword'),'')
  assert.equal(downloads,0)
}
async function restore(bytes,revision){
  const page=await profile()
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url())
    if(origin!=='https://documents.invalid'||!/^\/(documents\/[a-z.-]+\.(html|js|css)|(crypto|argon2)\.js)$/.test(pathname))
      return route.abort()
    return route.fulfill({path:new URL('../../portable'+pathname,import.meta.url).pathname})
  })
  await page.goto('https://documents.invalid/documents/index.html')
  await login(page,'nouveau profil isolé')
  await page.click('summary')
  async function install(buffer,pass,success=false){
    await page.fill('#archivePassword',pass)
    await page.setInputFiles('#archiveFile',{name:'notes.guuu',mimeType:'application/octet-stream',buffer})
    await page.waitForFunction(()=>!document.body.inert && !document.querySelector('#archivePassword').value)
    if(success) await status(page,'Archive restaurée')
    else {
      await page.waitForSelector('#status[data-error=true]')
      assert.equal(await page.locator('#list button').count(),0)
    }
  }
  await install(bytes,'mot de passe incorrect')
  const damaged=Buffer.from(bytes)
  damaged[damaged.length-1]^=1
  await install(damaged,secret)
  await install(bytes,secret,true)
  await page.locator('#list button').filter({hasText:note}).click()
  await value(page,latest)
  assert.equal(await page.locator('#history option').count(),4)
  const option=page.locator('#history option').filter({hasText:'Branche'})
  assert.equal(await option.getAttribute('value'),revision)
  await page.selectOption('#history',revision)
  await page.click('#restore')
  await value(page,branch)
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')])
  assert.equal(await readFile(await file.path(),'utf8'),branch)
  assert.equal(await page.locator('#history option').count(),5)
  await page.close()
}
try{
  const a=await client()
  await a.fill('#name',note)
  await a.fill('#editor',original)
  await a.click('#create')
  await status(a,'Note créée')
  const b=await client()
  await b.locator('#list button').click()
  await value(b,original)
  await a.fill('#editor',winner)
  await a.click('#save')
  await status(a,'Version enregistrée')
  await b.fill('#editor',branch)
  await b.click('#save')
  await status(b,'Conflit de versions')
  const revision=await b.locator('#history option[data-branch=true]').getAttribute('value')
  await b.click('#new')
  await backup(b)
  await refused(b)
  assert.match(await b.textContent('#status'),/brouillon/i)
  await b.locator('#list button').click()
  await value(b,branch)
  await backup(a,password)
  await refused(a)
  await backup(a,secret,true)
  await b.fill('#editor',latest)
  await b.click('#resolve')
  await status(b,'Version enregistrée')
  await a.evaluate(()=>window.releaseBlock())
  await refused(a)
  await backup(a,secret,true)
  await a.click('#lock')
  await a.evaluate(()=>window.releaseBlock())
  await login(a)
  assert.equal(downloads,0)
  const [file]=await Promise.all([a.waitForEvent('download'),backup(a)])
  const bytes=await readFile(await file.path())
  for(const token of [note,password,secret,original,winner,branch,latest]) assert.equal(bytes.includes(token),false)
  await a.close()
  await b.close()
  await lab.close()
  assert.equal(downloads,1)
  await restore(bytes,revision)
  assert.deepEqual(errors,[])
  console.log('Archive synchronisée, concurrence, verrouillage et branche restaurée après arrêt OK')
}finally{
  await browser.close()
  await lab.close()
}
