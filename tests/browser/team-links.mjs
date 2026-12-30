import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const root=await mkdtemp(join(tmpdir(),'team-links-'))
const kits=join(root,'kits')
const browser=await chromium.launch()
const title='Carnet confidentiel 824.txt',password='Profil local fictif 984'
const v0='Version initiale 429',v1='Version suivante 533',task='Tâche fictive 735'
const errors=[],wire=[],urls=[]
let lab
async function profile(team=false){
  const page=await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('request',r=>{
    if(r.isNavigationRequest())urls.push(r.url())
    if(r.postDataBuffer())wire.push(r.postDataBuffer())
  })
  await page.goto(lab.url+(team?'/team/':'/'))
  return page
}
const status=(page,text)=>page.locator('#status',{hasText:text}).waitFor()
const team=async(page,id)=>{
  await page.locator('#kit').waitFor()
  await page.locator('#go-personal').waitFor()
  assert(page.url()===lab.url+'/team/')
  assert(await page.evaluate(()=>sessionStorage.getItem('guuu.task-link.v1.team')===null))
  await page.setInputFiles('#kit',join(kits,id+'.json'))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
}
async function login(page,secret=password){
  await page.locator('#go-team').waitFor()
  await page.fill('#password',secret)
  await page.click('#unlock')
}
async function openTask(page){
  await page.locator('#project-board .project-card',{hasText:task}).click()
  await page.locator('#project-link-status').waitFor()
  const text=await page.textContent('body')
  for(const secret of [title,password,v0,v1])assert(!text.includes(secret))
}
async function archive(page,observer,archived){
  // The toggle uses a CAS on the local project revision. Match its direction
  // before clicking and observe the committed state on both independent clients.
  const action=archived?'Archiver le projet':'Désarchiver le projet'
  await page.getByRole('button',{name:action,exact:true}).click()
  await Promise.all([page,observer].map(client=>archived
    ? client.locator('#project-archive-status',{hasText:'Projet archivé'}).waitFor()
    : client.locator('#project-new').waitFor()))
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  lab=await startSyncLab(undefined,{teamSeed:join(kits,'relay.json')})
  const admin=await profile(true)
  await team(admin,'admin-1')
  await admin.click('#project-create summary')
  await admin.fill('#project-name','Projet de test')
  await admin.click('#project-init')
  await admin.click('#project-new')
  await admin.fill('#project-title',task)
  await admin.click('#project-save')
  await admin.locator('#project-form').waitFor({state:'hidden'})
  const a=await profile()
  await login(a)
  await a.fill('#name',title)
  await a.fill('#editor',v0)
  await a.click('#create')
  await status(a,'Note créée')
  const revision=await a.inputValue('#history')
  assert(/^[a-f0-9]{64}$/.test(revision))
  await a.fill('#editor',v1)
  await a.click('#save')
  await status(a,'Version enregistrée')
  assert(await a.inputValue('#history')!==revision)
  await a.selectOption('#history',revision)
  await a.click('#versions #prepare-task-link')
  await team(a,'alice-1')
  await a.locator('#project-link-ready').waitFor()
  await openTask(a)
  await a.click('#project-link-attach')
  await a.locator('#project-link-result',{hasText:'Version associée'}).waitFor()
  assert(!await a.isVisible('#project-link-ready'))
  const b=await profile(true)
  await team(b,'bob-1')
  await openTask(b)
  await b.locator('#project-link-open').waitFor()
  await b.route('**/config.json',async route=>{
    const response=await route.fetch()
    const config=await response.json()
    config.space=config.space==='a'.repeat(64)?'b'.repeat(64):'a'.repeat(64)
    await route.fulfill({response,json:config})
  },{times:1})
  await b.click('#project-link-open')
  await b.locator('#project-link-result',{hasText:'autre espace personnel'}).waitFor()
  assert(b.url()===lab.url+'/team/')
  assert(await b.evaluate(()=>sessionStorage.getItem('guuu.task-link.v1.personal')===null))
  // Bob seeing Alice's change does not imply the admin has pulled it yet.
  await openTask(admin)
  await admin.locator('#project-link-open').waitFor()
  await admin.click('#project-cancel')
  await archive(admin,a,true)
  assert(!await a.isVisible('#project-link-remove'))
  const reader=await profile(true)
  await team(reader,'reader-1')
  await openTask(reader)
  assert(!await reader.isVisible('#project-link-remove'))
  await reader.click('#project-link-open')
  await reader.locator('#task-link-info').waitFor()
  assert(reader.url()===lab.url+'/')
  assert(await reader.evaluate(()=>sessionStorage.getItem('guuu.task-link.v1.personal')===null))
  assert.equal(await reader.inputValue('#password'),'')
  await login(reader,'Secret erroné 413')
  await status(reader,/indisponible/)
  assert(!await reader.isVisible('#linked-note'))
  assert.equal(await reader.inputValue('#linked-text'),'')
  await login(reader)
  await reader.locator('#linked-note').waitFor()
  assert.equal(await reader.textContent('#linked-name'),title)
  assert(await reader.textContent('#linked-revision')===revision)
  assert.equal(await reader.inputValue('#linked-text'),v0)
  assert(!await reader.isEditable('#linked-text'))
  assert(!await reader.isVisible('#workspace'))
  await reader.click('#lock')
  await reader.locator('#password').waitFor()
  assert.equal(await reader.inputValue('#linked-text'),'')
  assert.equal(await reader.textContent('#linked-name'),'')
  await archive(admin,a,false)
  await a.click('#project-link-remove')
  await a.locator('#project-link-result',{hasText:'Liaison retirée'}).waitFor()
  await openTask(admin)
  await Promise.all([admin,b].map(page=>
    page.locator('#project-link-status',{hasText:'Aucun document associé'}).waitFor()))
  assert(!await b.isVisible('#project-link-open'))
  await login(reader)
  await reader.locator('#list button',{hasText:title}).click()
  await reader.waitForFunction(value=>document.querySelector('#editor').value===value,v1)
  await reader.click('#lock')
  await reader.evaluate(revision=>{
    const link={space:'a'.repeat(64),id:'b'.repeat(64),revision}
    sessionStorage.setItem('guuu.task-link.v1.personal',JSON.stringify({created:Date.now()-360000,link}))
  },revision)
  await reader.reload()
  await status(reader,/expiré/)
  assert(await reader.isDisabled('#unlock'))
  assert(await reader.evaluate(()=>sessionStorage.getItem('guuu.task-link.v1.personal')===null))
  // Reattach the same revision and revoke Bob while his opening request is pending.
  await a.click('#go-personal')
  await login(a)
  await a.locator('#list button',{hasText:title}).click()
  await a.selectOption('#history',revision)
  await a.click('#prepare-task-link')
  await team(a,'alice-1')
  await openTask(a)
  await a.click('#project-link-attach')
  await a.locator('#project-link-result',{hasText:'Version associée'}).waitFor()
  await Promise.all([admin,b].map(page=>page.locator('#project-link-open').waitFor()))
  await admin.click('#project-cancel')
  await b.click('#project-cancel')
  await openTask(b)
  await b.locator('#project-link-open').waitFor()
  const held=Promise.withResolvers()
  await b.route('**/config.json',route=>held.resolve(route),{times:1})
  await b.click('#project-link-open')
  const request=await Promise.race([held.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('Vérification non démarrée')),5000).unref())])
  await admin.click('#revoke')
  await admin.locator('#status',{hasText:'Bob révoqué'}).waitFor()
  const denied=b.waitForResponse(r=>r.status()===403)
  await request.continue()
  await denied
  await status(b,/accès refusé/i)
  assert(b.url()===lab.url+'/team/')
  assert(await b.evaluate(()=>sessionStorage.getItem('guuu.task-link.v1.personal')===null))
  for(const url of urls)assert([lab.url+'/',lab.url+'/team/'].includes(url))
  for(const body of wire)for(const secret of [title,password,v0,v1,task])assert(!body.includes(secret))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'liaison de révision, archive, accès lecteur, retrait et expiration OK')
}finally{
  await browser.close()
  await lab?.close()
  await rm(root,{recursive:true,force:true})
}
