// Chromium, actual module worker + encrypted records in a memory backend.
// No application account, audio/video bytes or external network required.
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

async function verify(browser,width){
  const context=await browser.newContext({viewport:{width,height:800}})
  const requests=[]
  const page=await context.newPage()
  const origin='http://127.0.0.1:1420'
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><main id="catalog-home"></main><aside id="catalog-progress"></aside>'})
      if(/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(12000)
  await page.goto(origin)
  await page.evaluate(async files=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const db=createMemoryIndexBackend(),index=new Map(files.map(f=>[f.id,f]))
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const session={access:'owner',revision:1,signal:new AbortController().signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const view=mount(session,{index:()=>index,report:e=>{throw e},
      play:(entries,selected=entries[0])=>{window.result=[entries.map(e=>e.id),selected.id]}})
    await view.load()
    await view.start(null)
  },deepFiles())
  await page.locator('.mc-saga-card').filter({hasText:/ghost in the shell/i}).click()
  const works=page.locator('.mc-grid .mc-card')
  await works.first().waitFor()
  assert.equal(await works.count(),3)
  assert.equal(await works.filter({hasText:/laughing man/i}).count(),1)
  const order=await works.evaluateAll(cards=>cards.flatMap(card=>card.dataset.type==='series'?
    ['ep1','ep2','ep3']:/laughing man/i.test(card.textContent)?['ova']:['film']))
  await page.getByRole('button',{name:'Lire la saga',exact:true}).click()
  assert.deepEqual(await page.evaluate(()=>window.result),[order,order[0]])
  await works.filter({hasText:'3 épisodes'}).click()
  const play=page.locator('.mc-units').getByRole('button',{name:'Lire',exact:true})
  await play.nth(1).click()
  assert.deepEqual(await page.evaluate(()=>window.result),[['ep1','ep2','ep3'],'ep2'])
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  console.log(width,'px · saga mixte et lecture du deuxième épisode OK')
  await context.close()
}
import {deepFiles} from './deep-fixture.mjs'
const browser=await launchFixture()
try{for(const width of [1366,390]) await verify(browser,width)}
finally{await browser.close()}
