// Chromium, actual module worker + encrypted records in a memory backend.
// No application account, audio/video bytes or external network required.
import {launchFixture} from './launch-fixture.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

async function benchmark(browser,n,width){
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
        return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
    }
    requests.push(url.origin)
    return route.abort()
  })
  let workers=0
  page.on('worker',()=>workers++)
  await page.goto(origin)
  const result=await page.evaluate(async count=>{
    const {mount}=await import('/catalog-ui.js')
    const {createCatalog}=await import('/catalog-store.js')
    const {createMemoryIndexBackend}=await import('/local-index.js')
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=createMemoryIndexBackend(), controller=new AbortController()
    const files=Array.from({length:count},(_,i)=>({id:String(i),parent:'',name:'Aube '+i+'.2024.mkv',size:1e14/count}))
    const index=new Map(files.map(row=>[row.id,row]))
    let failed=false
    const session={access:'owner',revision:1,signal:controller.signal,entries:files,hasEntry:id=>index.has(id),
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'test',origin:'localhost'},null,db)}
    const view=mount(session,{index:()=>index,report:()=>{failed=true}})
    await view.load()
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
    await frame()
    let first=0,maxTask=0,longTasks=0
    const sample=entries=>{
      for(const entry of entries){
        maxTask=Math.max(maxTask,entry.duration)
        longTasks++
      }
    }
    const observer=new PerformanceObserver(list=>sample(list.getEntries()))
    observer.observe({entryTypes:['longtask']})
    const start=performance.now()
    const mutation=new MutationObserver(()=>{
      if(!first&&document.querySelector('.mc-card')) requestAnimationFrame(()=>{
        if(!first) first=performance.now()-start
      })
    })
    mutation.observe(document.body,{childList:true,subtree:true})
    await view.start(null)
    await frame()
    await frame()
    sample(observer.takeRecords())
    observer.disconnect()
    mutation.disconnect()
    const total=performance.now()-start
    const cards=document.querySelectorAll('.mc-card').length
    const done=document.querySelector('#catalog-progress').textContent.includes('Analyse terminée')
    view.close()
    controller.abort()
    return {first:Math.round(first),ms:Math.round(total),maxTask,longTasks,cards,failed,done}
  },n)
  assert.ok(workers>0 && result.first>0 && result.done && !result.failed)
  assert.equal(requests.length,0)
  assert.ok(result.cards<=24)
  console.log([n,width,result.first,result.ms,result.maxTask,result.longTasks,result.cards,requests.length].join(','))
  await context.close()
}
if(process.argv.includes('--measure')){
  const browser=await launchFixture({loopback:true})
  try{
    console.log('files,width,first_frame_ms,total_ms,max_long_task_ms,long_tasks,cards,external_requests')
    for(const n of [1000,10000,100000,500000]){
      if(n>Number(process.env.CATALOG_LIMIT||500000)) break
      for(const width of [1366,390]) await benchmark(browser,n,width)
    }
  }finally{await browser.close()}
}
