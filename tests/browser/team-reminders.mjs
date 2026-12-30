import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-reminders-'))
const kits=join(root,'kits')
const errors=[],frames=[],replies=[]
let service,browser
async function profile(id,width=1280){
  const page=await browser.newPage({viewport:{width,height:850}})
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
  await page.addInitScript(()=>{
    window.notificationCount=0
    window.Notification=class {
      static permission="granted"
      static async requestPermission(){window.notificationCount++;return "granted"}
      constructor(){window.notificationCount++}
    }
  })
  await page.clock.setFixedTime(new Date("2026-03-29T06:50:00Z"))
  await page.goto(service.url)
  await page.setInputFiles('#kit',join(kits,id+'.json'))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
  return page
}
const title='RENDEZ_VOUS_PRIVE_124',project='PROJET_PRIVE_975'
const events=page=>page.locator('.agenda-event[data-uid]').filter({hasText:title})
const alerts=page=>page.locator('#agenda-alerts .agenda-alert')
const advance=(page,time)=>page.clock.setFixedTime(new Date('2026-03-29T'+time+':00Z'))
async function refresh(page){
  // Two successful pulls ensure that at least one full cycle has finished since the clock jump.
  for(let i=0;i<2;i++)await page.waitForResponse(r=>r.url().endsWith('/pull')&&r.ok())
}
async function save(page){
  await page.click('#agenda-save')
  await page.locator('#agenda-form').waitFor({state:'hidden'})
  await page.locator('#agenda-message',{hasText:'Agenda enregistré'}).waitFor()
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a,b,reader]=await Promise.all(['admin-1','alice-1','bob-1','reader-1'].map(id=>profile(id)))
  const pages=[admin,a,b,reader]
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  await admin.click('#agenda-new')
  await admin.fill('#agenda-title',title)
  await admin.fill('#agenda-participants','alice,bob,reader')
  await admin.fill('#agenda-start','2026-03-29T09:00')
  await admin.fill('#agenda-end','2026-03-29T10:00')
  await admin.selectOption('#agenda-freq','DAILY')
  await admin.fill('#agenda-count','2')
  await save(admin)
  await events(admin).first().locator('.agenda-move').click()
  await admin.fill('#agenda-start','2026-03-29T09:30')
  await admin.fill('#agenda-end','2026-03-29T10:30')
  await save(admin)
  const [file]=await Promise.all([admin.waitForEvent('download'),admin.click('#agenda-export')])
  const ics=await readFile(await file.path(),'utf8')
  assert.equal(ics.split('X-GUUU-PARTICIPANTS:alice,bob,reader').length,3)
  assert.match(ics,/RECURRENCE-ID;TZID=Europe\/Paris:20260329T090000/)
  await Promise.all(pages.map(async page=>{
    await events(page).filter({hasText:'09:30'}).waitFor()
    assert(!await page.isChecked('#agenda-reminders'))
    assert.equal(await alerts(page).count(),0)
    await page.check('#agenda-reminders')
    await advance(page,'07:05')
    await refresh(page)
    assert.equal(await alerts(page).count(),0,'L’occurrence initiale a été déplacée')
  }))
  assert(!await reader.isVisible('#agenda-new'))
  assert.equal(await reader.locator('.agenda-edit').count(),0)
  await b.context().setOffline(true)
  await Promise.all(pages.map(page=>advance(page,'07:30')))
  await Promise.all([a,reader].map(page=>alerts(page).filter({hasText:title}).waitFor()))
  await refresh(admin)
  assert.equal(await alerts(admin).count(),0,'Administrateur non participant')
  assert.equal(await alerts(b).count(),0)
  await a.click('.agenda-dismiss')
  await advance(b,'09:15')
  await b.context().setOffline(false)
  await alerts(b).filter({hasText:'09:30'}).waitFor()
  await refresh(a)
  assert.equal(await alerts(a).count(),0)
  assert.equal(await alerts(b).count(),1)
  assert.equal(await alerts(reader).count(),1)
  await reader.click('#close')
  await reader.locator('#kit').waitFor()
  assert.equal(await reader.textContent('#project-panel'),'')
  await admin.click('#revoke')
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  assert.equal(await alerts(b).count(),0)
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [title,project,'alice,bob,reader','2026-03-29','PRIVATE KEY'])assert(!body.includes(secret))
  }
  for(const page of pages) assert.equal(await page.evaluate(()=>window.notificationCount),0)
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'rappels locaux, exception, lecture seule, reprise et révocation OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
