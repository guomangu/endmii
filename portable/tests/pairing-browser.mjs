import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {randomId} from '../crypto.js'
import {bucket,objects,unexpected} from './mock-s3.mjs'

const web='https://links.example.org/portable/'
const site='https://guuu.fr',custom='https://relay.example.org',base=site+'/portable/'
const fields={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
  accessKey:randomId(),secretKey:randomId(),password:randomId()}
const auth={id:randomId(),sender:randomId(),receiver:randomId()}
const state={}
let phase='initialisation',attempts=0,receiverCalls=0,reads=0,expected=custom
async function intercept(route,receiver){
  const request=route.request(),url=new URL(request.url())
  if(request.method()==='GET' && [site,new URL(web).origin].includes(url.origin) && /^\/portable\/([a-z0-9-]+\.(js|css))?$/.test(url.pathname)){
    const name=url.pathname.split('/').pop()||'index.html'
    const contentType=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html'
    return route.fulfill({contentType,body:await readFile(new URL('../'+name,import.meta.url))})
  }
  if(url.origin===fields.url){
    if(receiver){
      assert.equal(request.method(),'GET')
      assert.ok(state.box)
      reads++
    }
    return bucket(route,fields.url,objects)
  }
  const api=expected+'/portable/links/pair'
  assert.equal(request.method(),'POST')
  assert.ok(url.href.startsWith(api))
  const reply=(json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':site}})
  if(receiver) receiverCalls++
  const {offer,id,key,box}=request.postDataJSON()
  for(const secret of [fields.accessKey,fields.secretKey,fields.password]) assert.ok(!request.postData().includes(secret))
  if(url.href===api && !receiver){
    attempts++
    if(attempts===1) return reply({},501)
    if(attempts===2) return route.abort('failed')
    state.offer=offer
    return reply(auth)
  }
  assert.equal(id,auth.id)
  assert.equal(key,receiver?auth.receiver:auth.sender)
  if(url.href===api+'/poll') return reply(receiver?{offer:state.offer,box:state.box}:{answer:state.answer,accept:state.accept})
  if(url.href===api+'/answer' && receiver && !state.answer) state.answer=box
  else if(url.href===api+'/accept' && receiver && !state.accept) state.accept=box
  else if(url.href===api+'/deliver' && !receiver && state.accept && !state.box) state.box=box
  else if(url.href!==api+'/cancel') throw Error('Opération de relais inattendue')
  return reply({ok:true})
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
async function device(receiver){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:receiver?320:1440,height:840}})
  page.setDefaultTimeout(15000)
  page.on('pageerror',()=>unexpected.push('script'))
  await page.route('**/*',route=>intercept(route,receiver).catch(()=>{unexpected.push('requête');return route.abort()}))
  await page.goto(base)
  return page
}
try{
  const owner=await device(false),receiver=await device(true)
  phase='configuration du domaine'
  await owner.click('#link-origin-access')
  await owner.fill('#link-origin',web)
  await owner.click('#link-relay-advanced summary')
  await owner.fill('#link-relay',custom)
  await owner.click('#link-relay-advanced summary')
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  await owner.reload()
  await owner.selectOption('#mode','create')
  for(const [id,value] of Object.entries(fields)) await owner.fill('#'+id,value)
  await owner.click('#connect')
  await owner.check('#ack')
  await owner.click('#continue')
  await openSettings(owner,'devices')
  await owner.click('#pair-advanced > summary')
  async function relayChoice(selector,allow=true){
    let verified=false
    owner.once('dialog',d=>{
      verified=d.type()==='confirm' && d.message().includes(expected)
      return allow?d.accept():d.dismiss()
    })
    await owner.click(selector)
    assert.ok(verified)
  }
  await relayChoice('#pair-relay',false)
  assert.equal(attempts,0)
  for(const n of [1,2]){
    phase=n===1?'réponse 501':'réseau indisponible'
    await relayChoice('#pair-relay')
    await owner.waitForSelector('#handoff-retry')
    assert.equal(attempts,n)
    assert.ok(await owner.isVisible('#handoff-dialog[open]'))
    assert.ok(await owner.isHidden('#handoff-result'))
    assert.ok(!await owner.inputValue('#handoff-url'))
    assert.ok((await owner.innerText('#handoff-service')).includes(custom))
    assert.match(await owner.innerText('#handoff-status'),/passerelle|CORS/)
    if(n===1){
      await owner.click('#handoff-settings')
      assert.equal(await owner.inputValue('#link-origin'),web)
      assert.equal(await owner.inputValue('#link-relay'),custom)
      await owner.click('#link-origin-close')
    }
  }
  phase='réessai et QR'
  await relayChoice('#handoff-retry')
  await owner.waitForSelector('#handoff-qr')
  assert.ok(await owner.locator('#handoff-qr').evaluate(canvas=>{
    const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    return pixels.some((v,i)=>i%4===0 && v===0) && pixels.some((v,i)=>i%4===0 && v===255)
  }))
  const link=await owner.inputValue('#handoff-url')
  assert.ok(link.startsWith(web+'#pair=') && link.endsWith('.v2.'+Buffer.from('relay.example.org').toString('base64url')))
  assert.ok((await owner.innerText('#pair-origin')).includes(fields.url))
  phase='ouverture sur le site de réception'
  const other=await device(true)
  for(const accept of [false,true]){
    await other.goto('about:blank')
    let confirmed=false
    other.once('dialog',d=>{
      confirmed=d.message().includes(custom) && d.message().includes(web)
      return accept?d.accept():d.dismiss()
    })
    await other.goto(link)
    await other.waitForSelector(accept?'#handoff-open':'#error:not(:empty)')
    assert.ok(confirmed && other.url()===web)
    assert.equal(receiverCalls,0)
  }
  await other.close()
  phase='confirmation du relais tiers'
  await receiver.click('#open-link-access')
  for(const accept of [false,true]){
    await receiver.fill('#paste-link-url',link)
    let confirmed=false
    receiver.once('dialog',d=>{
      confirmed=d.message().includes(custom) && d.message().includes(web)
      return accept?d.accept():d.dismiss()
    })
    await receiver.click('#paste-link-open')
    assert.ok(confirmed)
    assert.equal(receiverCalls,0)
  }
  phase='comparaison des codes'
  await receiver.click('#handoff-open')
  await receiver.waitForSelector('#pair-approve')
  await owner.waitForSelector('#pair-approve')
  const code=await owner.innerText('#pair-code')
  assert.match(code,/^\d{4} \d{4} \d{4}$/)
  assert.ok(code===await receiver.innerText('#pair-code'))
  assert.ok((await receiver.innerText('#pair-origin')).includes(fields.url))
  assert.ok((await receiver.innerText('#handoff-service')).includes(custom))
  await receiver.click('#pair-approve')
  assert.ok(!state.box)
  await owner.click('#pair-approve')
  phase='connexion sur le second appareil'
  await receiver.waitForSelector('#pair-password')
  for(const id of ['#remember-pair','#auto-pair']) assert.ok(!await receiver.isChecked(id))
  assert.equal(reads,0)
  await receiver.fill('#pair-password',fields.password)
  await receiver.click('#pair-login')
  await receiver.waitForSelector('#drive')
  assert.ok(reads>0)
  assert.deepEqual(await receiver.evaluate(async()=> (await import('./local-profiles.js')).listProfiles()),[])
  phase='retour au domaine par défaut'
  await owner.click('#handoff-close')
  await openSettings(owner,'advanced')
  await owner.click('#settings > summary')
  await owner.click('#link-origin-drive')
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-reset')
  assert.equal(await owner.inputValue('#link-origin'),site+'/s/')
  await owner.click('#link-relay-advanced summary')
  assert.equal(await owner.inputValue('#link-relay'),'')
  await owner.click('#relay-official')
  owner.once('dialog',d=>d.accept())
  await owner.click('#link-origin-save')
  await owner.click('#link-origin-close')
  expected=site
  for(const key of Object.keys(state)) delete state[key]
  await relayChoice('#pair-relay')
  await owner.waitForSelector('#handoff-qr')
  assert.ok((await owner.inputValue('#handoff-url')).startsWith(site+'/s/#pair='))
  await owner.click('#handoff-close')
  assert.equal(attempts,4)
  assert.deepEqual(unexpected,[])
  console.log('Association simulée OK · 501, réseau, reprise, QR, double accord, connexion et retour au domaine par défaut')
}catch{
  // Never emit a private link, code or credential in browser failure reports.
  throw Error('Association simulée en échec · '+phase)
}finally{await browser.close()}
