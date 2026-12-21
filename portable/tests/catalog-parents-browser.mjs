import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {deepFiles} from './deep-fixture.mjs'

const files=deepFiles()
for(let i=1;i<=65;i++) files.push({id:'long'+i,parent:'anime',name:'Horizon.2012.S01E'+String(i).padStart(2,'0')+'.mkv'})
for(const [id,pos] of [['c','S02E01'],['b','S01E02'],['a','S01E01']]){
  files.push({id,parent:'anime',name:'Fullmetal Alchemist.2003.'+pos+'.mkv'})
}

const films=[{id:'bond',name:'james bond - intégrale des 26 films (1962 - 2015)',parent:'',folder:true},
  {id:'films',name:'Films',parent:'',folder:true}]
for(const [i,title] of ['Dr No','From Russia With Love','Goldfinger'].entries())
  films.push({id:'b'+i,parent:'bond',name:(1962+i)+' '+title+' MULTI 1080p BluRay x265 AC3-Dam.mkv'})
// Complete the 26-title collection with synthetic films in reverse order.
for(let i=25;i>=3;i--) films.push({id:'b'+i,parent:'bond',
  name:(1962+i*2)+' Mission '+String.fromCharCode(65+i)+' Horizon MULTI 1080p.mkv'})
for(let i=35;i>=0;i--) films.push({id:'f'+i,parent:'films',
  name:(i===0?'Aube':'Rivage du Lac '+String.fromCharCode(65+i%26)+'a')+'.'+(1980+i)+'.mkv'})

async function setup(files){
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const last=files.find(f=>f.id==='b25'&&f.parent==='bond')
    let jpeg
    if(last){
      jpeg=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve,'image/jpeg'))
      files.push({id:'cover',parent:'bond',name:last.name.replace(/\.mkv$/,'-poster.jpg'),size:jpeg.size})
    }
    const db=createMemoryIndexBackend(),index=new Map(files.map(f=>[f.id,f]))
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const session={access:'owner',revision:1,signal:new AbortController().signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    if(jpeg) session.chunks=async function*(id){
      if(id==='cover') yield new Uint8Array(await jpeg.arrayBuffer())
    }
    const view=mount(session,{index:()=>index,report:e=>{throw e},
      play:(entries,selected=entries[0])=>{window.result=[entries.map(e=>e.id),selected.id]}})
    await view.load()
    await view.start(null)
    window.revoke=(id='c')=>{index.delete(id);session.revision++;view.refresh()}
}
const renderHtml=files=>'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><main id="catalog-home"></main><aside id="catalog-progress"></aside>'+
  '<script type="module">await ('+setup.toString()+')('+JSON.stringify(files)+')</script>'
if(process.argv.includes('--html')){console.log(renderHtml(process.argv.includes('--films')?films:files));process.exit(0)}

