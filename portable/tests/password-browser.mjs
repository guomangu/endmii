import {encodeKit} from '../account-codec.js'
import {consent} from './validated-consent.mjs'
import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,unexpected} from './mock-s3.mjs'
import {randomId} from '../crypto.js'
import {guardRoutes,closeRouted,closeRoutes} from './guarded-routes.mjs'

// Intercept HTTPS locally and replace the browser manager before any app code.
const site='https://drive.example.invalid/portable/'
const fields={url:origin,region:'eu-west-4',username:'demo-owner',
  accessKey:randomId(),secretKey:randomId(),password:randomId()}
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
const stores=[],gets=[]
let requests=0,mode='ok'
async function device(available=true,url=site,context){
  context??=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}})
  const page=await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  await guardRoutes(page,async route=>{
    const req=route.request()
    if(req.url().startsWith(url) && req.method()==='GET'){
      const response=await route.fetch({url:req.url().replace(url,base),maxRedirects:0})
      return route.fulfill({response})
    }
    if(!req.url().startsWith(origin+'/')){
      unexpected.push('destination imprévue')
      return route.abort()
    }
    requests++
    return storage(route)
  })
  await page.exposeFunction('managerCall',(op,value)=>{
    if(op==='store'){
      stores.push(value)
      return mode==='denied'?false:true
    }
    gets.push(value)
    if(mode==='denied') return false
    if(mode==='cancelled') return null
    const saved=stores[0]
    return {...saved,id:mode==='other'?'GUUU-'+'0'.repeat(64):saved.id}
  })
  await page.addInitScript(available=>{
    const credential=class {constructor(data){Object.assign(this,data,{type:'password'})}}
    Object.defineProperty(window,'PasswordCredential',{value:available?credential:undefined})
    const call=async(op,value)=>{
      const result=await window.managerCall(op,value)
      if(result===false) throw new DOMException('Denied','NotAllowedError')
      return result
    }
    Object.defineProperty(navigator,'credentials',{value:{store:v=>call('store',v),get:v=>call('get',v)}})
  },available)
  await page.goto(url)
  await page.waitForSelector('#remember-direct',{state:'attached'})
  return page
}
async function inspect(page){
  const data=await page.evaluate(async()=>{
    const profiles=await (await import('./local-profiles.js')).listProfiles()
    const rows=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('guuu-local-profiles')
      request.onerror=()=>reject(request.error)
      request.onsuccess=()=>{
        const db=request.result
        const read=db.transaction('profiles').objectStore('profiles').getAll()
        read.onsuccess=()=>resolve(read.result)
        read.onerror=()=>reject(read.error)
        db.close()
      }
    })
    return {profiles,text:JSON.stringify([localStorage,sessionStorage,rows])}
  })
  for(const secret of [fields.password,fields.accessKey,fields.secretKey]) assert.ok(!data.text.includes(secret))
  assert.equal(data.profiles.length,1)
  assert.equal(data.profiles[0].auto,false)
  return 'GUUU-'+data.profiles[0].id
}
try{
  for(const page of [await device(false),await device(true,'https://appassets.androidplatform.net/portable/')]){
    await page.check('#remember-direct')
    assert.ok(await page.isDisabled('#auto-direct'))
    await closeRouted(page)
  }
  const page=await device()
  await page.selectOption('#mode','create')
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.check('#remember-direct')
  assert.ok(!await page.isChecked('#auto-direct'))
  assert.ok(await page.isDisabled('#auto-direct'))
  await page.uncheck('#remember-direct')
  assert.ok(!await page.isChecked('#auto-direct') && await page.isDisabled('#auto-direct'))
  await page.check('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  assert.equal(stores.length,0)
  // The empty catalog's last listing follows consent and can outlive Drive rendering.
  const listed=page.waitForResponse(response=>{
    const url=new URL(response.url())
    return url.origin===origin && response.request().method()==='GET' &&
      url.searchParams.get('prefix')?.endsWith('/catalog/v1/') && response.ok()
  })
  await page.click('#continue')
  await consent(page,'accept',fields.url,async()=>{
    assert.equal(stores.length,0)
    assert.match(await page.innerText('#validated-warning'),/gestionnaire/)
    assert.deepEqual(await page.evaluate(async()=> (await import('./local-profiles.js')).listProfiles()),[])
  })
  await page.waitForSelector('#drive')
  const id=await inspect(page)
  assert.equal(stores.length,1)
  assert.ok(stores[0].id===id && stores[0].password===fields.password)
  assert.deepEqual(Object.keys(stores[0]).sort(),['id','name','password','type'])
  assert.equal(await (await listed).finished(),null)
  const before=requests
  await page.reload()
  await page.waitForSelector('#browser-fill')
  assert.equal(await page.inputValue('#local-browser-id'),id)
  assert.ok(!await page.isChecked('#auto-local'))
  assert.equal(gets.length,0)
  assert.equal(await page.getAttribute('#local-password','autocomplete'),'current-password')
  await page.fill('#local-password','saisie en cours')
  await page.click('#browser-unlock')
  await page.locator('#error').filter({hasText:'Effacez la saisie'}).waitFor()
  assert.equal(await page.inputValue('#local-password'),'saisie en cours')
  assert.equal(gets.length,0)
  await page.fill('#local-password','')
  for(mode of ['cancelled','denied','other']){
    await page.click('#browser-fill')
    await page.locator('#error').filter({hasText:mode==='other'?'Aucun mot de passe correspondant à ce profil':'Demande annulée.'}).waitFor()
    assert.equal(await page.inputValue('#local-password'),'')
  }
  mode='ok'
  await page.click('#browser-fill')
  await page.waitForFunction(()=>!!document.querySelector('#local-password').value)
  assert.ok(await page.inputValue('#local-password')===fields.password)
  assert.deepEqual(gets,Array(4).fill({password:true,mediation:'required'}))
  assert.equal(requests,before)
  assert.ok(await page.isHidden('#drive'))
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(stores.length,1)
  await page.reload()
  await page.click('#browser-unlock')
  await page.waitForSelector('#drive')
  assert.deepEqual(gets,Array(5).fill({password:true,mediation:'required'}))
  assert.equal(stores.length,1)
  await openSettings(page,'security')
  await page.check('#auto-enabled')
  await page.fill('#auto-password',fields.password)
  await page.click('#auto-cancel')
  assert.equal(await page.inputValue('#auto-password'),'')
  assert.equal(stores.length,1)
  mode='denied'
  await page.check('#auto-enabled')
  await page.fill('#auto-password',fields.password)
  await page.click('#auto-save')
  await page.locator('#auto-feedback').filter({hasText:'non confirmée'}).waitFor()
  assert.equal(stores.length,2)
  assert.ok(await page.isVisible('#drive'))
  mode='ok'
  await page.click('#lock')
  await page.check('#silent-local')
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.equal(stores.length,3)
  assert.ok(stores.every(v=>v.id===id && v.password===fields.password))
  await inspect(page)
  await page.reload()
  await page.waitForSelector('#drive')
  assert.deepEqual(gets.at(-1),{password:true,mediation:'silent'})
  // Two tabs share the same origin, profile and persisted grant.
  const second=await device(true,site,page.context())
  await second.waitForSelector('#drive')
  assert.deepEqual(gets.slice(5),Array(2).fill({password:true,mediation:'silent'}))
  await page.click('#lock')
  await page.waitForSelector('#local-login')
  await second.waitForSelector('#local-login')
  assert.ok(await second.isHidden('#drive'))
  await second.reload()
  await second.waitForSelector('#local-login')
  assert.equal(gets.length,7)
  await closeRouted(second)
  await page.reload()
  await page.waitForSelector('#local-login')
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  await page.reload()
  await page.waitForSelector('#local-login')
  assert.equal(gets.length,7)
  // Another device receives only the encrypted kit, never the consent.
  await closeRouted(page)
  const fresh=await device()
  const {password,...coordinates}=fields
  const phrase=randomId()
  const kit=await encodeKit(coordinates,phrase)
  await fresh.click('#kit-access > summary')
  await fresh.setInputFiles('#quick-file',{name:'kit.guuuaccount',mimeType:'application/octet-stream',
    buffer:Buffer.from(await kit.arrayBuffer())})
  for(const [key,value] of Object.entries({url:fields.url,user:fields.username,phrase,pass:password}))
    await fresh.fill('#quick-'+key,value)
  await fresh.check('#remember-quick')
  assert.ok(await fresh.isDisabled('#auto-quick'))
  await fresh.click('#quick-submit')
  await consent(fresh,'escape',fields.url,async()=>{
    assert.equal(stores.length,3)
    assert.deepEqual(await fresh.evaluate(async()=> (await import('./local-profiles.js')).listProfiles()),[])
  })
  await fresh.waitForSelector('#drive')
  await inspect(fresh)
  await fresh.reload()
  await fresh.waitForSelector('#local-login')
  assert.equal(await fresh.inputValue('#local-password'),'')
}finally{
  // Finish intercepted requests on every remaining tab before reporting success.
  await closeRoutes(browser)
}
assert.equal(stores.length,3)
assert.equal(gets.length,7)
assert.deepEqual(unexpected,[])
console.log('Gestionnaire HTTPS simulé OK · absence, consentement, refus, correspondance et remplissage à la demande et verrouillage inter-onglets')
