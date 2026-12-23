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
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(12000);let workers=0
  page.on('worker',()=>workers++)
  await page.goto(origin)
  await page.evaluate(async()=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const files=[{id:'a',folder:true,name:'Animes',parent:''},{id:'b',folder:true,name:'Bleach',parent:'a'},{id:'c',folder:true,name:"04- Karakura's Battle",parent:'b'},
      ...['Bleach-167-Aube','Bleach_168_Midi','169'].map((name,i)=>({name:name+'.mp4',id:'v'+i,parent:'c'}))]
    const index=new Map(files.map(row=>[row.id,row]))
    for(const file of files) Object.defineProperty(file,'blob',{get(){throw Error('Original interdit')}})

    let view
    const runScan=async()=>{
      view?.close()
      const {mount}=await import('/catalog-ui.js')
      const {createCatalog}=await import('/catalog-store.js')
      const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
        openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
      const start=async()=>{
        view=mount(session,{index:()=>index,center:()=>'Vidéos',play:(files,selected)=>window.played={queue:files.map(f=>f.id),selected:selected.id},report:e=>{throw e}})
        await view.load()
      }
      await start()
      await view.start(null)
      view.close()
      await start()
    }
    await runScan()
  })
  await context.setOffline(true)
  await page.getByRole('group',{name:'Bleach',exact:true})
    .getByRole('button',{name:'Bleach 3 épisodes',exact:true}).click()
  const arc=page.locator('.mc-unit-group').filter({hasText:"Karakura's Battle"})
  await arc.waitFor()
  assert.equal(await arc.locator('.mc-version').count(),3)
  await arc.locator('.mc-version').filter({hasText:'Ép. 168'}).getByRole('button',{name:'Lire',exact:true}).click()
  assert.deepEqual(await page.evaluate(()=>window.played),{queue:['v0','v1','v2'],selected:'v1'})
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  assert.ok(workers>0)
  await context.close()
  console.log('V5 · Vidéos → Bleach → arc 04 → épisode 168',width)
}
const browser=await launchFixture()
try{
  for(const width of [1366,390]) await verify(browser,width)
}finally{await browser.close()}
