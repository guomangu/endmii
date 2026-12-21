// Requires the RC31 Git object and Playwright. No decrypted catalogue or key leaves the browser.
import {execFileSync} from 'node:child_process'
import {mkdir} from 'node:fs/promises'
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

const baseline='a302211603c6f329e5265fc21b3c5fa76990cc1b000f0d6203d0bcacfd32022a'
const assets=new Map()
const output='target/qa-rc32'
await mkdir(output,{recursive:true})

async function verify(browser,width,upgrade){
  const context=await browser.newContext({viewport:{width,height:800}})
  const requests=[]
  const page=await context.newPage()
  const origin='http://127.0.0.1:1420'
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
        '<link rel="stylesheet" href="/style.css"><main id="catalog-home"></main><aside id="catalog-progress"></aside>'})
      if(/^\/old\/[a-z0-9-]+\.js$/.test(url.pathname)){
        if(!assets.has(url.pathname)) assets.set(url.pathname,execFileSync('git',['show',baseline+':portable/'+url.pathname.slice(5)],{maxBuffer:8000000}))
        return route.fulfill({contentType:'text/javascript',body:assets.get(url.pathname)})
      }
      if(/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(10000);let workers=0
  page.on('worker',()=>workers++)

  await page.goto(origin)
  await page.evaluate(async upgrade=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const files=[{id:'a',folder:true,name:'Animes',parent:''},{id:'b',folder:true,name:'Bleach',parent:'a'},{id:'c',folder:true,name:"04- Karakura's Battle",parent:'b'},
    ...[167,168,169].map(n=>({id:'b'+n,parent:'c',name:'Bleach - '+n+' - '+(n===168?'Le nouveau capitaine apparait ! Son nom est Shûsuke Amagai':'Exemple '+n)+'.mkv'})),{id:'f',parent:'',name:'Orbite.2024.mkv'},{id:'d',parent:'',folder:true,name:'[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]'},
      ...Array.from({length:10},(_,i)=>({id:'s'+i,parent:'d',name:'[Refrain] Hunter x Hunter (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv'}))]
    if(!upgrade) files.push({id:'alt',parent:'c',name:'Bleach - 168 - Autre version.mp4'})
    const index=new Map(files.map(row=>[row.id,row]))
    for(const file of files) Object.defineProperty(file,'blob',{get(){throw Error('Original interdit')}})

    let view
    window.runScan=async(base,seed)=>{
      view?.close()
      const {mount}=await import(base+'catalog-ui.js')
      const {createCatalog}=await import(base+'catalog-store.js')
      const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
        openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
      const start=async()=>{
        view=mount(session,{index:()=>index,report:e=>{throw e},
          play:(files,selected)=>{window.played=[files.map(f=>f.id),selected.id]}})
        await view.load()
      }
      await start()
      await view.start(null)
      view.close()
      const store=await session.openMediaCatalog()
      const {rows,state}=await store.load()
      const film=rows.find(row=>row.id==='f')
      if(seed) await store.save([{...film,manual:true,tags:{genre:['Science-fiction'],universe:['Les Confins']}}],state)
      else if(!film.manual || !film.tags.universe.includes('Les Confins')) throw Error('Décision perdue')
      if(!upgrade){
        const episode={id:158524,showId:1905,season:2008,number:14,title:'Example'}
        const edits=rows.filter(row=>row.title==='Bleach').map(row=>({
          ...row,editorial:{id:1905,name:'Bleach',year:'2004',provider:'TVmaze',episodes:row.absolute===168?[episode]:[]},
          ...(row.absolute===168?{providerPosition:{provider:'TVmaze',showId:1905,absolute:168,mapping:'verified',episodeId:158524}}:{})
        }))
        await store.save(edits,state)
      }
      store.close()
      await start()
    }
    await window.runScan(upgrade?'/old/':'/',true)
  },upgrade)
  await context.setOffline(true)
  const capture=name=>page.screenshot({path:output+'/'+name+'-'+width+'.png',fullPage:true})
  const cards=name=>page.locator('.mc-card').filter({hasText:name})
  await page.locator('.mc-card').first().waitFor()
  if(upgrade){
    await capture('rc31')
    assert.equal(await page.locator('.mc-card').filter({hasText:'Bleach'}).count(),0)
    await page.evaluate(()=>window.runScan('/',false))
  }
  await cards('Bleach').first().waitFor()
  const label=upgrade?'migration':'neuf'
  await capture(label)
  // A work can appear in several families but only once per rail.
  for(const name of ['Bleach','Orbite']){
    const result=await cards(name).evaluateAll(nodes=>({
      works:new Set(nodes.map(n=>n.dataset.target)).size,
      rails:new Set(nodes.map(n=>n.closest('.mc-rail'))).size,
      count:nodes.length
    }))
    assert.equal(result.works,1)
    assert.equal(result.rails,result.count)
  }
  await cards('Bleach').first().click()
  if(!upgrade) await page.getByRole('combobox',{name:'Version de l’épisode 168'}).selectOption('b168')
  await page.getByText(/168 · Le nouveau capitaine apparait ! Son nom est Shûsuke Amagai/).first().waitFor()
  await capture(label+'-fiche')
  const detail=await page.locator('main').innerText()
  assert.match(detail,/04 · Karakura/)
  assert.match(detail,/168/)
  const broadcast=page.getByRole('button',{name:'Ordre de diffusion'})
  assert.equal(await broadcast.count(),upgrade?0:1)
  if(!upgrade){
    await broadcast.click()
    await page.getByText('Diffusion 2008',{exact:false}).first().waitFor()
    const select=page.getByRole('combobox',{name:'Version de l’épisode 168'})
    await select.selectOption('alt')
    await page.getByText('Ép. 168 · Autre version',{exact:true}).waitFor()
    await page.getByText('Épisodes à confirmer',{exact:false}).first().click()
    await page.locator('.mc-version').nth(2).waitFor()
    assert.equal(await page.locator('.mc-version').count(),3)
    const read=page.locator('.mc-version').getByRole('button',{name:'Lire',exact:true})
    await read.nth(1).click()
    assert.deepEqual(await page.evaluate(()=>window.played),[['alt','b167','b169'],'b167'])
    await page.getByRole('button',{name:'Lire dans l’ordre',exact:true}).click()
    assert.deepEqual(await page.evaluate(()=>window.played),[['alt','b167','b169'],'alt'])
    await capture('diffusion')
  }
  await page.getByRole('button',{name:'Tous les épisodes'}).click()
  await page.getByText(/Numérotation absolue/).first().waitFor()
  await page.getByRole('button',{name:'← Retour',exact:true}).click()
  await cards('Bleach').first().waitFor()
  if(upgrade){
    await page.getByRole('button',{name:'Gérer la bibliothèque',exact:true}).click()
    await page.getByRole('button',{name:'Restaurer le catalogue précédent',exact:true}).click()
    await page.locator('.mc-card:not([data-type="unknown"])').filter({hasText:'Bleach'}).waitFor({state:'detached'})
    await page.locator('.mc-card').filter({hasText:'Orbite'}).first().waitFor()
    await page.evaluate(()=>window.runScan('/',false))
    await cards('Bleach').first().waitFor()
  }
  assert.ok(workers>0)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  console.log(label,width,'· arc 04, épisode 168 et retour vérifiés')
  await context.close()
}
const browser=await launchFixture()
try{
  for(const width of [390,1366]) for(const upgrade of [true,false]) await verify(browser,width,upgrade)
}finally{await browser.close()}
