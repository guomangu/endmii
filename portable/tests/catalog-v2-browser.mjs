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
        return route.fulfill({path:process.env.CATALOG_WEB_DIR?process.env.CATALOG_WEB_DIR+url.pathname:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(3000);let workers=0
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
    let profileId='device'
    const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId,prefix:'test',origin:'localhost'},null,db)}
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
    await store.save([{...film,editorial:{genres:['Genre isolé']},manual:true,tags:{genre:['Science-fiction'],universe:['Les Confins']}}],state)
    store.close()
    let view=await start()
    window.changeProfile=async()=>{view.close();profileId='other';view=await start();await view.start(null)}
    window.reopen=async()=>{view.close();view=await start()}
  })
  await context.setOffline(true)
  const cards=name=>page.locator('.mc-card').filter({hasText:name})
  await cards('Orbite').first().waitFor(); assert.equal(await page.locator('.mc-panel').filter({hasText:'Les Confins'}).locator('.mc-card').filter({hasText:'Orbite'}).count(),1)
  const manage=page.getByRole('button',{name:'Gérer la bibliothèque',exact:true})
  await manage.click()
  for(const [axis,label] of [['Genres','Science-fiction'],['Univers','Les Confins']]){
    await page.getByRole('button',{name:axis,exact:true}).click()
    await page.getByRole('button',{name:'Tout voir · '+(axis==='Genres'?'Genre':'Univers')+' · '+label,exact:true}).click()
    assert.equal(await cards('Orbite').count(),1)
    await page.getByRole('button',{name:'← Vue précédente',exact:true}).click()
  }
  await page.screenshot({path:'target/qa-v2/orbite-'+width+'.png',fullPage:true})
  assert.equal(await page.locator('h3').filter({hasText:'Genre isolé'}).count(),0)
  const button=text=>page.getByRole('button',{name:text,exact:true})
  const fits=async step=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),step+' '+width)
  await fits('Accueil')
  await button('Animés').click()
  assert.equal(await cards('Orbite').count(),0)
  await cards('Hunter').first().click()
  await button('← Retour').click()
  await button('← Vue précédente').click()
  await cards('Orbite').first().waitFor(); assert.equal(await cards('Orbite').count(),1)
  const panel=page.locator('.mc-organize')
  await panel.locator('summary').click()
  const group=panel.locator("select").first()
  await button('Catégories de l’accueil').click()
  await button('Monter · Genre').click()
  const order=()=>panel.locator('.mc-categories strong').allTextContents()
  const changed=await order()
  assert.equal(changed[1],'Genre')
  await button('Épingler · Genre').click()
  assert.match(await page.locator('h3:visible').first().innerText(),/Science-fiction/)
  await button('Réduire · Genre').click()
  await button('Masquer · Univers').click()
  await fits('Catégories')
  const preset=panel.locator('select').nth(1)
  for(const [key,axis] of Object.entries({cinema:'director',music:'genre',reading:'author',family:'tag',personal:'folder',technical:'resolution',series:'series'})){
    await preset.selectOption(key)
    assert.equal(await group.inputValue(),axis)
  }
  await cards('Hunter').first().waitFor()
  await panel.getByText('Enregistrer cette vue',{exact:true}).click()
  await page.getByLabel('Nom de la collection dynamique').fill('Mes séries')
  await button('Enregistrer cette vue').last().click()
  await button('Ouvrir cette vue').waitFor()
  await page.evaluate(()=>window.reopen())
  await manage.click()
  await panel.locator('summary').click()
  await panel.getByText('Enregistrer cette vue',{exact:true}).click()
  await button('Ouvrir cette vue').click()
  assert.equal(await group.inputValue(),'series')
  await cards('Hunter').first().click()
  await page.getByText(/Numérotation absolue · 10 source/).first().waitFor()
  assert.equal(await page.getByText(/Numéro absolu \d+/).count(),10)
  await fits('Détail')
  await button('← Retour').click()
  await button('← Accueil de la rubrique').click()
  const categories=button('Catégories de l’accueil')
  if(await categories.getAttribute('aria-expanded')==='false') await categories.click()
  assert.deepEqual(await order(),changed)
  for(const name of ['Désépingler · Genre','Développer · Genre','Afficher · Univers']) await button(name).waitFor()
  await page.locator('.mc-tile').filter({hasText:'Science-fiction'}).waitFor()
  assert.equal(await page.locator('h3').filter({hasText:'Les Confins'}).count(),0)
  await page.screenshot({path:'target/qa-v2/categories-'+width+'.png',fullPage:true})
  await page.evaluate(()=>window.reopen())
  await manage.click()
  const axis=page.getByLabel('Axe du groupe')
  const name=page.getByLabel('Nouvel axe')
  const value=page.getByLabel('Nom du groupe',{exact:true})
  const add=button('Ajouter au groupe')
  async function links(){
    await cards('Orbite').first().click()
    await page.getByText('Retrouver aussi dans',{exact:true}).click()
  }
  async function create(label,text){
    await axis.selectOption('custom')
    await name.fill(label)
    await value.fill(text)
    await add.click()
    await cards('Orbite').first().waitFor()
  }
  await links()
  await button("Genre · Genre isolé").waitFor()
  await axis.selectOption('custom')
  await name.fill('__proto__')
  await value.fill('Test')
  await add.click()
  assert.equal(await name.evaluate(node=>node.validity.valid),false)
  await create('Ambiance','Serein')
  await links()
  await axis.selectOption('custom:ambiance')
  assert.deepEqual(await page.locator('#mc-group-values option').allTextContents(),['Serein'])
  await create('Projet','<b>Été</b>')
  await page.evaluate(()=>window.reopen())
  await manage.click()
  await panel.locator('summary').click()
  await group.selectOption('custom:ambiance')
  await panel.locator('select').nth(2).selectOption('custom:projet')
  await page.getByRole('button',{name:/Tout voir · Ambiance · Serein/}).click()
  await page.locator('h3').filter({hasText:'Projet · <b>Été</b>'}).waitFor()
  assert.equal(await page.locator('h3 b').count(),0)
  await fits('Axes personnels')
  await page.screenshot({path:'target/qa-v2/axes-'+width+'.png',fullPage:true})
  await links()
  await button('Ambiance · Serein').locator('..').getByText('Retirer de ce groupe').click()
  await button('← Retour').waitFor({state:'hidden'})
  await page.evaluate(()=>window.reopen())
  await manage.click()
  await panel.locator('summary').click()
  await group.selectOption('custom:projet')
  assert.equal(await group.locator('option[value="custom:ambiance"]').count(),0)
  await links()
  assert.equal(await button('Ambiance · Serein').count(),0)
  await button('Projet · <b>Été</b>').waitFor()
  await page.evaluate(()=>window.changeProfile())
  await manage.click()
  await panel.locator('summary').click()
  await group.selectOption('series')
  assert.equal(await group.locator('option[value^="custom:"]').count(),0)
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
