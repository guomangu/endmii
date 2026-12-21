// Chromium, actual module worker + encrypted records in a memory backend.
// No application account, audio/video bytes or external network required.
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

async function verify(browser,width,count){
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
  if(width===1366&&count===300){
    // Use real observation, authenticated-block interface, JPEG parsing and decode.
    await page.evaluate(async()=>{
      const {artworkView,videoPosters}=await import('/catalog-art.js')
      const jpeg=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve,'image/jpeg'))
      const row={type:'film',id:'v',parent:'p',name:'2023.Elemental.mkv'}
      const entries=new Map([['v',row],['p1',{id:'p1',parent:'p',name:'2023.Elemental-poster.jpg',size:jpeg.size}]])
      const controller=new AbortController()
      window.posterReads=0
      const session={access:'owner',revision:1,hasEntry:id=>entries.has(id),signal:controller.signal,
        async *chunks(){window.posterReads++;yield new Uint8Array(await jpeg.arrayBuffer())}}
      const art=artworkView(session,null,null,null,videoPosters(session,()=>entries,()=>false))
      const box=document.createElement('b')
      box.id='test-poster'
      box.style.cssText='display:block;width:180px;height:240px;position:absolute;top:5000px'
      document.body.append(box)
      art.show(box,row,'work')
      window.closeTestPoster=()=>{controller.abort();box.remove();scrollTo(0,0)}
    })
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    assert.equal(await page.evaluate(()=>window.posterReads),0)
    for(const y of [3900,0,4900]){
      await page.evaluate(top=>scrollTo({top,behavior:'instant'}),y)
      await page.waitForFunction(visible=>!!document.querySelector('#test-poster img')===visible,!!y)
    }
    assert.equal(await page.evaluate(()=>window.posterReads),1)
    await page.evaluate(()=>window.closeTestPoster())
  }
  // Exercise a time-sliced rebuild on a slower device, not just a warm desktop.
  const cpu=count===300&&width===1366&&!process.argv.includes('--firefox')?
    await context.newCDPSession(page):null
  await cpu?.send('Emulation.setCPUThrottlingRate',{rate:4})
  const firstPaint=await page.evaluate(async count=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const files=[]
    function add(name,parent='',folder=false){
      const id='id'+files.length
      files.push({id,name,parent,folder})
      return id
    }
    const root=add('Séries','',true)
    const series=add('Inside No. 9',root,true)
    for(let s=1;s<=3;s++) for(let n=1;n<=6;n++){
      const label='Inside.No.9.S0'+s+'E0'+n+'.MULTi.1080p.WEB-DL.x264'
      add(label+'.mkv',add(label,series,true))
    }
    for(let i=1;i<count;i++) add('Horizon '+i+'.S01E01.mkv',root)
    const sagas=new Map(),container=add('Sagas','',true)
    for(const [name,year,saga] of [
      ['La Mémoire dans la peau',2002,'Jason Bourne'],['La Mort dans la peau',2004,'Jason Bourne'],
      ['Le Transporteur',2002,'Le Transporteur'],['Le Transporteur 2',2005,'Le Transporteur']
    ]){
      if(!sagas.has(saga)) sagas.set(saga,add(saga,container,true))
      add(name+'.'+year+'.mkv',sagas.get(saga))
    }
    for(let i=1;i<=38;i++) add('Orbite '+i+'.2022.mkv')
    add('Scary Movie 5 (2013).mkv')
    const index=new Map(files.map(file=>[file.id,file]))
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const image=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve,'image/jpeg'))
    const session={openCatalogArt:async()=>({read:async(_,item)=>item.poster||item.commonsTitle?image:null}),access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const open=()=>mount(session,{index:()=>index,report:e=>{throw e}})
    const scan=open()
    await scan.load()
    await scan.start(null)
    scan.close()
    const store=await session.openMediaCatalog()
    const {rows,state}=await store.load()
    const updated=[]
    for(const row of rows) if(row.title.startsWith('Orbite ')||row.title==='Scary Movie 5'){
      const n=row.title==='Scary Movie 5'?0:Number(row.title.slice(7))
      const countries=[n<22?'États-Unis':['France','Japon','Italie','Chine','Suède','Canada','Belgique'][n%7]]
      const genres=['Aventure']
      if(Number(row.title.slice(7))<=7) genres.push('Thriller')
      if(['Orbite 1','Orbite 2'].includes(row.title)) genres.push('Comédie dramatique')
      updated.push({...row,editorial:{genres,countries,studios:['Studio '+n%3]}})
    }
    for(const row of rows) if(sagas.get('Jason Bourne')===row.parent){
      updated.push({...row,editorial:{provider:'Wikidata',id:'Q'+row.year,
        ...(row.year===2004?(count>150?{commonsTitle:'Aperçu.jpg'}:{poster:'Aperçu.jpg'}):{}),
        summary:'Résumé du film seul',directors:['Camille Test'],studios:['Studio Test'],genres:['Espionnage'],
        sagaRelations:[{id:'Q321',label:'Jason Bourne',summary:'Une saga d’espionnage synthétique.'}]}})
    }
    // Simulate RC37 on mobile, where the release directory was part of the key.
    if(innerWidth===390) for(const row of rows) if(row.title==='Inside No 9'){
      updated.push({...row,seriesRoot:row.parent,group:JSON.stringify(['series','inside no 9',row.parent])})
    }
    if(updated.length) await store.save(updated,state)
    store.close()
    // Count even detached cards to catch eager rendering followed by eviction.
    const buttons=[],create=document.createElement
    document.createElement=function(...args){
      const node=create.apply(this,args)
      if(args[0]==='button') buttons.push(node)
      return node
    }
    try{
      await open().load()
      // IntersectionObserver can dispatch later than the second animation frame.
      const deadline=performance.now()+12000
      while(!document.querySelector('#catalog-home .mc-rail .mc-card')){
        if(performance.now()>deadline) throw Error('Aucune carte montée dans les rangées')
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
      await new Promise(resolve=>requestAnimationFrame(resolve))
      const panels=[...document.querySelectorAll('.mc-panel')]
      return {created:buttons.filter(node=>node.classList.contains('mc-card')).length,
        total:panels.reduce((n,p)=>n+Number(p.dataset.cards),0),
        eager:panels.reduce((n,p)=>n+Math.min(Number(p.dataset.cards),72),0)}
    }finally{document.createElement=create}
  },count)
  await cpu?.send('Emulation.setCPUThrottlingRate',{rate:1})
  console.log('Premier rendu',width,count,firstPaint)
  assert.ok(firstPaint.created>0)
  if(count>150) assert.ok(firstPaint.created<firstPaint.eager,JSON.stringify(firstPaint))
  assert.ok(await page.locator('#catalog-home .mc-body').evaluate(body=>
    ['.mc-nav','.mc-organize'].every(selector=>{
      const control=document.querySelector('#catalog-home '+selector)
      return control&&Boolean(body.compareDocumentPosition(control)&Node.DOCUMENT_POSITION_FOLLOWING)
    })))
  const sagas=page.locator('.mc-family[data-family=saga] .mc-rail')
  const series=page.locator('.mc-family[data-family=series] .mc-rail')
  const cards=series.locator('.mc-card')
  await sagas.scrollIntoViewIfNeeded()
  await sagas.locator('.mc-saga-card').first().waitFor()
  const preview=sagas.locator('.mc-saga-card[data-preview=member]')
  await preview.locator('img').waitFor()
  assert.equal(await preview.getAttribute('aria-description'),'Aperçu · affiche de La Mort dans la peau')
  assert.equal(await sagas.locator('.mc-saga-card img').count(),1)
  const ordered=await page.locator('.mc-family[data-family=film] .mc-rail').evaluateAll(lines=>
    lines.map(line=>line.getAttribute('aria-label')).filter(label=>['Thriller','Aventure','Comédie dramatique'].includes(label)))
  assert.deepEqual(ordered,['Aventure','Thriller','Comédie dramatique'])
  const countries=page.locator('.mc-family[data-family=country]')
  const us=countries.locator('.mc-rail[aria-label="États-Unis"]')
  await us.scrollIntoViewIfNeeded()
  await us.locator('.mc-card').first().waitFor()
  assert.match(await countries.locator('.mc-family-head').innerText(),/39 titres\s*·\s*8 groupes/)
  const names=await us.locator('.mc-card > span').allTextContents()
  assert.deepEqual(names.sort(),['Scary Movie 5',...Array.from({length:21},(_,i)=>'Orbite '+(i+1))].sort())
  if(count>150){
    await us.evaluate(rail=>{
      for(const y of [0,document.documentElement.scrollHeight,0]) scrollTo({top:y,behavior:'instant'})
      rail.scrollIntoView({block:'center',behavior:'instant'})
    })
    await us.locator('.mc-card').first().waitFor()
    assert.equal(await us.locator('.mc-card').count(),22)
  }
  await us.locator('.mc-card').first().focus()
  await page.keyboard.press('End')
  await page.waitForFunction(()=>document.activeElement?.dataset.index==='21'&&document.activeElement.closest('.mc-rail').scrollLeft>0)
  assert.ok(await us.locator('.mc-card').last().evaluate(el=>el===document.activeElement))
  if(count>150){
    await page.keyboard.press('Enter')
    await page.locator('.mc-version').first().waitFor()
    await page.goBack()
    await page.waitForFunction(()=>document.activeElement?.dataset.index==='21'&&
      document.activeElement.closest('.mc-rail')?.getAttribute('aria-label')==='États-Unis')
    assert.ok(await us.evaluate(rail=>rail.scrollLeft>0))
  }
  const genre=page.locator('.mc-rail[aria-label="Comédie dramatique"]')
  await genre.scrollIntoViewIfNeeded()
  await genre.locator('.mc-card').first().waitFor()
  assert.deepEqual((await genre.locator('.mc-card > span').allTextContents()).sort(),['Orbite 1','Orbite 2'])
  const adventure=page.locator('.mc-rail[aria-label="Aventure"]')
  await adventure.scrollIntoViewIfNeeded()
  await adventure.locator('.mc-card').first().waitFor()
  assert.equal(await adventure.locator('.mc-card').count(),39)
  assert.ok(await adventure.evaluate(el=>el.scrollWidth>el.clientWidth))
  await adventure.locator('.mc-card').first().focus()
  await page.keyboard.press('End')
  await page.waitForFunction(()=>document.activeElement?.dataset.index==='38'&&document.activeElement.closest('.mc-rail').scrollLeft>0)
  await sagas.scrollIntoViewIfNeeded()
  await sagas.locator('.mc-saga-card').first().waitFor()
  assert.equal(await sagas.count(),1)
  assert.deepEqual((await sagas.locator('.mc-saga-card > span').allTextContents()).sort(),['Jason Bourne','Le Transporteur'])
  await sagas.getByText('Jason Bourne',{exact:true}).click()
  const films=page.locator('.mc-grid .mc-card > span')
  await films.first().waitFor()
  assert.deepEqual(await films.allTextContents(),['La Mémoire dans la peau','La Mort dans la peau'])
  const summary=page.locator('.mc-saga-summary')
  await summary.waitFor()
  assert.match(await summary.innerText(),/Une saga d’espionnage synthétique/)
  assert.doesNotMatch(await summary.innerText(),/Résumé du film seul/)
  assert.equal(await summary.locator('a').getAttribute('href'),'https://www.wikidata.org/wiki/Q321')
  for(const [axis,label] of [['directors','Camille Test'],['studios','Studio Test'],['genres','Espionnage']]){
    await summary.locator('[data-axis='+axis+'] button').filter({hasText:label}).click()
    await page.locator('.mc-body h2').filter({hasText:label}).waitFor()
    assert.deepEqual((await films.allTextContents()).sort(),['La Mort dans la peau','La Mémoire dans la peau'])
    await page.goBack()
    await summary.waitFor()
    assert.deepEqual(await films.allTextContents(),['La Mémoire dans la peau','La Mort dans la peau'])
  }
  await page.goBack()
  await series.scrollIntoViewIfNeeded()
  await cards.first().waitFor()
  assert.equal(await series.count(),1)
  if(count===52){
    const labels=await cards.locator(':scope > span').allTextContents()
    assert.equal(labels.length,count)
    assert.equal(new Set(labels).size,count)
    const inside=cards.filter({hasText:'Inside No 9'})
    assert.equal(await inside.count(),1)
    assert.match(await inside.innerText(),/18 épisodes/)
    assert.equal((await inside.innerText()).split('Inside No 9').length,2)
  }else assert.ok(await cards.count()<count)
  await cards.first().focus()
  await page.keyboard.press('End')
  const last=series.locator('[data-index="'+(count-1)+'"]')
  await last.locator('> span').waitFor()
  assert.ok(await last.evaluate(node=>document.activeElement===node))
  await page.keyboard.press('Enter')
  await page.locator('.mc-version').first().waitFor()
  await page.goBack()
  await page.waitForFunction(n=>document.activeElement?.dataset.index===String(n),count-1)
  await page.keyboard.press('Home')
  await page.waitForFunction(()=>document.activeElement?.dataset.index==='0')
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  assert.ok(workers>0)
  await context.close()
  console.log('Sagas et séries · navigation, retour, unicité',width,count)
}
const browser=await launchFixture()
try{
  for(const width of [1366,390]) for(const count of [52,300]) await verify(browser,width,count)
}finally{await browser.close()}
