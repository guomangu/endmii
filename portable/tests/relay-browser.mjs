import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {randomId} from '../crypto.js'
import {bucket,unexpected} from './mock-s3.mjs'

const chosen='https://guuv.fr',relay='https://guuu.fr',api=relay+'/portable/links'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:randomId(),secretKey:randomId(),password:randomId()}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
let phase='initialisation'
async function check(base){
  const site=new URL(base).origin,objects=new Map(),calls=[]
  const auth={id:randomId(),sender:randomId(),receiver:randomId()},state={}
  const page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(12000)
  page.on('pageerror',()=>unexpected.push('script'))
  async function intercept(route){
    const req=route.request(),url=req.url()
    if(req.method()==='GET' && url.startsWith(base)){
      const name=url.slice(base.length)||'index.html'
      assert.match(name,/^[a-z0-9-]+\.(js|css|html|webmanifest|png)$/)
      const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
      return route.fulfill({contentType:types[name.split('.').pop()],body:await readFile(new URL('../'+name,import.meta.url))})
    }
    if(new URL(url).origin===fields.url) return bucket(route,fields.url,objects)
    calls.push(url)
    assert.equal(req.method(),'POST')
    assert.ok(url.startsWith(api))
    const reply=json=>route.fulfill({json,headers:{'access-control-allow-origin':site}})
    const data=req.postDataJSON()
    for(const secret of [fields.password,fields.accessKey,fields.secretKey]) assert.ok(!req.postData().includes(secret))
    if(url===api){
      assert.ok(data.box)
      state[data.once?'kit':'share']=true
      return reply({id:randomId(),token:randomId(),readKey:randomId()})
    }
    if(url===api+'/pair'){
      assert.ok(data.offer)
      return reply(auth)
    }
    assert.equal(data.id,auth.id)
    assert.equal(data.key,auth.sender)
    if(url===api+'/pair/poll') return reply({})
    assert.equal(url,api+'/pair/cancel')
    return reply({ok:true})
  }
  await page.route('**/*',route=>intercept(route).catch(()=>{unexpected.push('route');return route.abort()}))
  await page.goto(base)
  phase='préférence'
  if(site!==chosen){
    // A v1 preference specified the site only. It never authorizes a relay.
    await page.evaluate(value=>localStorage.setItem('guuu:public-origin:v1',value),chosen)
    await page.reload()
  }
  const webBase=site===chosen?base:chosen+'/'
  const checkLink=(link,kind)=>link.startsWith(webBase+'#'+kind+'=') &&
    link.endsWith('.v2.'+Buffer.from(new URL(relay).hostname).toString('base64url'))
  await page.click('#link-origin-access')
  assert.equal(await page.inputValue('#link-origin'),webBase)
  assert.equal(await page.inputValue('#link-relay'),'')
  assert.ok(await page.isVisible('#link-origin-relay'))
  await page.click('#link-relay-advanced summary')
  await page.click('#relay-official')
  page.once('dialog',d=>d.accept())
  await page.click('#link-origin-save')
  await page.click('#link-origin-close')
  const preference=()=>page.evaluate(()=>JSON.stringify([localStorage.getItem('guuu:public-origin:v1'),localStorage.getItem('guuu:link-route:v3')]))
  const saved=await preference()
  assert.equal(saved,JSON.stringify([null,JSON.stringify({launchBase:webBase,origin:relay})]))
  async function confirmEach(selector){
    const before=calls.length
    for(const allow of [false,true]){
      let verified=false
      page.once('dialog',d=>{
        verified=d.type()==='confirm' && d.message().includes(chosen) && d.message().includes(relay)
        return allow?d.accept():d.dismiss()
      })
      await page.click(selector)
      assert.ok(verified)
      if(!allow) assert.equal(calls.length,before)
      assert.equal(await preference(),saved)
    }
  }
  phase='kit à usage unique'
  await page.click('#kit-manager > summary')
  const {password,...kitConfig}=fields
  await page.evaluate(async config=>{
    const {offerAccess}=await import('./handoff.js')
    const {encodeKit}=await import('./account-codec.js')
    offerAccess('kit-link',await encodeKit(config,'phrase secrète fictive'),config,'kit')
  },kitConfig)
  await confirmEach('#kit-link')
  await page.waitForSelector('#handoff-qr')
  assert.ok(state.kit && checkLink(await page.inputValue('#handoff-url'),'access'))
  assert.ok((await page.innerText('#handoff-service')).includes(relay))
  await page.click('#handoff-close')
  phase='coffre'
  await page.selectOption('#mode','create')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles({name:'demo.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
  await page.locator('.entry').filter({hasText:'demo.txt'}).waitFor()
  phase='partage'
  await page.click('#select-files')
  await page.check('.select-entry')
  await page.click('#share-selection')
  await page.check('#link-relay-mode')
  await page.selectOption('#link-ttl','3600')
  assert.ok((await page.innerText('#link-mode-help')).includes(relay))
  await confirmEach('#link-create')
  await page.waitForSelector('#link-qr')
  assert.ok(state.share && checkLink(await page.inputValue('#link-url'),'link'))
  await page.click('#link-close')
  phase='association'
  await page.reload()
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await openSettings(page,'devices')
  const poll=page.waitForRequest(api+'/pair/poll')
  await page.click('#pair-advanced > summary')
  await confirmEach('#pair-relay')
  await page.waitForSelector('#handoff-qr')
  await poll
  assert.ok(checkLink(await page.inputValue('#handoff-url'),'pair'))
  assert.ok((await page.innerText('#handoff-service')).includes(relay))
  const cancel=page.waitForRequest(api+'/pair/cancel')
  await page.click('#handoff-close')
  await cancel
  assert.equal(await preference(),saved)
  assert.equal(calls.filter(url=>url===api).length,2)
  assert.equal(calls.filter(url=>url===api+'/pair').length,1)
  assert.deepEqual(unexpected,[])
  await page.close()
}
try{
  for(const base of [chosen+'/',chosen+'/portable/','https://other.example.org/portable/']){
    await check(base)
    console.log('Relais simulé OK ·',base)
  }
}catch{throw Error('Échec du relais simulé · '+phase)}
finally{await browser.close()}
