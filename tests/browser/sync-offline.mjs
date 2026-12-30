import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {startSyncLab} from './sync-lab.mjs'

const lab=await startSyncLab()
const browser=await chromium.launch()
const first=await browser.newContext()
const second=await browser.newContext()
const secret='essai hors ligne local'
const title='Carnet confidentiel.txt'
const text='Version locale inédite'
const remote='Mise à jour distante'
const errors=[]
const status=(page,pattern)=>page.locator('#status').filter({hasText:pattern}).waitFor()
const value=(page,id,expected)=>page.waitForFunction(([id,expected])=>document.querySelector(id).value===expected,[id,expected])

async function login(context){
  const page=await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  await page.goto(lab.url)
  await page.fill('#password',secret)
  await page.click('#unlock')
  await page.waitForFunction(()=>!document.querySelector('#workspace').hidden && !document.querySelector('#workspace').inert)
  return page
}
async function select(page,expected){
  await page.locator('#list button').filter({hasText:title}).click()
  await value(page,'#editor',expected)
}
async function change(page,content){
  await page.fill('#editor',content)
  await status(page,/Brouillon enregistré sur cet appareil/)
}
async function inspect(page){
  const dump=await page.evaluate(async()=>{
    const read=req=>new Promise((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    const db=await read(indexedDB.open('guuu-sync-drafts-v1'))
    try{
      const store=db.transaction('drafts').objectStore('drafts')
      const entries=await Promise.all([read(store.getAllKeys()),read(store.getAll())])
      return JSON.stringify(entries,(_,v)=>v instanceof ArrayBuffer || ArrayBuffer.isView(v) ?
        new TextDecoder().decode(v):v)
    }finally{db.close()}
  })
  assert.ok(dump.length>100)
  for(const token of [text,title,secret,remote]) assert.equal(dump.includes(token),false)
}
try{
  let a=await login(first)
  await first.setOffline(true)
  await a.fill('#name',title)
  await change(a,text)
  await inspect(a)
  await a.close()
  await first.setOffline(false)
  a=await login(first)
  assert.equal(await a.inputValue('#editor'),text)
  assert.equal(await a.inputValue('#name'),title)
  await a.click('#create')
  await status(a,'Note créée')
  const b=await login(second)
  await select(b,text)
  const stale=await login(first)
  await select(stale,text)
  await first.setOffline(true)
  const originalCount=lab.provider.objects.size
  await change(a,'Première saisie')
  await change(a,text+'…')
  await inspect(a)
  await stale.fill('#editor','Ne doit pas remplacer la saisie')
  await stale.waitForSelector('#status[data-error=true]')
  assert.match(await stale.textContent('#status'),/brouillon/i)
  await stale.click('#lock')
  await stale.close()
  assert.equal(lab.provider.objects.size,originalCount)
  await a.close()
  await change(b,remote)
  await b.click('#save')
  await status(b,'Version enregistrée')
  await first.setOffline(false)
  a=await login(first)
  await select(a,text+'…')
  await value(a,'#remote',remote)
  assert.equal(await a.locator('#compare').isVisible(),true)
  await a.click('#resolve')
  await status(a,'Version enregistrée')
  await b.click('#refresh')
  await value(b,'#editor',text+'…')
  await a.close()
  a=await login(first)
  await select(a,text+'…')
  assert.equal(await a.locator('#compare').isVisible(),false)

  // Inject the browser quota exception at the actual IDB write, without filling the disk.
  await change(a,'Dernier brouillon confirmé')
  await a.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
      if(this.name!=='drafts') return put.apply(this,args)
      IDBObjectStore.prototype.put=put
      throw new DOMException('Limite de test','QuotaExceededError')
    }
    const area=document.querySelector('#editor')
    area.value='X'.repeat(1024*1024)
    area.dispatchEvent(new Event('input'))
  })
  await a.waitForSelector('#status[data-error=true]')
  assert.match(await a.textContent('#status'),/brouillon non enregistré/i)
  assert.equal((await a.inputValue('#editor')).length,1024*1024)
  assert.match(await a.textContent('#status'),/quota/i)
  await a.click('#lock')
  await a.locator('#password').waitFor()
  assert.equal(await a.inputValue('#editor'),'')
  await a.close()
  a=await login(first)
  await select(a,'Dernier brouillon confirmé')
  await a.evaluate(async()=>{
    const {openDrafts}=await import('/documents/sync-drafts.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const opts={key,signal:new AbortController().signal}
    const [x,y,z]=await Promise.all(['a','a','b'].map(letter=>openDrafts({...opts,space:letter.repeat(64)})))
    try{
      const item={parent:null,name:'Test.txt',bytes:new Uint8Array([97])}
      await x.read('new')
      await y.read('new')
      await x.save('new',item)
      if(await z.read('new')) throw Error('Mélange des espaces')
      await x.clear('new')
      let blocked=false
      try{await y.save('new',item)}catch(e){blocked=e.status===409}
      if(!blocked) throw Error('Réécriture périmée après effacement')
    }finally{for(const d of [x,y,z]) d.close()}
  })
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'hors ligne, reprise, parent distant, concurrence, quota et isolation OK')
}finally{
  await browser.close()
  await lab.close()
}
