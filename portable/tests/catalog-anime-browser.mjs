// Chromium, actual module worker + encrypted records in a memory backend.
// No application account, audio/video bytes or external network required.
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

async function verify(browser,width,fixture){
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
  const result=await page.evaluate(async fixture=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const {automaticIdentity}=await import('/catalog-batch.js')
    const files=fixture||[{name:'Animes',id:'a',folder:true,parent:''}],titles=[]
    if(!fixture) for(let i=0;i<36;i++){
      const name='Aube '+String.fromCharCode(65+Math.floor(i/7))+String.fromCharCode(65+i%7)
      titles.push(name)
      files.push({name,id:'f'+i,parent:'a',folder:true})
      for(const n of [1,2,3]){
        const stem=i<7?name+'.S01E':''
        files.push({id:i+'_'+n,parent:'f'+i,name:stem+'0'+n+'.mkv'})
      }
    }
    const index=new Map(files.map(row=>[row.id,row]))
    for(const file of files) Object.defineProperty(file,'blob',{get(){throw Error('Original interdit')}})

    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const start=async()=>{
      const view=mount(session,{index:()=>index,report:e=>{throw e}})
      await view.load()
      return view
    }
    const view=await start()
    await view.start([fixture?'j':'a'])
    window.reopen=async()=>{
      view.close()
      await start()
    }
    const store=await session.openMediaCatalog()
    const {rows}=await store.load()
    store.close()
    const eligible=new Set(rows.filter(r=>automaticIdentity(r)).map(r=>r.group))
    return {titles,sources:rows.length,eligible:eligible.size}
  },fixture)
  const checkCards=async expected=>{
    const groups=await page.locator('.mc-rail,.mc-grid').evaluateAll(nodes=>nodes.map(node=>
      [...node.querySelectorAll('.mc-card')].map(card=>[card.dataset.target,card.querySelector('span').textContent])))
    for(const group of groups) assert.equal(new Set(group.map(([id])=>id)).size,group.length)
    const titles=new Map(groups.flat())
    assert.deepEqual([...titles.values()].sort(),expected.slice().sort())
  }
  if(fixture){
    assert.equal(result.sources,6)
    await page.evaluate(()=>window.reopen())
    await context.setOffline(true)
    const card=page.locator('.mc-card')
    await card.first().waitFor()
    await checkCards(['Ajin'])
    await card.first().click()
    await page.locator('.mc-version').first().waitFor()
    const labels=await page.locator('.mc-version .mc-number').allTextContents()
    assert.deepEqual(labels.map(name=>Number(name.match(/\d+/)?.[0])),[1,2,3,4,5,6])
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,[])
    assert.ok(workers>0)
    await context.close()
    console.log('Ajin · 1 fiche, 6 positions',width)
    return
  }
  assert.equal(result.sources,108)
  assert.equal(result.eligible,7)
  const progress=page.locator('#catalog-progress')
  assert.match(await progress.locator('strong[role=status]').innerText(),/36 œuvres en local/)
  const summary=page.getByText('Détail par dossier',{exact:true})
  await summary.click()
  const folders=summary.locator('..').locator('li')
  await folders.first().waitFor()
  assert.equal(await folders.count(),36)
  assert.deepEqual((await folders.locator('strong').allTextContents()).sort(),result.titles.sort())
  await page.evaluate(()=>window.reopen())
  await context.setOffline(true)
  const all=page.getByRole('button',{name:'Animés · Voir 36 titres',exact:true})
  await all.waitFor()
  const check=()=>checkCards(result.titles)
  await check()
  await all.click()
  await page.locator('.mc-grid .mc-card').first().waitFor()
  await check()
  await page.locator('.mc-grid .mc-card').last().click()
  await page.locator('.mc-version').first().waitFor()
  assert.equal(await page.locator('.mc-version').count(),3)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  assert.ok(workers>0)
  await context.close()
  console.log('Animés · 108 sources, 36 cartes distinctes, 7 recherches admissibles',width)
}
const fixture=[{id:'a',folder:true,name:'Animes',parent:''},{id:'j',folder:true,name:'Ajin',parent:'a'}]
function add(name,folder=false,parent='j'){
  const id=String(fixture.length)
  fixture.push({id,parent,name,folder})
  return id
}
for(let n=1;n<=6;n++){
  const stem='[Studio] Ajin '+(n===5?'- ':'')+'0'+n+(n===2?'v2':'')+' vostfr HD.Team@example.invalid'
  const lower=stem.toLowerCase()
  add('0.jpg',false,add(lower+'.trickplay',true))
  for(const name of [stem+'.mp4',lower+'-poster.jpg',lower+'-thumb.jpg',stem+'.nfo',lower+'.nfo']) add(name)
}
for(const name of ['backdrop.jpg','folder.jpg','landscape.jpg','logo.png','season01-poster.jpg','tvshow.nfo']) add(name)
const browser=await launchFixture()
try{
  for(const width of [1366,390]){
    await verify(browser,width,fixture)
    await verify(browser,width)
  }
}finally{await browser.close()}
