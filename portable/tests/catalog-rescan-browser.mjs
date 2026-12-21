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
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const {createResumeStore}=await import('/catalog-resume-store.js')
    const {createKnowledge}=await import('/catalog-knowledge.js')
    const {createArtCache}=await import('/catalog-art.js')
    const identity={profileId:'device',prefix:'test',origin:'localhost'}
    const files=[{id:'a',folder:true,name:'Vidéos',parent:''},{id:'b',folder:true,name:'Séries',parent:'a'}]
    const add=n=>files.push({id:'v'+n,parent:'b',thumbnail:n===2,name:'Aube (2011) S01E0'+n+'.mkv'})
    add(1)
    window.steps=[]
    window.offline=false
    window.syncs=0
    const session={id:'synthetic',access:'owner',revision:1,signal:controller.signal,entries:files,
      hasEntry:id=>files.some(f=>f.id===id),
      async refreshCatalogIndex(){
        if(++syncs===1){add(2);this.revision++}
        if(syncs===5){add(3);this.revision++}
        return {partial:offline,at:Date.now()}
      },
      openCatalogKnowledge:()=>createKnowledge(session,key,identity,db),
      openResumeStore:()=>createResumeStore(session,key,identity,db),
      openCatalogArt:()=>createArtCache(session,key,identity,db),
      openMediaCatalog:()=>createCatalog(session,key,identity,null,db)}
    const seed=await session.openMediaCatalog()
    await seed.load()
    await seed.save([],{metadataTaskId:crypto.randomUUID(),consentChosen:true,
      onlineConfig:{profile:'standard',enabled:true,automatic:true,providers:['tvmaze']}})
    seed.close()
    window.readTask=async()=>{
      const store=await session.openMediaCatalog()
      try{return (await store.load()).state.metadataTaskId}
      finally{store.close()}
    }
    window.readRows=async()=>{
      const store=await session.openMediaCatalog()
      try{return (await store.load()).rows.sort((a,b)=>a.id.localeCompare(b.id))}
      finally{store.close()}
    }
    const now=Date.now
    let age=0
    Date.now=()=>now()+age
    window.expire=()=>{age+=9*86400000}
    window.details=0
    window.searches=0
    const picture=async width=>{
      const canvas=document.createElement('canvas')
      canvas.width=width
      canvas.height=295
      return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
    }
    const poster='https://static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg'
    const show={image:{medium:poster},id:123,name:'Aube',premiered:'2011-02-01'}
    window.fetch=async input=>{
      const url=new URL(input)
      if(url.href===poster) return new Response(await picture(210))
      if(url.origin!=='https://api.tvmaze.com') throw Error('Requête imprévue')
      if(url.pathname.startsWith('/search')){searches++;return Response.json([{show}])}
      const n=++details
      if(n===2) await new Promise(resolve=>window.release=resolve)
      return Response.json({...show,...(n===1?{summary:'Résumé original'}:{genres:['Drama']}),
        _embedded:{episodes:[{season:1,number:n,id:100+n,name:'Titre '+n}]}},
        {headers:{'Cache-Control':'max-age=60'}})
    }
    const openView=()=>mount(session,{index:()=>new Map(files.map(f=>[f.id,f])),
      localArt:()=>picture(123),mediaProgress:s=>steps.push(s?.phase),report:()=>steps.push('failure')})
    let view=openView()
    window.reopen=async()=>{view.close();view=openView();await view.load()}
    window.scanOther=async()=>{
      files.push({id:'c',folder:true,name:'Autre',parent:''})
      session.revision++
      await view.start(['c'])
      const store=await session.openMediaCatalog()
      try{return (await store.load()).state.analysisRun.roots}
      finally{store.close()}
    }
    await view.load()
    window.refuseAndAdd=async()=>{
      view.close()
      const store=await session.openMediaCatalog()
      const {rows,state}=await store.load()
      await store.save(rows.map(row=>({...row,searchRefused:true})),state)
      store.close()
      add(4)
      session.revision++
      expire()
      view=openView()
      await view.load()
      await view.start(['a'])
    }
    window.scan=()=>view.start(['a'])
  })
  await page.evaluate(()=>Promise.all([scan(),scan()]))
  const state=()=>page.evaluate(async()=>({syncs,details,searches,steps,rows:await readRows()}))
  const first=await state(),firstTask=await page.evaluate(()=>readTask())
  assert.equal(first.syncs,1,JSON.stringify(first))
  assert.equal(first.rows.length,2)
  assert.equal(first.rows[0].editorial?.episodes[0]?.title,'Titre 1',JSON.stringify(first))
  assert.equal(first.rows[1].editorial.episodes.length,0)
  await page.evaluate(()=>{expire();steps.length=0;window.running=scan()})
  await page.waitForFunction(()=>window.release!==undefined)
  assert.ok(!(await state()).steps.includes('done'))
  const progress=page.locator('#catalog-progress')
  const visible=await progress.innerText()
  assert.match(visible,/Recherche des fiches · 0 \/ 1 recherche\b/)
  assert.match(visible,/Classement local · 0 nouveaux · 2 réutilisés/)
  // Copying the panel as plain text must not concatenate the two counters.
  assert.doesNotMatch(await progress.textContent(),/Recherche des fiches · 0 \/ 10 nouveaux/)
  await page.evaluate(()=>{release();return running})
  const second=await state()
  assert.notEqual(await page.evaluate(()=>readTask()),firstTask)
  assert.equal(second.searches,1)
  assert.equal(second.details,2)
  assert.deepEqual(second.rows.map(r=>r.editorial.episodes[0]?.title),['Titre 1','Titre 2'])
  assert.ok(second.rows.every(r=>r.editorial.summary==='Résumé original'&&r.editorial.genres.includes('Drama')))
  await page.evaluate(()=>scan())
  const third=await state()
  assert.deepEqual(third.rows,second.rows)
  assert.equal(third.details,2)
  await page.evaluate(()=>{window.offline=true;return scan()})
  assert.deepEqual((await state()).rows,third.rows)
  assert.match(await page.locator('#catalog-progress').innerText(),/Analyse partielle/)
  await page.evaluate(()=>{window.offline=false;dispatchEvent(new Event('online'))})
  await page.waitForFunction(async()=>syncs===5&&(await readRows()).length===3&&steps.at(-1)==='done')
  assert.ok(!(await state()).steps.includes('failure'))
  const home=page.locator('#catalog-home')
  await home.getByRole('button',{name:'Gérer la bibliothèque',exact:true}).click()
  await home.getByText('Filtres de bibliothèque',{exact:true}).click()
  // T09. Keep a visible thumbnail behind a real decode barrier during scrolling.
  await page.evaluate(()=>{
    const decode=HTMLImageElement.prototype.decode
    const gate=new Promise(resolve=>window.releaseImage=resolve)
    HTMLImageElement.prototype.decode=async function(){
      await decode.call(this)
      if(this.naturalWidth===123){window.imageWaiting=true;await gate}
    }
  })
  await home.getByLabel('Par fichier',{exact:true}).check()
  const cards=home.locator('.mc-card').filter({hasText:'Aube (2011) S01E'})
  await cards.nth(2).waitFor()
  const local=cards.filter({hasText:'S01E02'}).locator('img')
  await cards.filter({hasText:"S01E02"}).scrollIntoViewIfNeeded()
  await page.waitForFunction(()=>window.imageWaiting)
  assert.equal(await local.count(),0)
  const geometry=()=>cards.evaluateAll(nodes=>nodes.map(node=>{
    const rect=node.getBoundingClientRect()
    return [node.querySelector('b').innerText,rect.left+scrollX,rect.top+scrollY,rect.width,rect.height]
  }))
  const initial=await geometry()
  await page.evaluate(()=>{scrollBy(0,40);releaseImage()})
  await local.waitFor()
  assert.deepEqual(await geometry(),initial)
  assert.equal(await local.evaluate(img=>img.naturalWidth),123)
  assert.equal(await cards.locator('img').count(),1)
  // E02 owns a local thumbnail. E03 must not borrow it or the show's poster.
  for(const episode of ['02','03']){
    const filename='Aube (2011) S01E'+episode+'.mkv'
    await cards.filter({hasText:filename}).click()
    assert.equal(await home.locator('.mc-feature h2').innerText(),filename)
    const cover=home.locator('.mc-detail-cover img')
    if(episode==='02'){
      await cover.waitFor()
      assert.equal(await cover.evaluate(img=>img.naturalWidth),123)
    }else{
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      assert.equal(await cover.count(),0)
    }
    await home.locator('[data-media-back]').click()
    assert.equal(await home.locator('.mc-card:focus b').innerText(),filename)
  }
  await page.evaluate(()=>{window.offline=true;return scan()})
  const pendingTask=await page.evaluate(()=>readTask())
  assert.deepEqual(await page.evaluate(()=>scanOther()),['a','c'])
  await page.evaluate(()=>reopen())
  await page.evaluate(()=>{window.offline=false;dispatchEvent(new Event('online'))})
  await page.waitForFunction(()=>syncs===8&&steps.at(-1)==='done')
  assert.equal(await page.evaluate(()=>readTask()),pendingTask)
  await page.getByText('Fichiers à vérifier et exclusions',{exact:true}).click()
  await page.getByText('Aucun motif à signaler.',{exact:true}).waitFor()
  const before=await state()
  await page.evaluate(()=>refuseAndAdd())
  const after=await state()
  assert.equal(after.rows.length,4)
  assert.equal(after.details,before.details)
  assert.equal(after.searches,before.searches)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  assert.ok(workers>0)
  await context.close()
  console.log('Rescan · synchronisation, enrichissement, stabilité et reconnexion',width)
}
const browser=await launchFixture()
try{
  for(const width of [1366,390]) await verify(browser,width)
}finally{await browser.close()}
