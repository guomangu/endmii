import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const root=await mkdtemp(join(tmpdir(),'portable-team-'))
const kits=join(root,'kits')
const browser=await chromium.launch()
const page=await browser.newPage({viewport:{width:390,height:840}})
page.setDefaultTimeout(12000)
const secret='Profil fictif local 931',title='Carnet privé 682.txt'
const draft='Brouillon personnel 748',note='Texte collaboratif 493'
const errors=[],wire=[],responses=[],dialogs=[]
let standalone,lab
page.on('pageerror',error=>errors.push(error.message))
page.on('dialog',dialog=>{dialogs.push(dialog.type());return dialog.dismiss()})
page.on('request',req=>{
  wire.push(req.url())
  if(req.postDataBuffer())wire.push(req.postDataBuffer())
})
page.on('response',res=>{
  if(res.request().method()!=='OPTIONS')responses.push(res.body().then(data=>wire.push(data)).catch(()=>{}))
})
const status=text=>page.locator('#status').filter({hasText:text}).waitFor()
async function mobile(){
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
}
async function locked(){
  await page.waitForLoadState('load')
  await page.locator('#go-team').waitFor()
  await page.locator('#password').waitFor()
  assert.equal(page.url(),lab.url+'/')
  assert.equal(await page.isVisible('#workspace'),false)
  assert.equal(await page.inputValue('#password'),'')
  assert.equal(await page.inputValue('#editor'),'')
}
async function unlock(){
  await page.fill('#password',secret)
  await page.click('#unlock')
  await page.waitForFunction(()=>!document.querySelector('#workspace').hidden && !document.querySelector('#workspace').inert)
}
async function team(){
  await page.locator('#kit').waitFor()
  assert.equal(page.url(),lab.url+'/team/')
  assert.equal(await page.isVisible('#editor'),false)
  await page.locator('#go-personal').waitFor()
}
try{
  standalone=await startSyncLab()
  await page.goto(standalone.url)
  assert.equal(await page.isVisible('#go-team'),false)
  assert.equal((await page.request.get(standalone.url+'/team/')).status(),404)
  await standalone.close()
  standalone=null
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  const kit=join(kits,'alice-1.json')
  const data=JSON.parse(await readFile(kit,'utf8'))
  lab=await startSyncLab(undefined,{teamSeed:join(kits,'relay.json')})
  await page.goto(lab.url)
  await locked()
  await unlock()
  await page.fill('#name',title)
  // Attempt to leave in the same task, before the draft transaction can finish.
  await page.evaluate(text=>{
    const editor=document.querySelector('#editor')
    editor.value=text
    editor.dispatchEvent(new Event('input',{bubbles:true}))
    document.querySelector('#go-team').click()
  },draft)
  assert.deepEqual(dialogs,['confirm'])
  assert.equal(await page.inputValue('#editor'),draft)
  await status('Brouillon enregistré sur cet appareil')
  await mobile()
  await page.click('#go-team')
  await team()
  await page.setInputFiles('#kit',kit)
  await page.locator('#editor').waitFor()
  assert.equal(await page.inputValue('#editor'),'')
  const posted=page.waitForResponse(r=>r.url().endsWith('/append') && r.ok())
  await page.fill('#editor',note)
  await posted
  await status('Synchronisé')
  await mobile()
  await page.click('#go-personal')
  await locked()
  await page.goBack()
  await team()
  await page.goBack()
  await locked()
  await unlock()
  assert.equal(await page.inputValue('#editor'),draft)
  assert.equal(await page.inputValue('#name'),title)
  await page.click('#go-team')
  await team()
  await lab.closeTeam()
  await page.reload()
  await team()
  const unavailable=page.waitForResponse(r=>r.status()===503)
  await page.setInputFiles('#kit',kit)
  await unavailable
  await page.locator('#status[data-error=true]').waitFor()
  assert.equal(await page.isVisible('#editor'),false)
  await page.click('#go-personal')
  await locked()
  await unlock()
  assert.equal(await page.inputValue('#editor'),draft)
  await page.click('#create')
  await status('Note créée')
  await Promise.all(responses)
  const keys=[...data.keys,...data.commentKeys,...data.presenceKeys].map(([,key])=>key)
  for(const frame of wire)for(const value of [secret,title,draft,note,data.privateKey,data.token,...keys])
    assert(!frame.includes(value),'Valeur privée exposée')
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'bascule mobile, verrouillage, brouillon et panne du relais OK')
}finally{
  await browser.close()
  await standalone?.close()
  await lab?.close()
  await rm(root,{recursive:true,force:true})
}
