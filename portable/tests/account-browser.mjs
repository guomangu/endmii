import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {encodeKit} from '../account-codec.js'
import {accountId} from '../engine.js'
import {randomId} from '../crypto.js'

const base='http://127.0.0.1:1420/portable/'
const url='https://demo.s3.eu-west-4.idrivee2.com', username='titulaire'
const password=randomId(),phrase=randomId()
const blob=await encodeKit({url,username,region:'',accessKey:randomId(),secretKey:randomId()},phrase)
const buffer=Buffer.from(await blob.arrayBuffer())
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
try {
  const page=await browser.newPage({viewport:{width:320,height:780},serviceWorkers:'block'})
  let unexpected=0
  page.on('pageerror',()=>unexpected++)
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(base) && route.request().method()==='GET') return route.continue()
    unexpected++
    return route.abort()
  })
  await page.goto(base)
  await page.click('#kit-manager summary')
  await page.fill('#kit-bucket','demo')
  await page.fill('#kit-user',username)
  await page.fill('#kit-url',url)
  const pending=page.waitForEvent('download')
  await page.click('#kit-policy')
  const policy=JSON.parse(await readFile(await (await pending).path(),'utf8'))
  assert.ok(JSON.stringify(policy).includes(await accountId({url,username})))
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true)
  await page.click('#kit-manager summary')
  await page.click('#kit-access > summary')
  await page.check('#quick-create')
  for(const [origin,user,pass,expected] of [
    [url,username,phrase,/différent/],
    [url+'.invalid',username,password,/non confirmé/],
    [url,username+'2',password,/non confirmé/],
    [url+'@example.invalid',username,password,/origine HTTPS/]
  ]){
    await page.locator('#quick-file').setInputFiles({name:'kit.guuuaccount',mimeType:'application/octet-stream',buffer})
    for(const [key,value] of Object.entries({phrase,url:origin,user,pass,confirm:pass}))
      await page.fill('#quick-'+key,value)
    await page.click('#quick-submit')
    await page.waitForSelector('#quick-result[data-error=true]')
    assert.match(await page.textContent('#quick-result'),expected)
    for(const [key,value] of Object.entries({pass,phrase,confirm:pass}))
      assert.equal(await page.inputValue('#quick-'+key),value)
    assert.equal(await page.locator('#quick-file').evaluate(el=>el.files.length),1)
    assert.equal(await page.isChecked('#kit-consent'),false)
  }
  await page.click('#kit-access > summary')
  await page.waitForFunction(()=>!document.querySelector('#quick-pass').value)
  for(const key of ['pass','phrase','confirm','file']) assert.equal(await page.inputValue('#quick-'+key),'')
  assert.equal(unexpected,0)
  console.log('Politique téléchargée et refus du kit avant toute requête distante OK')
} finally { await browser.close() }
