// Chromium, actual module worker + encrypted records in a memory backend.
// No application account, audio/video bytes or external network required.
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
const browser=await launchFixture()
const vault=new Map(),requests=[],errors=[]
let release,blocked=false
const gate=new Promise(resolve=>release=resolve)
const writes=()=>[...vault.keys()].filter(k=>k.startsWith('catalog/v1/')).length
async function instance(name,offline=false){
  const traffic={list:0,get:0,put:0,bytes:0}
  const context=await browser.newContext()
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
  page.on('pageerror',err=>errors.push(err.message))
  page.setDefaultTimeout(10000)
  await page.exposeFunction('exchange',async(method,path,data)=>{
    traffic[method]++
    if(method==='list') return [...vault.keys()].filter(k=>k.startsWith(path))
    if(method==='get'){
      traffic.bytes+=vault.get(path).length
      return vault.get(path)
    }
    if(!blocked&&path.startsWith('catalog/v1/')){
      blocked=true
      await gate
    }
    traffic.bytes+=data.length
    vault.set(path,data)
  })
  await page.goto(origin)
  await page.evaluate(async({name,offline})=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.importKey('raw',new Uint8Array(32),'AES-GCM',false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const {createResumeStore}=await import('/catalog-resume-store.js')
    const {createKnowledge}=await import('/catalog-knowledge.js')
    const {createArtCache}=await import('/catalog-art.js')
    const identity={profileId:name,prefix:'test',origin:'localhost'}
    const files=[{id:'a',folder:true,name:'Vidéos',parent:''},
      ...['Aube','Matin','Soir'].map((title,i)=>({id:'v'+i,parent:'a',thumbnail:i===0,name:title+' (2011).mkv'}))]
    window.steps=[]
    window.scans=0
    const remote={
      list(path){if(offline) throw new TypeError('Failed to fetch');return exchange('list',path)},
      get:async path=>new Uint8Array(await exchange('get',path)),
      put:(path,data)=>exchange('put',path,[...data])
    }
    const session={id:'synthetic',access:'owner',revision:1,signal:controller.signal,entries:files,
      hasEntry:id=>files.some(f=>f.id===id),
      async refreshCatalogIndex(){scans++;return {partial:false,at:Date.now()}},
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db),
      openResumeStore:()=>createResumeStore(session,key,identity,db),
      openCatalogArt:()=>createArtCache(session,key,identity,db),
      openMediaCatalog:()=>createCatalog(session,key,identity,remote,db)}
    if(name==='A'){
      const seed=await session.openMediaCatalog()
      await seed.load()
      await seed.save([],{metadataTaskId:crypto.randomUUID(),consentChosen:true,remoteCatalog:true,
        savedViews:[{title:'Aurore',shared:true,tab:'Bibliothèque',term:'Aube',facets:{}}]})
      seed.close()
    }
    window.project=async()=>{
      const store=await session.openMediaCatalog()
      try{
        const {rows,state}=await store.load()
        const fields=['id','title','group','relations','episodes','season','editorial','saga','collection','edition','manual']
        return {views:state.savedViews,order:state.order,rows:rows.sort((a,b)=>a.id.localeCompare(b.id))
          .map(row=>Object.fromEntries(fields.map(key=>[key,row[key]]))),
          cards:Array.from(document.querySelectorAll('.mc-card b'),node=>node.textContent)}
      }finally{store.close()}
    }
    const ready=new Promise(resolve=>window.showImage=resolve)
    async function localArt(file){
      if(file.id!=='v0') throw Error('Miniature absente')
      if(name==='B') await ready
      const canvas=document.createElement('canvas')
      return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
    }
    let view
    window.openView=async()=>{
      view?.close()
      view=mount(session,{localArt,index:()=>new Map(files.map(f=>[f.id,f])),
        mediaProgress:s=>{
          if(!s) return
          steps.push(s)
        },report:()=>{throw Error('Échec du catalogue')}})
      await view.load()
    }
    window.scan=()=>view.start(['a'])
    window.online=()=>{offline=false;dispatchEvent(new Event('online'))}
    await openView()
  },{name,offline})
  return {page,traffic}
}
try{
  const {page:a,traffic}=await instance('A')
  const first=a.evaluate(()=>scan())
  await a.waitForFunction(()=>steps.at(-1)?.phase==='publish')
  await new Promise(resolve=>setTimeout(resolve,5100))
  assert.ok(blocked)
  assert.equal(await a.evaluate(()=>steps.at(-1).phase),'publish')
  assert.doesNotMatch(await a.locator('#catalog-progress').innerText(),/100\s*%|analyse terminée/i)
  release()
  await first
  const phases=await a.evaluate(()=>steps.map(s=>s.phase))
  assert.deepEqual([...new Set(phases)],['sync','inventory','publish','project','present','done'])
  const count=writes(),before=traffic.put
  assert.ok(count>0)
  await a.locator('.mc-card').filter({hasText:'Aube'}).first().click()
  await a.getByText('Corriger l’identification',{exact:true}).click()
  const input=a.getByLabel('Titre corrigé')
  await input.focus()
  const second=a.evaluate(()=>scan())
  await a.waitForFunction(()=>steps.at(-1)?.summary?.includes('affichage en attente'))
  const focused=await input.inputValue()
  await new Promise(resolve=>setTimeout(resolve,300))
  assert.equal(await input.inputValue(),focused)
  assert.equal(await a.evaluate(()=>steps.at(-1).phase),'present')
  assert.ok(await input.evaluate(el=>el===document.activeElement))
  await input.blur()
  await second
  await a.getByText('← Retour',{exact:true}).click()
  assert.equal(await a.evaluate(()=>steps.at(-1).phase),'done')
  assert.equal(writes(),count)
  assert.equal(traffic.put,before)
  const {page:b,traffic:cost}=await instance('B')
  const received=page=>page.waitForFunction(()=>steps.at(-1)?.phase==='received')
  await received(b)
  const snapshot=page=>page.evaluate(()=>project())
  assert.deepEqual(await snapshot(b),await snapshot(a))
  assert.equal((await snapshot(b)).views[0].title,'Aurore')
  if(browser.browserType().name()==='chromium'){
    const cdp=await b.context().newCDPSession(b)
    await cdp.send('Network.clearBrowserCache')
    await cdp.detach()
    await b.evaluate(()=>openView())
    await b.locator('.mc-card').first().waitFor()
    assert.deepEqual(await snapshot(b),await snapshot(a))
  }
  const {page:c}=await instance('C',true)
  assert.equal((await snapshot(c)).rows.length,0)
  await c.evaluate(()=>online())
  await received(c)
  assert.deepEqual(await snapshot(c),await snapshot(a))
  const start=Date.now()
  const initial={...cost}
  await a.locator('.mc-card').filter({hasText:'Aube'}).first().click()
  await a.getByText('Corriger l’identification',{exact:true}).click()
  await a.getByLabel('Titre corrigé').fill('Lever du soleil')
  await a.getByText('Enregistrer le titre',{exact:true}).click()
  await a.evaluate(()=>document.activeElement.blur())
  await a.waitForFunction(()=>steps.at(-1)?.phase==='received')
  await b.getByText('Lever du soleil',{exact:true}).first().waitFor({timeout:60000})
  const elapsed=Date.now()-start
  assert.ok(elapsed<60000)
  console.log('B foreground (ms)',elapsed,'traffic',Object.fromEntries(Object.keys(cost).map(k=>[k,cost[k]-initial[k]])))
  const journal=b.locator('#catalog-progress .mc-history')
  await journal.locator('summary').click()
  await journal.locator('li').first().waitFor()
  assert.match(await journal.textContent(),/Catalogue reçu du coffre/)
  const arrivals=await b.evaluate(()=>steps.filter(s=>s.phase==='received').map(s=>s.runId))
  assert.equal(new Set(arrivals).size,2)
  await c.evaluate(()=>openView())
  await a.evaluate(()=>openView())
  await c.getByText('Lever du soleil',{exact:true}).first().waitFor()
  await a.getByText('Lever du soleil',{exact:true}).first().waitFor()
  assert.deepEqual(await snapshot(c),await snapshot(b))
  assert.deepEqual(await snapshot(a),await snapshot(b))
  for(const page of [b,c]) assert.equal(await page.evaluate(()=>scans),0)
  assert.equal(await a.evaluate(()=>scans),2)
  assert.equal(cost.put,0)
  const runs=await a.evaluate(()=>steps.filter(s=>['done','received'].includes(s.phase)).map(s=>s.runId))
  assert.equal(new Set(runs).size,3)
  await b.getByRole('button',{name:'Gérer la bibliothèque',exact:true}).click()
  await b.getByText('Filtres de bibliothèque',{exact:true}).click()
  await b.getByLabel('Par fichier',{exact:true}).check()
  const preview=b.locator('.mc-card').filter({hasText:'Aube (2011).mkv'}).first()
  await preview.scrollIntoViewIfNeeded()
  const layout=()=>b.locator('.mc-card').evaluateAll(cards=>cards.map(card=>{
    const {x,y,width,height}=card.getBoundingClientRect()
    return [card.innerText,x+scrollX,y+scrollY,width,height]
  }))
  const positions=await layout()
  await b.evaluate(()=>{scrollBy(0,40);showImage()})
  await preview.locator('img').waitFor()
  assert.deepEqual(await layout(),positions)
  assert.equal(await b.locator('.mc-card').filter({hasText:'Matin'}).locator('img').count(),0)
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
  console.log('Multi-instance · publication, réception, reconnexion, correction et parité')
}finally{release();await browser.close()}
