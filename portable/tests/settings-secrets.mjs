import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'
import {openSettings} from './settings-helper.mjs'

const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('pageerror'))
  await page.route('**/*',storage)
  await page.goto(base)
  await page.selectOption('#mode','create')
  for(const [id,value] of Object.entries({url:origin,region:'eu-west-4',username:'demo',
    accessKey:'demo',secretKey:'demo-secret',password:'synthetic-password'})) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')

  // Simulate populated descendants, including an unavailable platform
  // keyring, without granting consent or asking a real password manager.
  const seed=category=>page.locator('#category-'+category).evaluate(panel=>{
    const inputs=panel.querySelectorAll('input[type=password]')
    for(const input of inputs)input.value='synthetic-draft'
    return inputs.length
  })
  const cleared=category=>page.waitForFunction(name=>Array.from(
    document.querySelectorAll('#category-'+name+' input[type=password]')
  ).every(input=>input.value===''),category)
  const close=category=>page.click('#category-'+category+' > summary')
  await openSettings(page,'storage')
  await page.click('#migration-controls > summary')
  await page.fill('#migration-url','https://copy.s3.example.invalid')
  assert.equal(await seed('storage'),3)
  await openSettings(page,'backup')
  await page.click('#vault-controls > summary')
  assert.equal(await seed('backup'),8)
  await close('backup')
  await cleared('backup')
  assert.ok(await page.locator('#migration-secretKey').evaluate(input=>!!input.value))
  await close('storage')
  await cleared('storage')
  assert.ok(await page.locator('#migration-url').evaluate(input=>!!input.value))
  await openSettings(page,'security')
  assert.equal(await seed('security'),1)
  await close('security')
  await cleared('security')
  for(const destination of ['shares','files']){
    for(const category of ['storage','security','backup']){
      await openSettings(page,category)
      assert.ok(await seed(category))
    }
    await page.click('#nav-'+destination)
    for(const category of ['storage','security','backup'])await cleared(category)
  }
  assert.deepEqual(unexpected,[])
  console.log('AUTH-06 · abandon des secrets par rubrique et destination OK')
}finally{await browser.close()}
