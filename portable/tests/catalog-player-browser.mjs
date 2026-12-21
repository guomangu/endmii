import {launchFixture} from './launch-fixture.mjs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

// A real WebM passes from the series page into the production viewer. Reverse
// Drive order and cross both the 24-item player page and the season boundary.
const clip=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=160x90:r=15:d=10','-c:v','libvpx','-threads','1','-f','webm','pipe:1'])
const browser=await launchFixture()
try{
  const page=await browser.newPage({viewport:{width:1140,height:840}})
  const origin='http://127.0.0.1:1420',errors=[]
  page.setDefaultTimeout(9000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin){
      if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><main id="catalog-home"></main><aside id="catalog-progress"></aside>'})
      if(/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname))
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    errors.push(url.origin)
    return route.abort()
  })
  await page.goto(origin)
  const names=await page.evaluate(async video=>{
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const {createCatalog}=await import('/catalog-store.js')
    const {mount}=await import('/catalog-ui.js')
    const {preview,closeViewer}=await import('/viewer.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const controller=new AbortController(),db=createMemoryIndexBackend()
    const blob=new Blob([Uint8Array.from(atob(video),c=>c.charCodeAt(0))],{type:'video/webm'})
    const names=Array.from({length:27},(_,i)=>'Brumes.S0'+(i<24?1:2)+'E'+String(i%24+1).padStart(2,'0')+'.webm')
    const entries=names.map((name,i)=>({name,id:'e'+i,parent:'',size:blob.size})).reverse()
    const index=new Map(entries.map(e=>[e.id,e]))
    const session={access:'owner',preferences:{},revision:1,signal:controller.signal,entries,hasEntry:id=>index.has(id),
      read:async()=>blob,resume:async()=>{},
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const view=mount(session,{index:()=>index,play:(all,selected=all[0])=>preview(session,selected,all),report:e=>{throw e}})
    await view.load()
    await view.start(null)
    window.closePlayback=()=>closeViewer()
    window.finishSession=async()=>{await closeViewer();view.close();controller.abort()}
    return names
  },clip.toString('base64'))
  await page.locator('.mc-card').filter({hasText:'Brumes'}).first().click()
  const episodes=page.locator('.mc-version')
  await episodes.nth(26).waitFor({state:'attached'})
  await episodes.nth(23).getByRole('button',{name:'Lire',exact:true}).click()
  const check=async i=>{
    await page.waitForFunction(name=>document.querySelector('#guuu-view-title')?.textContent===name,names[i])
    assert.equal(await page.locator('.playlist-panel strong').textContent(),'File de lecture · '+(i+1)+' / 27')
    const offset=Math.floor(i/24)*24
    assert.deepEqual(await page.locator('.queue button').allTextContents(),names.slice(offset,offset+24).map((name,k)=>(offset+k+1)+name))
    await page.waitForFunction(()=>document.querySelector('dialog video')?.readyState>=2)
  }
  await check(23)
  await page.locator('dialog video').evaluate(async node=>{node.currentTime=9.7;await node.play()})
  await check(24)
  await page.locator('#viewer-prev').click()
  await check(23)
  await page.locator('#viewer-next').click()
  await check(24)
  await page.evaluate(()=>window.closePlayback())
  await episodes.nth(23).getByRole('button',{name:'Voir la fiche',exact:true}).click()
  const parent=page.locator('.mc-parent-units')
  const current=parent.locator('.mc-version[aria-current=true]')
  await current.waitFor()
  assert.equal(await parent.locator('.mc-version').count(),27)
  assert.equal(await current.evaluate(node=>Array.from(node.closest('.mc-parent-units').querySelectorAll('.mc-version')).indexOf(node)),23)
  await current.getByRole('button',{name:'Lire',exact:true}).click()
  await check(23)
  await page.locator('#viewer-next').click()
  await check(24)
  await page.evaluate(()=>window.finishSession())
  assert.deepEqual(errors,[])
  console.log('27 épisodes · démarrage au 24e, enchaînement réel, saison suivante, précédent et suivant OK')
}finally{await browser.close()}
