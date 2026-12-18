import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,objects,bucket,unexpected} from './mock-s3.mjs'
import {openSettings} from './settings-helper.mjs'

const other='https://second.s3.eu-west-4.example.invalid'
const second=new Map()
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const filename='synthetic-A.txt'
let release,held=false,disabled=false
const gate=new Promise(resolve=>{release=resolve})
async function device(){
  const page=await browser.newPage({serviceWorkers:'block'})
  page.on('pageerror',()=>unexpected.push('pageerror'))
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url())
    if(disabled && req.url()===base){
      const response=await route.fetch()
      const body=(await response.text()).replace('name="guuu-access-import" content="enabled"','name="guuu-access-import" content="disabled"')
      return route.fulfill({response,body})
    }
    if(url.origin===other) return bucket(route,other,second)
    if(!held && url.origin===origin && req.method()==='PUT' && url.pathname.includes('/data/')){
      held=true
      await gate
    }
    return bucket(route,origin,objects)
  })
  if(disabled) await page.addInitScript(()=>{
    localStorage.setItem('guuu-access-import','enabled')
    history.replaceState(null,'','?guuu-access-import=enabled')
  })
  await page.goto(base)
  return page
}
async function connect(page,url,create=true){
  if(create) await page.selectOption('#mode','create')
  const fields={url,region:'eu-west-4',username:'demo',password:'fictional-secret',accessKey:'example',secretKey:'example-secret'}
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  if(create) await page.check('#remember-direct')
  await page.click('#connect')
  if(create){
    await page.check('#ack')
    await page.click('#continue')
  }
  await page.waitForSelector('#drive')
  return page.inputValue('#account')
}
try{
  const page=await device()
  await page.click('#start-link')
  assert.ok(await page.isEnabled('#paste-link-file'))
  await page.click('#paste-link-close')
  const a=await connect(page,origin)
  await openSettings(page,'account')
  await page.click('#add')
  const b=await connect(page,other)
  assert.notEqual(a,b)
  const snapshot=new Map(second)
  await page.selectOption('#account',a)
  const blocked=page.waitForRequest(req=>req.method()==='PUT' && req.url().startsWith(origin+'/') && req.url().includes('/data/'))
  await page.click('#import-toggle')
  const picker=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await picker).setFiles({name:filename,mimeType:'text/plain',buffer:Buffer.from('synthetic payload')})
  await blocked
  await page.waitForSelector('#transfer-list [data-state="running"]',{state:'attached'})
  await page.selectOption('#account',b)
  assert.equal(await page.locator('#transfer-list .transfer').count(),0)
  assert.ok(!(await page.textContent('#drive')).includes(filename))
  const published=page.waitForResponse(r=>r.request().method()==='PUT' && r.url().startsWith(origin+'/') && r.url().includes('/journal/'))
  release()
  assert.equal((await published).status(),200)
  assert.equal(await page.inputValue('#account'),b)
  assert.equal(await page.locator('#entries .entry').count(),0)
  assert.deepEqual(second,snapshot)
  await page.selectOption('#account',a)
  await page.locator('#entries .entry').filter({hasText:filename}).waitFor()
  assert.equal(await page.evaluate(async()=> (await (await import('./local-profiles.js')).listProfiles()).length),2)
  await page.context().close()

  // Simulate losing the local catalogue. The S3 service retains the same objects.
  disabled=true
  const fresh=await device()
  assert.equal(await fresh.evaluate(async()=> (await (await import('./local-profiles.js')).listProfiles()).length),0)
  await fresh.click('#start-link')
  assert.ok(await fresh.isDisabled('#paste-link-file'))
  assert.ok(await fresh.isHidden('#paste-link-file'))
  await fresh.locator('#paste-link-form').evaluate(form=>{
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(new File(['GUUU-ACCESS'],'demo.guuu'))
    form.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
  })
  assert.match(await fresh.textContent('#paste-preview'),/désactivé/)
  assert.ok(await fresh.isEditable('#paste-link-url'))
  await fresh.click('#paste-link-close')
  assert.ok(await fresh.isEnabled('#verify-file'))
  await connect(fresh,origin,false)
  await fresh.locator('#entries .entry').filter({hasText:filename}).waitFor()
  assert.deepEqual(second,snapshot)
  assert.deepEqual(unexpected,[])
  console.log('Profils isolés pendant import, reprise manuelle sur appareil vierge et import d’accès désactivé OK')
}finally{
  release()
  await browser.close()
}
