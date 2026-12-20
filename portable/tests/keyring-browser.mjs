import {consent} from './validated-consent.mjs'
import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'

// Real injected JS, synthetic native store. Nothing reaches secret-tool.
const inject=(await readFile(new URL('../../desktop/src/keyring.js',import.meta.url),'utf8'))
  .replace('__ROOT__',base).replace('__CAP__','test-capability')
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',
  secretKey:'demo-secret',password:'fictional-secret'}
let profiles=[],secret,loads=0,blocked=false,denyRead=false,denySave=false,denyDelete=false,available=true
function native({cap,op,data}){
  assert.equal(cap,'test-capability')
  if(op==='available') return available?true:null
  if(op==='status') return available?'ready':'missing-tool'
  if(op==='readProfiles') return profiles
  if(op==='writeProfiles'){
    assert.deepEqual(data.previous,profiles)
    for(const value of Object.values(fields)) assert.ok(!JSON.stringify(data.next).includes(value))
    profiles=data.next
    return true
  }
  const row=profiles[0]
  assert.equal(data.id,row.id)
  assert.equal(data.generation,row.generation)
  if(op==='deletePassword'){
    if(denyDelete) return null
    secret=undefined
    return true
  }
  if(op==='suspendPassword'){blocked=true;return true}
  assert.ok(row.auto)
  if(op==='savePassword'){
    if(denySave) return null
    assert.equal(data.password,fields.password)
    secret=data.password
    blocked=false
    return true
  }
  assert.equal(op,'loadPassword')
  assert.ok(!blocked && !row.suspended)
  loads++
  return denyRead?null:secret??null
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const context=await browser.newContext({serviceWorkers:'block'})
let page
async function start(url=base,auto=true){
  await page?.close()
  page=await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>unexpected.push(error.name))
  await page.route('**/*',storage)
  await page.exposeFunction('nativeTest',message=>{
    try{return native(message)}catch(error){unexpected.push(error.message);return null}
  })
  await page.addInitScript({content:`
    globalThis.guuuAutoUnlock=${auto}
    window.webkit={messageHandlers:{guuuKeyring:{postMessage:async raw=>{
      const msg=JSON.parse(raw)
      window.guuuKeyringReturn(msg.id,await window.nativeTest(msg))
    }}}};
    ${inject}
  `})
  await page.goto(url)
}
async function approve(){
  await consent(page,'accept',fields.url,async()=>{
    assert.deepEqual(profiles,[])
    assert.equal(secret,undefined)
    assert.match(await page.innerText('#validated-warning'),/session déverrouillée/)
  })
}
try{
  await start()
  await page.selectOption('#mode','create')
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.check('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.uncheck('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  assert.ok(!await page.isChecked('#auto-direct'))
  await page.check('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  const recovery=await page.inputValue('#recovery-key')
  assert.deepEqual(profiles,[])
  assert.equal(secret,undefined)
  await page.click('#continue')
  await approve()
  await page.waitForSelector('#drive')
  assert.deepEqual(unexpected,[])
  assert.equal(secret,fields.password)
  await start(base+'?external=1')
  await page.waitForSelector('#remember-direct')
  assert.ok(!await page.evaluate(()=>!!window.guuuKeyringReturn))
  await start(base,false)
  await page.waitForSelector('#local-login')
  assert.equal(loads,0)
  await start()
  await page.waitForSelector('#drive')
  assert.equal(loads,1)
  // History restoration requires manual authentication despite automatic startup.
  await page.evaluate(()=>{
    for(const name of ['pagehide','pageshow']) window.dispatchEvent(new PageTransitionEvent(name,{persisted:true}))
  })
  await page.waitForSelector('#local-login')
  assert.ok(await page.isHidden('#drive'))
  assert.equal(profiles[0].suspended,false)
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(loads,1)
  await page.click('#lock')
  await page.waitForSelector('#local-login')
  assert.equal(profiles[0].suspended,true)
  await start()
  await page.waitForSelector('#local-login')
  assert.equal(loads,1)
  assert.ok(!await page.isChecked('#auto-local'))
  await page.check('#auto-local')
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(profiles[0].suspended,false)
  await start()
  await page.waitForSelector('#drive')
  assert.equal(loads,2)
  await openSettings(page,'security')
  denyDelete=true
  await page.uncheck('#auto-enabled')
  await page.locator('#error').filter({hasText:'Suppression non confirmée'}).waitFor()
  assert.equal(profiles[0].auto,false)
  assert.equal(secret,fields.password)
  denyDelete=false
  await page.uncheck('#auto-enabled')
  await page.locator('#auto-feedback').filter({hasText:'retiré'}).waitFor()
  assert.ok(await page.isVisible('#auto-setting'))
  assert.ok(!await page.isChecked('#auto-enabled'))
  assert.equal(secret,undefined)
  assert.equal(profiles[0].auto,false)
  available=false
  await start()
  await page.locator('#auto-local-help').filter({hasText:'secret-tool'}).waitFor()
  assert.ok(await page.isDisabled('#auto-local'))
  assert.equal(loads,2)
  available=true
  await page.click('#local-login .keyring-retry')
  await page.check('#auto-local')
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(secret,fields.password)
  assert.ok(profiles[0].auto && !profiles[0].suspended)
  await openSettings(page,'security')
  await page.uncheck('#auto-enabled')
  await page.locator('#auto-feedback').filter({hasText:'retiré'}).waitFor()
  await page.check('#auto-enabled')
  await page.fill('#auto-password','invalid-password')
  await page.click('#auto-save')
  await page.locator('#auto-feedback').filter({hasText:'non confirmé'}).waitFor()
  assert.equal(secret,undefined)
  await page.check('#auto-enabled')
  await page.fill('#auto-password',fields.password)
  await page.click('#auto-save')
  await page.locator('#auto-feedback').filter({hasText:'sauvegardé'}).waitFor()
  assert.equal(secret,fields.password)
  await page.click('#disconnect')
  await page.waitForSelector('#local-login')
  assert.equal(secret,undefined)
  assert.equal(profiles[0].auto,false)
  assert.equal(profiles[0].suspended,false)
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#forget-local')
  await page.waitForSelector('#url')
  assert.deepEqual(profiles,[])
  // The keyring becomes unavailable after consent but before secret storage.
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.check('#remember-direct')
  await page.click('#connect')
  await page.waitForSelector('#validated-consent')
  denySave=true
  await approve()
  await page.waitForSelector('#drive')
  await page.locator('#status').filter({hasText:'Mot de passe non confirmé'}).waitFor()
  denySave=false
  assert.equal(secret,undefined)
  assert.equal(profiles.length,1)
  assert.equal(profiles[0].auto,false)
  await start()
  await page.waitForSelector('#local-login')
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#forget-local')
  await page.waitForSelector('#url')
  assert.deepEqual(profiles,[])
  // A transient keyring failure leaves recovery available for the selected profile.
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.check('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.click('#connect')
  await approve()
  await page.waitForSelector('#drive')
  assert.equal(secret,fields.password)
  denyRead=true
  await start()
  await page.locator('#error').filter({hasText:'Ouverture automatique indisponible'}).waitFor()
  assert.equal(loads,3)
  assert.equal(secret,fields.password)
  denyRead=false
  await page.click('#recover-local')
  for(const [id,value] of Object.entries({...fields,password:recovery})) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.waitForSelector('#drive')
  assert.equal(secret,undefined)
  assert.equal(profiles.length,1)
  assert.equal(profiles[0].auto,false)
  assert.deepEqual(unexpected,[])
  console.log('Pont Linux simulé OK : consentement, URL exacte, reprise, suspension, retrait du secret et oubli')
}finally{await browser.close()}
