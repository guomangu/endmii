import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'

// Real injected JS, synthetic native store. Nothing reaches secret-tool.
const inject=(await readFile(new URL('../../desktop/src/keyring.js',import.meta.url),'utf8'))
  .replace('__ROOT__',base).replace('__CAP__','test-capability')
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',
  secretKey:'demo-secret',password:'fictional-secret'}
let profiles=[],secret,loads=0,blocked=false
function native({cap,op,data}){
  assert.equal(cap,'test-capability')
  if(op==='available') return true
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
    secret=undefined
    return true
  }
  if(op==='suspendPassword'){blocked=true;return true}
  assert.ok(row.auto)
  if(op==='savePassword'){
    assert.equal(data.password,fields.password)
    secret=data.password
    blocked=false
    return true
  }
  assert.equal(op,'loadPassword')
  assert.ok(!blocked && !row.suspended)
  loads++
  return secret??null
}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
let page
async function start(url=base){
  await page?.close()
  page=await browser.newPage({serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>unexpected.push(error.name))
  await page.route('**/*',storage)
  await page.exposeFunction('nativeTest',message=>{
    try{return native(message)}catch(error){unexpected.push(error.message);return null}
  })
  await page.addInitScript({content:`
    window.webkit={messageHandlers:{guuuKeyring:{postMessage:async raw=>{
      const msg=JSON.parse(raw)
      window.guuuKeyringReturn(msg.id,await window.nativeTest(msg))
    }}}};
    ${inject}
  `})
  await page.goto(url)
}
try{
  await start()
  await page.selectOption('#mode','create')
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.check('#remember-direct')
  await page.check('#auto-direct')
  await page.uncheck('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  assert.ok(!await page.isChecked('#auto-direct'))
  await page.check('#remember-direct')
  await page.check('#auto-direct')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  assert.deepEqual(profiles,[])
  assert.equal(secret,undefined)
  await page.click('#continue')
  await page.waitForSelector('#drive')
  assert.deepEqual(unexpected,[])
  assert.equal(secret,fields.password)
  await start(base+'?external=1')
  await page.waitForSelector('#remember-direct')
  assert.ok(!await page.evaluate(()=>!!window.guuuKeyringReturn))
  assert.equal(loads,0)
  await start()
  await page.waitForSelector('#drive')
  assert.equal(loads,1)
  await page.click('#lock')
  await page.waitForSelector('#local-login')
  assert.equal(profiles[0].suspended,true)
  await start()
  await page.waitForSelector('#local-login')
  assert.equal(loads,1)
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(profiles[0].suspended,false)
  await start()
  await page.waitForSelector('#drive')
  assert.equal(loads,2)
  await page.click('#account-tools summary')
  await page.uncheck('#auto-enabled')
  await page.waitForSelector('#auto-setting',{state:'hidden'})
  assert.equal(secret,undefined)
  assert.equal(profiles[0].auto,false)
  await start()
  await page.waitForSelector('#local-login')
  assert.equal(loads,2)
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#forget-local')
  await page.waitForSelector('#url')
  assert.deepEqual(profiles,[])
  assert.deepEqual(unexpected,[])
  console.log('Pont Linux simulé OK : consentement, URL exacte, reprise, suspension, retrait du secret et oubli')
}finally{await browser.close()}
