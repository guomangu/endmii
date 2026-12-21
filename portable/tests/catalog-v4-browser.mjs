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
    for(const [i,title] of titles.entries()){
      const type=i<22?'film':i<32?'series':'music'
      files.push({id:'m'+i,parent:'',name:title+(type==='music'?'.flac':type==='series'?'.S01E01.mkv':'.'+(1985+i)+'.mkv'),media:{width:i%3===0?3840:1920}})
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
        if(row.id==='f')return {...row,manual:true,tags:{resolution:['4K'],saga:['Chroniques stellaires'],genre:['Science-fiction'],universe:['Les Confins'],director:['Lina Morel']}}
        if(!row.id.startsWith('m')) return {...row,tags:{genre:['Aventure']}}
        const i=+row.id.slice(1),title=titles[i]
        const type=i<22?'film':i<32?'series':'music'
        const tags={genre:[type==='film'?(i%2?'Drame':'Science-fiction'):type==='series'?'Aventure':'Jazz'],country:[i%2?'France':'Japon']}
        if(i<10) tags.saga=['Chroniques stellaires']
        if(i>=10&&i<14) tags.saga=['Les Terres du nord']
        if(i>=12&&i<20)tags.universe=['Les Confins']
        if(i<5) tags.director=['Lina Morel']
        if(i<14) tags.studio=['Studio Horizon']
        if(type==='music') tags.artist=[i%2?'Alba':'Léon']
        return {...row,manual:true,review:false,title,type,anime:i>=22&&i<29,year:1985+i,group:'test-'+i,tags,...(type==='music'?{album:title,artist:tags.artist[0]}:{})}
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
  await screen('page',true)
  assert.ok((await first.boundingBox()).y<710)
  assert.equal(await cards('Orbite').count(),1)
  await button('Animés',shortcuts).click()
  const bleach=cards('Bleach')
  await bleach.scrollIntoViewIfNeeded()
  await screen('animes')
  const anchor=await bleach.boundingBox()
  await bleach.click()
  await page.getByText(/168 · Le nouveau capitaine/).first().waitFor()
  await screen('fiche',true)
  if(width===768) await page.goBack()
  else await button('← Retour').click()
  await bleach.waitFor()
  await page.waitForFunction(({x,y})=>{
    const button=[...document.querySelectorAll('.mc-card')].find(el=>el.textContent.includes('Bleach'))
    if(!button) return false
    const box=button.getBoundingClientRect()
    return Math.abs(x-box.x)<6 && Math.abs(y-box.y)<6 && document.activeElement===button
  },anchor)
  await screen('retour')
  await button('Animés',filters).click()
  await search.fill('Hunter x Hunter')
  await page.waitForFunction(()=>document.querySelectorAll('.mc-card').length===1)
  assert.equal(await cards('Hunter').count(),1)
  await search.fill('')
  await button('Tous',filters).click()
  await cards('Orbite').waitFor()
  const family=label=>page.locator('.mc-family-head h2 button').filter({hasText:label})
  for(const [label,group] of [['Univers','Les Confins'],['Réalisateurs','Lina Morel']]){
    await family(label).click()
    await page.locator('.mc-directory button').filter({hasText:group}).click()
    await cards('Orbite').waitFor()
    assert.equal(await cards('Orbite').count(),1)
    await page.goBack()
    await page.locator('.mc-directory').waitFor()
    await page.goBack()
    await family(label).waitFor()
  }
  await search.fill('aucune-correspondance-possible')
  await page.waitForFunction(()=>!document.querySelector('.mc-card'))
  await screen('vide')
  await search.fill('')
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
