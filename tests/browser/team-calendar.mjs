import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'

const root=await mkdtemp(join(tmpdir(),'team-calendar-'))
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
  await page.goto(service.url)
  await page.setInputFiles('#kit',join(kits,id+'.json'))
  await page.locator('#editor:visible,#project-panel:visible').first().waitFor()
  return page
}
const project='PROJET_DISCRET_434',first='TACHE_INITIALE_932',local='VERSION_LOCALE_217',remote='VERSION_DISTANTE_150'
const cards=(page,view='board')=>page.locator('#project-'+view+' button[data-id]')
const card=(page,title,view)=>cards(page,view).filter({hasText:title})
const saved=page=>page.locator('#project-form').waitFor({state:'hidden'})
const day='JOURNEE_391',spring='PRINTEMPS_430',fall='AUTOMNE_654',extra='IMPORT_471'
const events=(page,title)=>page.locator('.agenda-event[data-uid]').filter({hasText:title})
async function month(page,value){
  await page.fill('#agenda-month','2026-'+value)
  await page.dispatchEvent('#agenda-month','change')
  await card(page,first,'calendar').waitFor()
}
async function save(page,button='#agenda-save'){
  await page.click(button)
  await page.locator('#agenda-form').waitFor({state:'hidden'})
  await page.locator('#agenda-message',{hasText:'Agenda enregistré'}).waitFor()
}
async function series(page,title,start){
  await page.click('#agenda-new')
  await page.fill('#agenda-title',title)
  await page.fill('#agenda-start',start+'T09:00')
  await page.fill('#agenda-end',start+'T10:00')
  await page.selectOption('#agenda-freq','DAILY')
  await page.fill('#agenda-count','3')
  await page.fill('#agenda-interval','1')
  await save(page)
  await events(page,title).nth(2).waitFor()
  const texts=await events(page,title).allTextContents()
  assert.equal(texts.length,3)
  assert(texts.every(value=>value.includes('09:00') && value.includes('Europe/Paris')))
}
async function upload(page,buffer){
  await page.setInputFiles('#agenda-file',{name:'agenda.ics',mimeType:'text/calendar',buffer})
  await page.locator('#agenda-preview').waitFor()
}
try{
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),kits])
  service=await startBrowserServer(join(kits,'relay.json'))
  browser=await chromium.launch()
  const [admin,a]=await Promise.all([profile('admin-1'),profile('alice-1')])
  await admin.click('#project-create summary')
  await admin.fill('#project-name',project)
  await admin.click('#project-init')
  await admin.click('#project-new')
  await admin.fill('#project-title',first)
  await admin.fill('#project-due','2026-03-29')
  await admin.click('#project-save')
  await saved(admin)
  // The displayed month is deliberately outside each problematic transition.
  await month(admin,'01')
  for(const value of ['2026-03-28','2026-10-24']){
    await admin.click('#agenda-new')
    await admin.fill('#agenda-title','Série hors fenêtre 518')
    await admin.fill('#agenda-start',value+'T02:30')
    await admin.fill('#agenda-end',value+'T03:30')
    await admin.selectOption('#agenda-freq','DAILY')
    await admin.fill('#agenda-count','3')
    await admin.click('#agenda-save')
    await admin.locator('#agenda-message',{hasText:'Publication refusée'}).waitFor()
    assert.equal(await admin.inputValue('#agenda-title'),'Série hors fenêtre 518')
    assert.equal(await admin.inputValue('#agenda-start'),value+'T02:30')
    await admin.click('#agenda-cancel')
  }
  await month(admin,'03')
  await series(admin,spring,'2026-03-28')
  await events(admin,spring).nth(1).locator('.agenda-move').click()
  await admin.fill('#agenda-start','2026-03-29T15:00')
  await admin.fill('#agenda-end','2026-03-29T16:00')
  await save(admin)
  await month(a,'03')
  await events(a,spring).filter({hasText:'29/03/2026 15:00'}).waitFor()
  assert.equal(await events(a,spring).count(),3)
  await month(admin,'10')
  await series(admin,fall,'2026-10-24')
  await admin.click('#agenda-new')
  await admin.fill('#agenda-title',day)
  await admin.check('#agenda-day')
  await admin.fill('#agenda-start','2026-10-20')
  await admin.fill('#agenda-end','2026-10-21')
  await save(admin)
  await month(a,'10')
  await events(a,day).locator('.agenda-edit').click()
  await a.fill('#agenda-title',local)
  await events(admin,day).locator('.agenda-edit').click()
  await admin.fill('#agenda-title',remote)
  await save(admin)
  await a.locator('#agenda-conflict',{hasText:remote}).waitFor()
  assert.equal(await a.inputValue('#agenda-title'),local)
  await save(a,'#agenda-copy')
  assert.notEqual(await events(a,local).getAttribute('data-uid'),await events(a,remote).getAttribute('data-uid'))
  const [download]=await Promise.all([a.waitForEvent('download'),a.click('#agenda-export')])
  const bytes=await readFile(await download.path())
  const ics=bytes.toString()
  assert.match(ics,/RECURRENCE-ID;TZID=Europe\/Paris:20260329T090000/)
  assert.match(ics,/DTEND;VALUE=DATE:20261021/)
  assert.equal((ics.match(/BEGIN:VEVENT/g)??[]).length,5)
  await upload(a,bytes)
  assert(await a.isDisabled('#agenda-import'))
  await a.click('#agenda-cancel')
  const added=['BEGIN:VEVENT','UID:synthetic-471','DTSTART;VALUE=DATE:20261002',
    'DTEND;VALUE=DATE:20261003','SUMMARY:'+extra,'END:VEVENT','END:VCALENDAR'].join('\r\n')
  await upload(a,Buffer.from(ics.replace('END:VCALENDAR',added)))
  await a.click('#agenda-import')
  await a.locator('#agenda-preview').waitFor({state:'hidden'})
  const reader=await profile('reader-1')
  await a.close()
  const fresh=await profile('alice-1')
  for(const page of [reader,fresh]){
    await month(page,'10')
    await events(page,extra).waitFor()
    assert.equal(await events(page,fall).count(),3)
    assert.equal(await page.locator('.agenda-event').count(),6)
    await events(page,local).filter({hasText:'Journée entière'}).waitFor()
    await events(page,remote).waitFor()
    await month(page,'03')
    await events(page,spring).filter({hasText:'29/03/2026 15:00'}).waitFor()
    assert.equal(await events(page,spring).count(),3)
  }
  assert(!await reader.isVisible('#agenda-new'))
  assert(!await reader.isVisible('#agenda-file'))
  assert.equal(await reader.locator('.agenda-edit,.agenda-move').count(),0)
  const responses=await Promise.all(replies)
  assert(responses.some(body=>body.includes('"cipher"')))
  for(const body of [...frames,...responses]){
    for(const secret of [project,first,day,local,remote,extra,spring,fall,'2026-03-29','PRIVATE KEY']) assert(!body.includes(secret))
  }
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'agenda, changements d’heure, exception, conflit, ICS et reprise OK')
}finally{
  await browser?.close()
  await service?.close()
  await rm(root,{recursive:true,force:true})
}
