import {consent} from './validated-consent.mjs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,unexpected,objects} from './mock-s3.mjs'

// Real injected JS, synthetic native store. Nothing reaches secret-tool.
const inject=(await readFile(new URL('../../desktop/src/keyring.js',import.meta.url),'utf8'))
  .replace('__ROOT__',base).replace('__CAP__','test-capability')
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',
  secretKey:'demo-secret',password:'fictional-secret'}
let profiles=[],secret,loads=0,blocked=false,denyWrite=false,expectedAccess,denials=0
function native({cap,op,data}){
  assert.equal(cap,'test-capability')
  if(op==='available') return true
  if(op==='status') return 'ready'
  if(op==='readProfiles') return profiles
  if(op==='writeProfiles'){
    assert.deepEqual(data.previous,profiles)
    for(const value of Object.values(fields)) assert.ok(!JSON.stringify(data.next).includes(value))
    if(denyWrite) return null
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
let browser,page,context
async function start(){
 await page?.close()
 browser??=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
 context??=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}})
 page=await context.newPage()
 page.setDefaultTimeout(15000)
 page.on('pageerror',e=>unexpected.push(e.name))
 await page.route('**/*',route=>{
   const url=route.request().url()
   if(url.startsWith(base)){
     const file=url.slice(base.length)||'index.html'
     assert.match(file,/^[a-zA-Z0-9._-]+$/)
     return route.fulfill({path:fileURLToPath(new URL('../'+file,import.meta.url))})
   }
   if(url.startsWith(origin+'/')){
     const auth=route.request().headers().authorization||''
     if(auth.includes('Credential=denied-key/')){
       denials++
       return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'}})
     }
     if(expectedAccess && !auth.includes('Credential='+expectedAccess+'/')){
       unexpected.push('Paire inattendue')
       return route.abort()
     }
   }
   return storage(route)
 })
  await page.exposeFunction('nativeTest',message=>{
    try{return native(message)}catch(error){unexpected.push(error.name);return null}
  })
  await page.addInitScript({content:`
    globalThis.guuuAutoUnlock=true
    window.webkit={messageHandlers:{guuuKeyring:{postMessage:async raw=>{
      const msg=JSON.parse(raw)
      window.guuuKeyringReturn(msg.id,await window.nativeTest(msg))
    }}}};
    ${inject}
  `})

 await page.goto(base)
}
async function create(policy,user){
 await page.waitForSelector('#url')
 await page.selectOption('#mode','create')
 if(policy!=='none')await page.check('#remember-direct')
 assert.ok(await page.isDisabled('#auto-direct'))
 for(const [id,value] of Object.entries({...fields,username:user})) await page.fill('#'+id,value)
 await page.click('#connect')
 await page.check('#ack')
 await page.click('#continue')
 if(policy!=='none') await consent(page,policy==='automatic'?'accept':'escape',fields.url,()=>{
   assert.deepEqual(profiles,[])
   assert.equal(secret,undefined)
 })
 await page.waitForSelector('#drive')
}
async function rotate(snapshot){
  const original=structuredClone(profiles)
  const replacement={accessKey:'rotated-key',secretKey:'rotated-secret',password:fields.password}
  async function edit(){
    await start()
    await page.fill('#local-password',fields.password)
    await page.click('#edit-local')
    await page.waitForSelector('#accessKey')
    assert.ok(await page.isChecked('#remember-direct'))
    assert.ok(!await page.isChecked('#auto-direct'))
  }
  async function submit(pair){
    for(const [id,value] of Object.entries(pair)) await page.fill('#'+id,value)
    page.once('dialog',dialog=>dialog.accept())
    await page.click('#connect')
  }
  async function manual(){
    await consent(page,'skip',fields.url,()=>{
      assert.deepEqual(profiles,original)
      assert.equal(secret,undefined)
    })
  }
  // Saving the same vault from the ordinary form must not create another profile.
  await start()
  await page.click('#other-vault')
  await page.check('#remember-direct')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await manual()
  await page.waitForSelector('#drive')
  await page.locator('#status').filter({hasText:'Profil existant conservé'}).waitFor()
  assert.deepEqual(profiles,original)
  await edit()
  await submit({...replacement,accessKey:'denied-key'})
  await page.waitForSelector('#error:not(:empty)')
  assert.ok(denials>0 && await page.isHidden('#drive'))
  for(const id of Object.keys(replacement)) assert.equal(await page.inputValue('#'+id),'')
  assert.deepEqual(profiles,original)
  expectedAccess=replacement.accessKey
  denyWrite=true
  await submit(replacement)
  await manual()
  await page.waitForSelector('#drive')
  await page.locator('#status').filter({hasText:'non sauvegardés'}).waitFor()
  assert.deepEqual(profiles,original)
  denyWrite=false
  await edit()
  await submit(replacement)
  await manual()
  await page.locator('.entry').filter({hasText:'dossier-A.txt'}).waitFor()
  assert.equal(profiles.length,1)
  assert.equal(profiles[0].id,original[0].id)
  assert.notEqual(profiles[0].generation,original[0].generation)
  assert.equal(profiles[0].auto,false)
  for(const value of Object.values(replacement)) assert.ok(!JSON.stringify(profiles).includes(value))
  await start()
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.locator('.entry').filter({hasText:'dossier-A.txt'}).waitFor()
  assert.deepEqual(objects,snapshot)
  assert.deepEqual(unexpected,[])
  expectedAccess=undefined
  console.log('Rotation S3 · refus distant, écriture locale refusée, remplacement et réouverture OK')
}
try{
for(const policy of ['none','manual','automatic']){
 // Each policy gets an isolated device. Reopening its window retains the encrypted v2 anchor.
 await context?.close()
 context=undefined
 objects.clear();profiles=[];secret=undefined;blocked=false;loads=0
 await start()
 await create(policy,fields.username)
 await page.click('#import-toggle')
 const chooser=page.waitForEvent('filechooser')
 await page.click('#upload-files')
 await (await chooser).setFiles({name:'dossier-A.txt',mimeType:'text/plain',buffer:Buffer.from('test A')})
 await page.locator('.entry').filter({hasText:'dossier-A.txt'}).waitFor()
 const snapshot=new Map([...objects].map(([k,b])=>[k,Buffer.from(b)]))
 for(let i=0;i<2;i++){
  await start()
  if(policy==='none'){
    await page.waitForSelector('#url')
    assert.equal(profiles.length,0);assert.equal(secret,undefined)
    assert.ok(await page.isHidden('#drive'))
    for(const [id,value] of Object.entries(fields))await page.fill('#'+id,value)
    await page.click('#connect')
  }else if(policy==='manual'){
    await page.waitForSelector('#local-login')
    assert.equal(profiles.length,1);assert.equal(secret,undefined)
    await page.fill('#local-password',fields.password)
    await page.click('#unlock')
  }
  await page.waitForSelector('#drive')
  await page.locator('.entry').filter({hasText:'dossier-A.txt'}).waitFor()
  assert.equal(loads,policy==='automatic'?i+1:0)
  assert.deepEqual(objects,snapshot)
  assert.deepEqual(unexpected,[])
  console.log(policy,i+1,'OK')
 }
 if(policy==='manual') await rotate(snapshot)
}
await page.click('#lock')
await page.waitForSelector('#local-login')
await start()
await page.waitForSelector('#local-login')
assert.equal(loads,2)
assert.ok(profiles[0].suspended)
await page.fill('#local-password',fields.password)
await page.click('#unlock')
await page.waitForSelector('#drive')
await page.click('#disconnect')
await page.waitForSelector('#local-login')
assert.equal(secret,undefined)
assert.equal(profiles[0].auto,false)
page.once('dialog',d=>d.accept())
await page.click('#forget-local')
await page.waitForSelector('#url')
assert.deepEqual(profiles,[])
await create('none','demo-second')
assert.ok(!(await page.locator('body').innerText()).includes('dossier-A.txt'))
assert.equal(await page.locator('.entry').count(),0)
assert.deepEqual(unexpected,[])
console.log('LOCK_DISCONNECT_FORGET_B_OK')
}finally{await browser?.close()}