async function verify(browser,width){
  const context=await browser.newContext({viewport:{width,height:800}})
  const requests=[]
  const page=await context.newPage()
  const origin='http://127.0.0.1:1420'
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(['/', '/films'].includes(url.pathname)) return route.fulfill({contentType:'text/html',body:renderHtml(url.pathname==='/'?files:films)})
      if(/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(7000)
  await page.goto(origin)

  const home=page.locator('#catalog-home')
  const button=(node,name)=>node.getByRole('button',{name,exact:true})
  const back=()=>button(home,'← Retour').first().click()
  const episodes=home.locator('.mc-parent-units')
  const current=episodes.locator('.mc-version[aria-current=true]')
  const cards=home.locator('.mc-card').filter({hasText:/fullmetal/i})
  const verifyEpisode=async()=>{
    await episodes.locator('h2').filter({hasText:'Toute la série'}).waitFor()
    assert.equal(await episodes.locator('.mc-version').count(),3)
    assert.equal(await current.count(),1)
    assert.match(await current.innerText(),/S01E02|Ép. 2/i)
    await button(current,'Lire').click()
    assert.deepEqual(await page.evaluate(()=>window.result),[['a','b','c'],'b'])
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  await cards.first().click()
  const detail=button(home.locator('.mc-units .mc-version'),'Voir la fiche')
  await detail.nth(1).click()
  await verifyEpisode()
  await back()
  await detail.nth(1).waitFor()
  await back()
  await home.locator('.mc-saga-card').filter({hasText:/ghost in the shell/i}).first().click()
  const works=home.locator('.mc-grid .mc-card')
  await works.filter({hasText:/laughing man/i}).click()
  const saga=home.locator('.mc-parent-saga')
  await button(saga.locator('.mc-film-card').filter({hasText:/stand alone/i}).first(),'Voir la fiche').click()
  await detail.nth(1).waitFor()
  await back()
  await saga.first().waitFor()
  await page.reload()
  await home.locator('.mc-card').filter({hasText:'Horizon'}).first().click()
  const units=home.locator('.mc-units')
  const more=button(units,'Voir la suite')
  await more.click()
  await button(units.locator('.mc-version'),'Voir la fiche').nth(48).click()
  await current.waitFor()
  assert.match(await current.innerText(),/Ép. 49/)
  await button(current,'Lire').click()
  assert.equal(await page.evaluate(()=>window.result[0].length),65)
  await button(episodes,'Voir les précédents').click()
  await button(episodes,'Voir les précédents').click()
  assert.equal(await episodes.locator('.mc-version').count(),65)
  await back()
  assert.equal(await units.locator('.mc-version').count(),60)
  await page.reload()
  await button(home,'Gérer la bibliothèque').click()
  await home.getByText('Filtres de bibliothèque',{exact:true}).click()
  await home.getByLabel('Par fichier',{exact:true}).check()
  await cards.filter({hasText:'S01E02'}).first().click()
  await verifyEpisode()
  await page.evaluate(()=>window.revoke())
  await page.waitForFunction(()=>document.querySelectorAll(".mc-parent-units .mc-version").length<3)
  await page.goto(origin+'/films')
  await home.locator('.mc-saga-card').filter({hasText:/james bond/i}).first().click()
  await works.filter({hasText:/Dr No/i}).first().click()
  const bonds=saga.locator('.mc-film-rail .mc-film-card')
  await bonds.nth(2).waitFor()
  assert.equal(await bonds.count(),26)
  assert.equal(await bonds.locator('.mc-film-cover').count(),26)
  assert.ok(await saga.locator('.mc-film-rail').evaluate(el=>el.scrollWidth>el.clientWidth))
  const poster=bonds.last().locator('.mc-film-cover img')
  assert.equal(await poster.count(),0)
  await bonds.last().scrollIntoViewIfNeeded()
  await poster.waitFor()
  assert.ok(await poster.evaluate(img=>img.naturalWidth>0&&img.clientWidth>0))
  await bonds.first().scrollIntoViewIfNeeded()
  await poster.waitFor({state:'detached'})
  assert.match(await bonds.first().innerText(),/1962/)
  assert.equal(await bonds.first().getAttribute('aria-current'),'true')
  await button(bonds.nth(1),'Lire').click()
  assert.deepEqual(await page.evaluate(()=>window.result),[Array.from({length:26},(_,i)=>'b'+i),'b1'])
  await button(bonds.nth(1),'Voir la fiche').click()
  assert.equal(await bonds.nth(1).getAttribute('aria-current'),'true')
  await back()
  assert.equal(await bonds.first().getAttribute('aria-current'),'true')
  await page.reload()
  await home.locator('.mc-searchbar input[type=search]').fill('Aube')
  await home.locator('.mc-card').filter({hasText:/Aube/}).first().click()
  const rail=home.locator('.mc-parent-folder .mc-film-rail')
  const movies=rail.locator('.mc-film-card')
  await movies.first().waitFor()
  assert.equal(await movies.count(),30)
  assert.ok(await rail.evaluate(el=>el.scrollWidth>el.clientWidth))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await button(rail,'Voir la suite').click()
  assert.equal(await movies.count(),36)
  await button(movies.last(),'Voir la fiche').click()
  await back()
  assert.equal(await movies.count(),36)
  assert.ok(await rail.evaluate(el=>el.scrollLeft>0))
  await page.evaluate(()=>window.revoke('f1'))
  await page.waitForFunction(()=>!document.querySelector('.mc-parent-folder')||
    !document.querySelector('.mc-parent-folder').innerText.includes('1981'))
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  console.log(width,'px · fiche épisode, série, saga, dossier, retour, lecture et révocation OK')
  await context.close()
}
const browser=await launchFixture()
try{for(const width of [1366,390]) await verify(browser,width)}
finally{await browser.close()}
