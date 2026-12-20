import assert from 'node:assert/strict'
import {readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launchFixture} from './launch-fixture.mjs'

const dir=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const names=await readdir(dir)
const asset=name=>names.find(n=>n===name||n.endsWith('-'+name))
const modules=[asset('catalog-store.js'),asset('local-index.js')]
assert.ok(modules.every(Boolean))
const browser=await launchFixture({loopback:true})
try{
  const context=await browser.newContext({serviceWorkers:'block'})
  const origin='http://127.0.0.1:1420'
  await context.route('**/*',route=>{
    const url=new URL(route.request().url()), name=url.pathname.slice(1)
    if(url.origin!==origin) return route.abort()
    if(!name) return route.fulfill({contentType:'text/html',body:'<!doctype html><title>IDB</title>'})
    if(!/^[a-z0-9-]+\.js$/.test(name)) return route.abort()
    return route.fulfill({path:dir+'/'+name})
  })
  // Same origin, separate sessions. A second tab must consult the encrypted
  // result after winning the lock, without spending a second reservation.
  let calls=0
  await context.route('https://api.tvmaze.com/search/shows?q=Nord',route=>{
    calls++
    return route.fulfill({json:[{show:{name:'Nord',id:10}}],headers:{'access-control-allow-origin':'*'}})
  })
  const tabs=await Promise.all([context.newPage(),context.newPage()])
  const api=['catalog-transport.js','catalog-knowledge.js','local-index.js'].map(asset)
  await Promise.all(tabs.map(async page=>{
    await page.goto(origin)
    await page.evaluate(async ([transport,knowledge,backend])=>{
      const {configureOnline,onlineRequest,onlineStats}=await import('/'+transport)
      const {createKnowledge}=await import('/'+knowledge)
      const {createIdbIndexBackend}=await import('/'+backend)
      const key=await crypto.subtle.importKey('raw',new Uint8Array(32),'AES-GCM',false,['encrypt','decrypt'])
      const identity={origin:location.origin,prefix:'test',profileId:'synthetic'}
      const controller=new AbortController()
      const session={id:'synthetic',signal:controller.signal,access:'owner',
        openCatalogKnowledge:()=>createKnowledge(session,key,identity,createIdbIndexBackend())}
      const spec={provider:'tvmaze',operation:'search',taskId:'test',groupId:'series',allowed:()=>true,
        url:'https://api.tvmaze.com/search/shows?q=Nord'}
      window.lookup=async()=>{
        configureOnline(session,{enabled:true,profile:'standard',providers:['tvmaze']})
        const data=await (await onlineRequest(session,spec)).json()
        const {sent,hits}=onlineStats(session)
        controller.abort()
        return [data[0].show.name,sent,hits]
      }
    },api)
  }))
  const projections=await Promise.all(tabs.map(tab=>tab.evaluate(()=>window.lookup())))
  assert.deepEqual(projections.sort(),[['Nord',0,1],['Nord',1,0]])
  assert.equal(calls,1)
  console.log('A13 Chromium · deux onglets, une réservation HTTP simulée et une réutilisation chiffrée.')
  // Both writers reach the compare-and-set with the same previous generation.
  // Removing Web Locks in the fixture exercises IndexedDB atomicity directly.
  const gate=Promise.withResolvers()
  let arrived=0
  await context.exposeBinding('readyForCommit',()=>{
    if(++arrived===2) gate.resolve()
    return gate.promise
  })
  await Promise.all(tabs.map(async page=>{
    await page.goto(origin)
    await page.evaluate(async ([a,b])=>{
      Object.defineProperty(navigator,'locks',{value:undefined})
      const {createCatalog}=await import('/'+a)
      const {createIdbIndexBackend}=await import('/'+b)
      const key=await crypto.subtle.importKey('raw',new Uint8Array(32),'AES-GCM',false,['encrypt','decrypt'])
      const session={access:'owner',signal:new AbortController().signal,hasEntry:id=>id==='a'}
      const db=createIdbIndexBackend(), compare=db.compareSet
      db.compareSet=async (...args)=>{await window.readyForCommit();return compare(...args)}
      window.catalog=await createCatalog(session,key,{profileId:'synthetic',origin:location.origin,prefix:'test'},null,db)
      await window.catalog.load()
    },modules)
  }))
  const results=await Promise.all(tabs.map((page,i)=>page.evaluate(async title=>{
    try{
      await window.catalog.save([{id:'a',title,manual:true}],{title})
      return title
    }catch(error){
      if(!error.message.includes('modifié ailleurs')) throw error
      return null
    }
  },'Choix '+i)))
  assert.equal(arrived,2)
  assert.equal(results.filter(Boolean).length,1)
  for(const tab of tabs){
    const view=await tab.evaluate(()=>window.catalog.load())
    assert.equal(view.rows[0].title,results.find(Boolean))
    assert.equal(view.state.title,view.rows[0].title)
  }
  console.log('IndexedDB Chromium · deux onglets sans Web Locks, une seule publication, même décision et même curseur après relecture.')
}finally{await browser.close()}
