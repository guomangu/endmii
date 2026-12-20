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
        '<link rel="stylesheet" href="/style.css"><main id="catalog-home"></main><aside id="catalog-progress"></aside>'})
      if(/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(10000);let workers=0
  page.on('worker',()=>workers++)
  await page.goto(origin)
  await page.evaluate(async()=>{
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const files=[{id:'f',parent:'',name:'Orbite.2024.mkv'},{id:'d',parent:'',folder:true,name:'[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]'},
      ...Array.from({length:10},(_,i)=>({id:'s'+i,parent:'d',name:'[Refrain] Hunter x Hunter (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv'}))]
    const index=new Map(files.map(row=>[row.id,row]))
    for(const file of files) Object.defineProperty(file,'blob',{get(){throw Error('Original interdit')}})
    const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const start=async()=>{
      const view=mount(session,{index:()=>index,report:e=>{throw e}})
      await view.load()
      return view
    }
    const first=await start()
    await first.start(null)
    first.close()
    const store=await session.openMediaCatalog()
    const {rows,state}=await store.load()
    const film=rows.find(row=>row.id==='f')
    await store.save([{...film,manual:true,tags:{genre:['Science-fiction'],universe:['Les Confins']}}],state)
    store.close()
    let view=await start()
    window.reopen=async()=>{view.close();view=await start()}
  })
  await context.setOffline(true)
  const cards=name=>page.locator('.mc-card').filter({hasText:name})
  await cards('Orbite').nth(1).waitFor()
  for(const label of ["Science-fiction","Les Confins"]){
    const rail=page.locator("h3").filter({hasText:label}).locator("xpath=../following-sibling::*[1]")
    assert.equal(await rail.locator(".mc-card").filter({hasText:"Orbite"}).count(),1)
  }
  await page.screenshot({path:'target/qa-v2/orbite-'+width+'.png',fullPage:true})
  const panel=page.locator('.mc-organize')
  await panel.locator('summary').click()
  const group=panel.locator("select").first()
  await group.selectOption('series')
  await cards('Hunter').first().waitFor()
  const button=text=>page.getByRole('button',{name:text,exact:true})
  await panel.getByText('Enregistrer cette vue',{exact:true}).click()
  await page.getByLabel('Nom de la collection dynamique').fill('Mes séries')
  await button('Enregistrer cette vue').last().click()
  await button('Ouvrir cette vue').waitFor()
  await page.evaluate(()=>window.reopen())
  await panel.locator('summary').click()
  await panel.getByText('Enregistrer cette vue',{exact:true}).click()
  await button('Ouvrir cette vue').click()
  assert.equal(await group.inputValue(),'series')
  await cards('Hunter').first().click()
  await page.getByText(/Numérotation absolue · 10 source/).first().waitFor()
  assert.equal(await page.getByText(/Numéro absolu \d+/).count(),10)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  assert.ok(workers>0)
  await context.close()
  console.log('OK',width,'px · Orbite, vue hors ligne, 10 épisodes')
}
import {mkdir} from 'node:fs/promises'
await mkdir('target/qa-v2',{recursive:true})
const browser=await launchFixture()
try{for(const width of [1366,390]) await verify(browser,width)}
finally{await browser.close()}
