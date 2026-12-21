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
    ...[167,168,169].map(n=>({id:'b'+n,parent:'c',name:'Bleach - '+n+' - '+(n===168?'Le nouveau capitaine apparait ! Son nom est Shûsuke Amagai':'Exemple '+n)+'.mkv'})),{id:'f',parent:'',name:'Orbite.2024.mkv'},{id:'d',parent:'',folder:true,name:'[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]'},
      ...Array.from({length:10},(_,i)=>({id:'s'+i,parent:'d',name:'[Refrain] Hunter x Hunter (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv'}))]

    const titles=['Poussière de lune','Jusqu’au solstice','La Mer de verre','Les Éclats du jour','Aurore boréale','Les Voyageurs','Nord magnétique','Lune rouge','Le Dernier Signal','Horizons','Les Passagers','Nuit blanche','Altitude','Soleil levant','Ligne de fuite','Le Cinquième hiver','Marée basse','Rivages','Sur le fil','La Source','Départ de nuit','Terre promise','Traverse','Vertige','Retour au large','Hors du temps','Au loin','Dérive','Météores','Le Pacte','Fleurs sauvages','La Passerelle','Bivouac','Les Silences','Le rêve des oiseaux','Montagnes bleues','Villa Clara','Trajectoires']
    const places=['Équinoxe','Le Phare','Le Jardin','L’Archipel','La Lisière','Les Reflets','Le Royaume','Souvenirs','L’Île','Le Rivage','La Traversée','La Chambre','Les Routes','L’Appel','La Rose','Les Lueurs','Le Secret','La Promesse','Le Retour','L’Écho']
    for(const suffix of ['de la nuit','des sables','de l’aube','du nord','des glaces','de minuit','du silence','de septembre']){
      for(const name of places) titles.push(name+' '+suffix)
    }
    const kind=i=>i<22 || i>=38&&i<118?'film':i<32 || i>=118&&i<168?'series':'music'
    for(const [i,title] of titles.entries()){
      const type=kind(i)
      files.push({id:'m'+i,parent:'',name:title+(type==='music'?'.flac':type==='series'?'.S01E01.mkv':'.'+(1985+i%37)+'.mkv'),media:{width:i%3===0?3840:1920}})
    }
    files.push({id:'saga',parent:'',folder:true,name:'Brumes (2020)'})
    for(let n=1;n<=6;n++){
      const parent='season'+n
      files.push({id:parent,parent:'saga',folder:true,name:'Saison '+n})
      for(let ep=1;ep<=7;ep++) files.push({id:parent+'-'+ep,parent,name:'Brumes - 0'+ep+' - Voyage.mkv'})
    }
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
        view=mount(session,{index:()=>index,report:e=>{throw e}})
        await view.load()
      }
      await start()
      await view.start(null)
      view.close()
      const store=await session.openMediaCatalog()
      const {rows,state}=await store.load()

      await store.save(rows.map(row=>{
        if(row.id==='f')return {...row,manual:true,media:{width:1280},tags:{resolution:['4K'],saga:['Chroniques stellaires'],genre:['Science-fiction'],universe:['Les Confins'],director:['Lina Morel']}}
        if(!row.id.startsWith('m')) return {...row,tags:{genre:['Aventure']}}
        const i=+row.id.slice(1),title=titles[i]
        const type=kind(i)
        const tags={genre:[type==='film'?(i%2?'Drame':'Science-fiction'):type==='series'?'Aventure':'Jazz'],country:[i%2?'France':'Japon']}
        if(i<10||i>=38&&i<62) tags.saga=['Chroniques stellaires']
        if(i>=10&&i<14||i>=62&&i<84) tags.saga=['Les Terres du nord']
        if(i>=12&&i<20||i>=84&&i<100)tags.universe=['Les Confins']
        if(i<5||i>=100&&i<118) tags.director=['Lina Morel']
        if(i<14) tags.studio=['Studio Horizon']
        if(type==='music') tags.artist=[i%2?'Alba':'Léon']
        return {...row,manual:true,review:false,title,type,anime:i>=22&&i<29||i>=118&&i<147,year:1985+i%37,group:'test-'+i,tags,...(type==='music'?{album:title,artist:tags.artist[0]}:{})}
      }),state)
      store.close()
      await start()
    }
    await runScan()
    window.endSession=()=>{controller.abort();view.close()}
  })
  await context.setOffline(true)
  const screen=async(label,fullPage=false)=>{
    await page.screenshot({path:'target/qa-v4/'+width+'-'+label+'.png',fullPage})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+' '+label)
  }
  const button=(name,root=page)=>root.getByRole('button',{name,exact:true})
  const cards=title=>page.locator('.mc-card').filter({hasText:title})
  const shortcuts=page.locator('.mc-summary')
  const filters=page.locator('.mc-filters')
  const search=page.locator('.mc-searchbar input[type=search]')
  const first=page.locator('.mc-card').first()
  await first.waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await screen('accueil')
  // Full-height viewport mounts all recycled panels for a complete capture.
  const fullHeight=await page.evaluate(()=>document.documentElement.scrollHeight)
  await page.setViewportSize({width,height:fullHeight})
  await page.waitForFunction(()=>[...document.querySelectorAll('.mc-panel .mc-rail')].every(el=>el.childElementCount))
  await screen('page',true)
  const rails=await page.locator('.mc-rail').evaluateAll(nodes=>nodes.map(el=>[...el.querySelectorAll('.mc-card')].map(card=>card.dataset.target)))
  for(const ids of rails) assert.ok(ids.length && new Set(ids).size===ids.length)
  const genres=await page.locator('.mc-family[data-family=film] .mc-rail').evaluateAll(nodes=>
    Object.fromEntries(nodes.map(el=>[el.getAttribute('aria-label'),el.querySelectorAll('.mc-card').length])))
  assert.deepEqual(genres,{'Science-fiction':52,Drame:51})
  const unique=async()=>{
    await page.locator('.mc-rail .mc-card,.mc-grid .mc-card').first().waitFor({state:'attached'})
    const groups=await page.locator('.mc-rail,.mc-grid').evaluateAll(nodes=>nodes.map(el=>
      [...el.querySelectorAll('.mc-card')].map(card=>card.dataset.target)))
    assert.ok(groups.some(ids=>ids.length))
    for(const ids of groups) assert.equal(new Set(ids).size,ids.length)
  }
  await unique()
  const sagas=page.locator('.mc-family[data-family=saga] .mc-rail')
  assert.equal(await sagas.count(),1)
  const collections=sagas.locator('.mc-saga-card')
  assert.deepEqual((await collections.locator(':scope > span').allTextContents()).sort(),['Chroniques stellaires','Les Terres du nord'])
  const [left,right]=await collections.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()))
  assert.ok(right.x>left.x&&Math.abs(right.y-left.y)<2)
  await unique()
  await page.setViewportSize({width,height:800})
  assert.ok((await first.boundingBox()).y<710)
  const scrollable=await page.evaluate(()=>{
    const rail=[...document.querySelectorAll('.mc-panel .mc-rail')].find(el=>el.scrollWidth>el.clientWidth+20)
    if(!rail) return false
    rail.scrollIntoView({block:'center'})
    rail.scrollLeft=rail.scrollWidth
    return true
  })
  if(width<1000) assert.ok(scrollable)
  if(scrollable) await page.waitForFunction(()=>[...document.querySelectorAll('.mc-panel .mc-rail')].some(el=>el.scrollLeft>0))
  await screen('balayage')
  await button('Animés',shortcuts).click()
  const bleach=cards('Bleach').first()
  await search.fill('Bleach')
  await page.waitForFunction(()=>document.querySelector('.mc-card')!==null && [...document.querySelectorAll('.mc-card')].every(el=>el.textContent.includes('Bleach')))
  await bleach.scrollIntoViewIfNeeded()
  await screen('animes')
  const anchor=await bleach.boundingBox()
  await bleach.click()
  await page.getByText(/168 · Le nouveau capitaine/).first().waitFor()
  await screen('fiche',true)
  await page.getByRole('button',{name:'Dossiers · Bleach',exact:true}).click()
  await page.locator('.mc-grid .mc-card').filter({hasText:'Bleach'}).waitFor()
  await page.goBack()
  await page.locator('.mc-units').waitFor()
  if(width===768) await page.goBack()
  else await button('← Retour').click()
  await bleach.waitFor()
  await page.waitForFunction(({x,y})=>{
    const button=[...document.querySelectorAll('.mc-rail .mc-card')].find(el=>el.textContent.includes('Bleach'))
    if(!button) return false
    const box=button.getBoundingClientRect()
    return Math.abs(x-box.x)<6 && Math.abs(y-box.y)<6 && document.activeElement===button
  },anchor)
  await screen('retour')
  await button('Animés',filters).click()
  await search.fill('Hunter x Hunter')
  await page.waitForFunction(()=>{
    const cards=[...document.querySelectorAll('.mc-card')]
    return cards.length && cards.every(el=>el.textContent.includes('Hunter'))
  })
  await unique()
  await button('Effacer les filtres',filters).click()
  await shortcuts.waitFor()
  const family=label=>page.locator('.mc-family-head h2 button').filter({hasText:label})
  for(const [label,group] of [['Univers','Les Confins'],['Réalisateurs','Lina Morel']]){
    await family(label).click()
    await unique()
    await button('Voir tout · '+group,page.locator('.mc-directory')).click()
    await cards('Orbite').waitFor()
    assert.equal(await cards('Orbite').count(),1)
    await page.goBack()
    await page.locator('.mc-directory').waitFor()
    await page.goBack()
    await family(label).waitFor()
  }
  await family('Qualité').click()
  const quality=page.locator('.mc-rail[aria-label="720p"] .mc-card').filter({hasText:'Orbite'})
  await quality.scrollIntoViewIfNeeded()
  await screen('qualite')
  await page.goBack()
  await shortcuts.waitFor()
  await search.fill('Brumes')
  const show=page.locator('.mc-family[data-family=series] .mc-rail .mc-card').filter({hasText:'Brumes'}).first()
  await show.waitFor()
  await show.click()
  await page.locator('.mc-jumps').waitFor()
  assert.equal(await page.locator('.mc-episodes').count(),6)
  assert.equal(await page.locator('.mc-episodes .mc-version').count(),42)
  await button('Saison 5',page.locator('.mc-jumps')).click()
  const chosen=page.locator('.mc-unit-group').nth(4)
  assert.ok(await chosen.evaluate(node=>document.activeElement===node))
  await screen('saisons')
  await button('← Retour').click()
  await show.waitFor()
  await search.fill('aucune-correspondance-possible')
  await page.waitForFunction(()=>!document.querySelector('.mc-card'))
  await screen('vide')
  await search.fill('Bleach')
  await bleach.waitFor()
  if(width===320){
    await page.evaluate(()=>document.documentElement.style.fontSize='200%')
    await screen('zoom',true)
  }
  await page.evaluate(()=>window.endSession())
  assert.equal(await page.locator('.mc-card:visible').count(),0)
  assert.ok(workers>0)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  console.log(width,'px · sections, filtres, fiche, retour, groupes, fermeture')
  await context.close()
}
import {mkdir} from 'node:fs/promises'
await mkdir('target/qa-v4',{recursive:true})
const browser=await launchFixture()
try{for(const width of [390,768,1366,320]) await verify(browser,width)}
finally{await browser.close()}
