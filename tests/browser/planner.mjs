import {chromium} from 'playwright'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const browser = await chromium.launch()
const context = await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',
  timezoneId:'America/Montreal',locale:'fr-FR'})
const page = await context.newPage()
page.setDefaultTimeout(6500)
const errors = []
page.on('pageerror',error=>errors.push(error.message))
page.on('dialog',async dialog=>{
  if (dialog.type()!=='confirm') errors.push(dialog.message())
  await dialog.accept()
})
const base = 'https://projets.invalid'
await context.route('**/*',route=>{
  const {origin,pathname} = new URL(route.request().url())
  if (origin!==base || !/^\/(planner\.html|planner\.bundle\.js|planner\.css|studio\.css)$/.test(pathname)) {
    if (pathname!=='/favicon.ico') errors.push('Ressource inattendue '+pathname)
    return route.abort()
  }
  return route.fulfill({path:new URL('../studio'+pathname,import.meta.url).pathname})
})
async function download(selector) {
  const [file] = await Promise.all([page.waitForEvent('download'),page.click(selector)])
  return readFile(await file.path())
}
const title = 'Bilan fictif'
const task = page.locator('#tasks article').filter({hasText:title})
const event = 'Séance fictive'
const ics = Buffer.from([
  'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//GUUU//Test//FR',
  'BEGIN:VEVENT','UID:fictif-42@example.invalid','DTSTAMP:20260101T120000Z',
  'DTSTART;TZID=Europe/Paris:20260322T090000','DTEND;TZID=Europe/Paris:20260322T100000',
  'RRULE:FREQ=WEEKLY;COUNT=3','EXDATE;TZID=Europe/Paris:20260329T090000',
  'X-GUUU-PARTICIPANTS:alice,bob','SUMMARY:'+event,'END:VEVENT','END:VCALENDAR',''
].join('\r\n'))
try {
  await page.goto(base+'/planner.html')
  await page.fill('#title',title)
  await page.fill('#due','2026-03-25')
  await page.locator('#add').press('Enter')
  await task.waitFor()
  await page.fill('#filter','absent')
  assert.equal(await task.count(),0)
  await page.fill('#filter','')
  await page.locator('#board').press('Enter')
  await task.waitFor()
  const status = task.locator('select').first()
  await status.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.locator('#calendar').press('Enter')
  await page.fill('#month','2026-03')
  await task.waitFor()
  assert.equal(await task.count(),1)
  await page.locator('#list').press('Enter')
  await task.waitFor()
  assert.equal(await task.locator('select').first().inputValue(),'done')
  await page.locator('summary').first().click()
  const saved = await download('#json')
  await page.reload()
  await page.locator('summary').first().click()
  await page.setInputFiles('#import',{name:'projet.json',mimeType:'application/json',buffer:saved})
  await task.waitFor()
  assert.deepEqual(JSON.parse(await download('#json')),JSON.parse(saved))
  await page.selectOption('#role','reader')
  assert.equal(await page.locator('#add').isEnabled(),false)
  await page.selectOption('#role','editor')
  for (let i=0;i<2;i++) {
    await page.setInputFiles('#ics-file',{name:'events.ics',mimeType:'text/calendar',buffer:ics})
    await page.getByText(event,{exact:false}).first().waitFor()
  }
  assert.equal(await page.getByText(event,{exact:false}).count(),1)
  await page.locator('summary').first().click()
  await page.click('#schedule summary')
  await page.fill('#event-title','Point quotidien')
  await page.fill('#event-date','2026-03-27')
  await page.selectOption('#event-repeat','DAILY')
  await page.click('#event-add')
  assert.equal(await page.locator('#tasks .event').filter({hasText:'Point quotidien'}).count(),3)
  await page.locator('summary').first().click()
  const calendar = await download('#ics')
  assert.match(calendar.toString(),/X-GUUU-PARTICIPANTS:alice,bob/)
  await page.setInputFiles('#ics-file',{name:'export.ics',mimeType:'text/calendar',buffer:calendar})
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Agenda importé.')
  await page.locator('#tasks .event').filter({hasText:'alice'}).first().waitFor()
  assert.equal(await page.locator('#tasks .event').filter({hasText:'Point quotidien'}).count(),3)
  assert.equal(await page.locator('#tasks article').filter({hasText:title}).count(),1)
  const exported = calendar.toString().replace(/\r?\n[ \t]/g,'')
  assert.equal(exported.match(/UID:fictif-42@example.invalid/g)?.length,1)
  await page.setViewportSize({width:375,height:800})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'trois vues, clavier, droits, réouverture et doublons ICS OK')
} catch (error) {
  console.error(errors,await page.locator('body').innerText().then(text=>text.slice(0,900)))
  throw error
} finally {
  await browser.close()
}
