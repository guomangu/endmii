import {openSettings} from './settings-helper.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {base,origin,storage,objects,unexpected} from './mock-s3.mjs'

// Simulate two launcher ports by routing both to the same loopback fixture.
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'demo-access',
  secretKey:'demo-secret',password:'fictional-secret'}
let browser,requests=0
async function start(port){
  await browser?.close()
  browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  const page=await browser.newPage({serviceWorkers:'block'})
  const site='http://127.0.0.1:'+port+'/portable/'
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>unexpected.push(error.name))
  await page.addInitScript(()=>{
    window.databaseOpens=[]
    const open=IDBFactory.prototype.open
    IDBFactory.prototype.open=function(...args){
      window.databaseOpens.push(args[0])
      return open.apply(this,args)
    }
  })
  await page.route('**/*',async route=>{
    const req=route.request(),url=req.url()
    if(url.startsWith(site) && req.method()==='GET'){
      const response=await route.fetch({url:url.replace(site,base),maxRedirects:0})
      if(url===site){
        const body=(await response.text()).replace('<head>','<head><meta name="guuu-launcher" content="windows">')
        return route.fulfill({response,body})
      }
      return route.fulfill({response})
    }
    if(!url.startsWith(origin+'/')){
      unexpected.push('requête imprévue')
      return route.abort()
    }
    requests++
    return storage(route)
  })
  await page.goto(site)
  await page.waitForSelector('#import-windows-profile')
  assert.ok(await page.isHidden('#local-login'))
  return page
}
async function checkStorage(page){
  const allowed={'guuu-local-anchors-v2':'anchors','guuu-local-index-v1':'snapshots'}
  const opened=await page.evaluate(()=>window.databaseOpens)
  for(const name of opened) assert.ok(Object.hasOwn(allowed,name))
  const databases=await page.evaluate(()=>indexedDB.databases())
  for(const {name} of databases){
    assert.ok(Object.hasOwn(allowed,name))
    const {stores,keys,rows}=await page.evaluate(async name=>{
      const result=req=>new Promise((resolve,reject)=>{
        req.onsuccess=()=>resolve(req.result)
        req.onerror=()=>reject(req.error)
      })
      const db=await result(indexedDB.open(name))
      try{
        const stores=Array.from(db.objectStoreNames)
        const store=db.transaction(stores[0]).objectStore(stores[0])
        const [keys,rows]=await Promise.all([result(store.getAllKeys()),result(store.getAll())])
        return {stores,keys,rows}
      }finally{db.close()}
    },name)
    assert.deepEqual(stores,[allowed[name]])
    const encrypted=cipher=>assert.ok(cipher?.length>28)
    for(const row of rows){
      if(allowed[name]==='anchors'){
        assert.equal(row.schema,2)
        if(row.activeGen){
          assert.equal(row.active.generation,row.activeGen)
          assert.ok(rows.some(entry=>entry.generation===row.activeGen))
        }else encrypted(row.cipher)
      }else{
        assert.equal(row.schema,1)
        encrypted(row.active.cipher)
        if(row.previous) encrypted(row.previous.cipher)
      }
    }
    const saved=JSON.stringify([keys,rows])
    for(const value of Object.values(fields)) assert.ok(!saved.includes(value))
  }
  const data=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  for(const secret of [fields.password,fields.accessKey,fields.secretKey]) assert.ok(!data.includes(secret))
}
try{
  let page=await start(31621)
  await page.selectOption('#mode','create')
  assert.ok(!await page.isChecked('#remember-direct'))
  await page.check('#remember-direct')
  assert.ok(await page.isDisabled('#auto-direct'))
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  const filename='portability.txt'
  await page.click('#import-toggle')
  const chooser=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await chooser).setFiles({name:filename,mimeType:'text/plain',buffer:Buffer.from('Windows')})
  const entry=()=>page.locator('.entry').filter({hasText:filename})
  await entry().waitFor()
  const journal=[...objects.keys()].filter(key=>key.includes('/journal/'))
  assert.equal(journal.length,1)
  const [event]=journal
  await page.waitForLoadState('networkidle')
  await openSettings(page,'account')
  const download=page.waitForEvent('download')
  await page.click('#download-windows-profile')
  const file=await download
  const buffer=await readFile(await file.path())
  const profile=JSON.parse(buffer)
  assert.deepEqual(Object.keys(profile),['type','version','id','generation','salt','ciphertext'])
  assert.equal(profile.type,'GUUU-windows-profile-v1')
  for(const value of Object.values(fields)) assert.ok(!buffer.includes(value))
  await page.waitForLoadState('networkidle')
  await checkStorage(page)
  const before=requests,saved=new Map(objects)
  page=await start(31622)
  const load=data=>page.setInputFiles('#import-windows-profile',{name:'profile.json',mimeType:'application/json',buffer:data})
  await load(Buffer.from(JSON.stringify({...profile,auto:true})))
  await page.locator('#error').filter({hasText:'Profil incompatible'}).waitFor()
  assert.ok(await page.isHidden('#local-login'))
  await load(buffer)
  await page.waitForSelector('#local-login')
  assert.equal(await page.locator('#access input[type=password]:visible').count(),1)
  assert.ok(await page.isDisabled("#auto-local"))
  await page.fill('#local-password','wrong-password')
  await page.click('#unlock')
  await page.locator('#error').filter({hasText:'Mot de passe incorrect'}).waitFor()
  assert.equal(requests,before)
  // The exported profile must reject an otherwise valid but rolled-back vault.
  assert.ok(objects.delete(event))
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.locator('#error').filter({hasText:'Les données chiffrées du repère local v2 sont absentes ou altérées'}).waitFor()
  assert.ok(await page.isHidden('#drive'))
  assert.ok(requests>before)
  objects.set(event,saved.get(event))
  assert.deepEqual(objects,saved)
  await page.reload()
  await load(buffer)
  await page.waitForSelector('#local-login')
  const retry=requests
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  const missing=page.locator('#error').filter({hasText:'Les données chiffrées du repère local v2 sont absentes ou altérées'})
  await page.locator('#drive:visible').or(missing).waitFor()
  assert.ok(!await missing.isVisible(),'Le profil Windows importé sur le second port ne retrouve pas son repère local v2')
  assert.ok(await page.isVisible('#drive'))
  await entry().waitFor()
  assert.ok(requests>retry)
  await page.waitForLoadState('networkidle')
  const opened=requests
  // Synthetic persisted events exercise the handlers even with BFCache disabled.
  await page.evaluate(()=>{
    for(const name of ['pagehide','pageshow']) window.dispatchEvent(new PageTransitionEvent(name,{persisted:true}))
  })
  await page.waitForSelector('#import-windows-profile')
  assert.ok(await page.isHidden('#drive'))
  const list=()=>page.evaluate(async()=> (await import('./local-profiles.js')).listProfiles())
  assert.deepEqual(await list(),[])
  await load(buffer)
  await page.waitForSelector('#local-login')
  page.once('dialog',dialog=>dialog.accept())
  await page.click('#forget-local')
  await page.waitForSelector('#import-windows-profile')
  assert.deepEqual(await list(),[])
  await page.waitForLoadState('networkidle')
  await checkStorage(page)
  assert.equal(requests,opened)
  assert.deepEqual(objects,saved)
  assert.deepEqual(unexpected,[])
  console.log('Windows simulé OK · export, redémarrage, changement de port, import, retour historique et oubli')
}finally{await browser?.close()}
