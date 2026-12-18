import {consent} from './validated-consent.mjs'
import {openSettings} from './settings-helper.mjs'
import {desktopAction} from "./desktop-action-browser.mjs"
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {randomId} from '../crypto.js'
import {bucket,objects,unexpected} from './mock-s3.mjs'

// Two independent app sessions. Neither the destination website nor a relay
// should be contacted, even when S3 refuses the initial conditional PUT.
const app='https://app.example.org/portable/',web='https://share.example.org/'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:'example-access',secretKey:randomId(),password:randomId()}
const exchanges=new Map(),written=[]
let phase='initialisation',deny=true,receiverCalls=0,authenticated=0
async function intercept(route,receiver){
  const req=route.request(),url=new URL(req.url()),method=req.method()
  if(method==='GET' && url.origin===new URL(app).origin && /^\/portable\/([a-z0-9-]+\.(js|css|webmanifest|png))?$/.test(url.pathname)){
    const name=url.pathname.split('/').pop()||'index.html'
    const types={js:'text/javascript',css:'text/css',html:'text/html',webmanifest:'application/manifest+json',png:'image/png'}
    return route.fulfill({contentType:types[name.split('.').pop()],body:await readFile(new URL('../'+name,import.meta.url))})
  }
  assert.equal(url.origin,fields.url)
  if(receiver) receiverCalls++
  if(!url.pathname.includes('/pair/')){
    if(receiver){
      assert.ok(written.includes('deliver'))
      assert.equal(method,'GET')
      assert.ok(req.headers().authorization?.includes('Credential='+fields.accessKey+'/'))
      authenticated++
    }
    return bucket(route,fields.url,objects)
  }
  const key=url.pathname,slot=key.split('/').pop()
  assert.match(key,/^\/guuu-portable-v1\/[a-f0-9]{64}\/pair\/[a-f0-9]{64}\/(offer|answer|accept|deliver)$/)
  const reply=(status,body='')=>route.fulfill({status,body,headers:{
    'access-control-allow-origin':new URL(app).origin,'access-control-expose-headers':'ETag',etag:'"fixture"'}})
  if(method==='DELETE'){
    assert.ok(!receiver && slot==='offer' && req.headers()['if-match']==='"fixture"')
    exchanges.delete(key)
    return reply(204)
  }
  assert.equal(method,receiver===['answer','accept'].includes(slot)?'PUT':'GET')
  assert.ok(!req.headers().authorization && !req.headers().referer && !req.headers().cookie)
  assert.equal(url.searchParams.get('X-Amz-Expires'),'120')
  assert.match(url.searchParams.get('X-Amz-Signature'),/^[a-f0-9]{64}$/)
  if(method==='GET') return exchanges.has(key)?reply(200,exchanges.get(key)):reply(404)
  assert.equal(req.headers()['if-none-match'],'*')
  if(deny) return reply(403)
  if(exchanges.has(key)) return reply(412)
  const data=req.postDataBuffer()
  assert.equal(data.length,16384)
  assert.ok(!data.includes(fields.secretKey) && !data.includes(fields.password))
  exchanges.set(key,data)
  written.push(slot)
  return reply(200)
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(receiver){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:receiver?320:1440,height:840}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('script'))
  page.on('dialog',async dialog=>{
    if(dialog.type()==='confirm' && dialog.message().includes(web) && !receiver) await dialog.accept()
    else{unexpected.push('confirmation imprévue');await dialog.dismiss()}
  })
  await page.route('**/*',route=>intercept(route,receiver).catch(()=>{unexpected.push('réseau');return route.abort()}))
  if(receiver) await page.addInitScript(()=>{
    window.saved=[]
    window.BarcodeDetector=class{
      static getSupportedFormats(){return ['qr_code']}
      detect(bitmap){return bitmap.width && bitmap.height?[{rawValue:window.scanned}]:[]}
    }
    Object.defineProperty(window,'PasswordCredential',{value:class {constructor(data){Object.assign(this,data,{type:'password'})}}})
    Object.defineProperty(navigator,'credentials',{value:{store:async v=>{window.saved.push(v);return v},get:async()=>window.saved[0]}})
  })
  await page.goto(app)
  return page
}
try{
  const owner=await device(false),receiver=await device(true)
  await owner.click('#link-origin-access')
  await owner.fill('#link-origin',web)
  assert.ok(await owner.isHidden('#link-relay'))
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  await owner.selectOption('#mode','create')
  for(const [id,value] of Object.entries(fields)) await owner.fill('#'+id,value)
  await owner.click('#connect')
  await owner.check('#ack')
  await owner.click('#continue')
  await openSettings(owner,'devices')
  phase='refus S3 sans repli'
  assert.ok(await owner.isHidden('#pair-relay'))
  await owner.click('#pair-start')
  await owner.waitForSelector('#handoff-retry')
  assert.match(await owner.innerText('#handoff-status'),/Aucun relais/)
  assert.equal(exchanges.size,0)
  assert.deepEqual(unexpected,[])
  deny=false
  phase='annulation avant livraison'
  await owner.click('#handoff-retry')
  await owner.waitForSelector('#handoff-qr')
  const cancelled=await owner.inputValue('#handoff-url')
  const removal=owner.waitForResponse(r=>r.request().method()==='DELETE' && r.status()===204)
  await owner.click('#handoff-close')
  await removal
  assert.equal(exchanges.size,0)
  phase='émission QR'
  await owner.click('#pair-start')
  await owner.waitForSelector('#handoff-qr')
  const link=await owner.inputValue('#handoff-url')
  assert.ok(link!==cancelled && link.startsWith(web+'#pair=s3.'))
  assert.ok(!link.includes(fields.secretKey) && !link.includes(fields.password))
  assert.ok(await owner.locator('#handoff-qr').evaluate(canvas=>canvas.width>1 && canvas.height>1))
  phase='bouton bureau'
  await desktopAction(browser,web,link,'handoff-dialog')
  phase='collage et consentement S3'
  for(const accept of [false,true]){
    await receiver.click('#open-link-access')
    if(accept){
      const png=await owner.locator('#handoff-qr').screenshot()
      await receiver.evaluate(value=>{window.scanned=value},link)
      await receiver.setInputFiles('#paste-link-scan',{name:'qr.png',mimeType:'image/png',buffer:png})
      await receiver.locator('#paste-preview').filter({hasText:'Association d’appareil'}).waitFor()
      assert.ok(await receiver.inputValue('#paste-link-url')===link)
    }else await receiver.fill('#paste-link-url',link)
    await receiver.click('#paste-link-open')
    await receiver.waitForSelector('#handoff-open')
    assert.ok((await receiver.innerText('#handoff-service')).includes(fields.url))
    assert.equal(receiverCalls,0)
    await receiver.click(accept?'#handoff-open':'#handoff-close')
  }
  phase='comparaison et double accord'
  await receiver.waitForSelector('#pair-approve')
  await owner.waitForSelector('#pair-approve')
  const code=await owner.innerText('#pair-code')
  assert.match(code,/^\d{4} \d{4} \d{4}$/)
  assert.ok(code===await receiver.innerText('#pair-code'))
  assert.deepEqual(written,['offer','offer','answer'])
  const accept=receiver.waitForResponse(r=>r.request().method()==='PUT' && new URL(r.url()).pathname.endsWith('/accept'))
  await receiver.click('#pair-approve')
  await accept
  assert.deepEqual(written,['offer','offer','answer','accept'])
  await owner.click('#pair-approve')
  phase='ouverture manuelle'
  await receiver.waitForSelector('#pair-password')
  for(const id of ['#remember-pair','#auto-pair']) assert.ok(!await receiver.isChecked(id))
  assert.equal(await receiver.inputValue('#pair-password'),'')
  assert.equal(authenticated,0)
  assert.deepEqual(written,['offer','offer','answer','accept','deliver'])
  phase='nettoyage après échec'
  const profiles=()=>receiver.evaluate(async()=> (await import('./local-profiles.js')).listProfiles())
  await receiver.check('#remember-pair')
  assert.ok(await receiver.isDisabled('#auto-pair'))
  await receiver.fill('#pair-password',randomId())
  await receiver.click('#pair-login')
  await receiver.locator('#handoff-status').filter({hasText:'Connexion impossible'}).waitFor()
  assert.equal(await receiver.inputValue('#pair-password'),'')
  for(const id of ['#remember-pair','#auto-pair']) assert.ok(!await receiver.isChecked(id))
  assert.equal(await receiver.evaluate(()=>window.saved.length),0)
  assert.deepEqual(await profiles(),[])
  phase='sauvegarde après validation'
  await receiver.check('#remember-pair')
  assert.ok(await receiver.isDisabled('#auto-pair'))
  await receiver.fill('#pair-password',fields.password)
  await receiver.click('#pair-login')
  await consent(receiver,'accept',fields.url,async()=>{
    assert.equal(await receiver.evaluate(()=>window.saved.length),0)
    assert.deepEqual(await profiles(),[])
  })
  await receiver.waitForSelector('#drive')
  assert.ok(authenticated>0)
  assert.equal((await profiles()).length,1)
  assert.ok(await receiver.evaluate(pass=>window.saved.length===1 && window.saved[0].password===pass,fields.password))
  phase='reprise du profil'
  await receiver.reload()
  await receiver.waitForSelector('#local-login')
  await receiver.fill('#local-password',fields.password)
  await receiver.click('#unlock')
  await receiver.waitForSelector('#drive')
  assert.deepEqual(unexpected,[])
  console.log('Association directe S3 simulée OK · refus, annulation, QR, collage, double accord, nettoyage, sauvegarde et reprise')
}catch{
  throw Error('Association S3 simulée en échec · '+phase)
}finally{await browser.close()}
