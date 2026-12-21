// Unlock, pending recovery and explicit selection use the actual encrypted stores.
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {launchFixture} from './launch-fixture.mjs'

const browser=await launchFixture()
try{
  const traces=[]
  for(const mode of ['migration','quota','manual','login']){
    const page=await browser.newPage()
    const origin='http://127.0.0.1:1420',errors=[]
    page.setDefaultTimeout(10000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===origin){
        if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
          '<main id="catalog-home" hidden></main><aside id="catalog-progress"></aside>'})
        if(/^\/[a-z0-9-]+\.js$/.test(url.pathname))
          return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
      }
      errors.push(url.origin)
      return route.abort()
    })
    await page.goto(origin)
    await page.evaluate(async mode=>{
      const {analyze}=await import('./catalog-engine.js')
      const {mount}=await import('./catalog-ui.js')
      const {createMemoryIndexBackend}=await import('./local-index.js')
      const {createCatalog}=await import('./catalog-store.js')
      const {createKnowledge}=await import('./catalog-knowledge.js')
      const {createResumeStore}=await import('./catalog-resume-store.js')
      const {sha256}=await import('./crypto.js')
      const db=createMemoryIndexBackend()
      const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
      const identity={profileId:'device',prefix:'test',origin:'localhost'}
      const entries=[{id:'a',folder:true,name:'Séries',parent:''},{id:'v',name:'Aube (2011) S01E01.mkv',parent:'a'}]
      if(mode==='migration'){
        entries[0].name='Films'
        entries[1].name='2013 Scary Movie 5 MULTI 1080p BluRay x265 AC3-Dam.mkv'
      }
      const session={id:'synthetic',signal:new AbortController().signal,revision:1,access:'owner',entries,
        hasEntry:id=>entries.some(e=>e.id===id),
        refreshCatalogIndex:async()=>{scans++;return {at:Date.now()}},
        openResumeStore:()=>createResumeStore(session,key,identity,db),
        openCatalogKnowledge:()=>createKnowledge(session,key,identity,db),
        openMediaCatalog:()=>createCatalog(session,key,identity,null,db)}
      const {rows}=analyze(entries,['a'])
      if(mode==='migration'){
        const {id,parent,name,signature}=rows[0]
        rows[0]={id,parent,name,signature:signature.replace(/^classified:\[\d+,/,'unknown:[18,'),
          title:'2013 Scary Movie 5 AC3-Dam',type:'unknown',review:true,group:'source:'+id}
      }
      const taskId=crypto.randomUUID()
      const seed=await session.openMediaCatalog()
      await seed.load()
      await seed.save(rows,{metadataTaskId:taskId,automaticRoots:mode==='manual'?undefined:['a'],followedRoots:['a'],
        onlineConfig:{profile:'standard',enabled:true,automatic:true,providers:mode==='migration'?['wikidata']:['tvmaze']}})
      seed.close()
      if(mode==='quota'){
        const task=await sha256(JSON.stringify(['task',session.id,taskId]))
        const group=await sha256(JSON.stringify(['group',session.id,taskId,rows[0].group]))
        await new Promise((resolve,reject)=>{
          const req=indexedDB.open('endmii-editorial-rate-v1',1)
          req.onupgradeneeded=()=>req.result.createObjectStore('rate')
          req.onerror=()=>reject(req.error)
          req.onsuccess=()=>{
            const tx=req.result.transaction('rate','readwrite')
            tx.objectStore('rate').put({families:{},generation:0,starts:[],tasks:{
              [task]:{spent:3,last:Date.now(),groups:{[group]:{spent:3,providers:['tvmaze'],search:1,detail:2}}}}},1)
            tx.oncomplete=()=>{req.result.close();resolve()}
            tx.onabort=()=>reject(tx.error)
          }
        })
        const queue=await session.openResumeStore()
        await queue.load()
        await queue.save([{id:'old',taskId,groupId:rows[0].group,ids:['v'],term:'Aube',provider:'tvmaze',
          kind:'series',status:'done',results:[],attempts:1,createdAt:Date.now()}])
        queue.close()
      }
      window.eventsSeen=[]
      window.scans=window.sent=0
      window.requests=[]
      window.fetch=async input=>{
        requests.push(String(input))
        sent++
        const url=new URL(input)
        if(mode==='migration'&&url.origin==='https://www.wikidata.org') return Response.json({search:[]})
        if(url.origin!=='https://api.tvmaze.com') throw Error('unexpected provider')
        const show={name:'Aube',id:321,premiered:'2011-01-01'}
        return Response.json(url.pathname.startsWith('/search')?[{show}]:
          {...show,_embedded:{episodes:[{id:22,name:'Début',season:1,number:1}]}})
      }
      let view
      window.unlock=async pending=>{
        view?.close()
        if(pending){
          const store=await session.openMediaCatalog()
          const {state}=await store.load()
          await store.save([],{...state,analysisRun:{id:crypto.randomUUID(),stage:'waiting',roots:['a'],attempt:1,retryAt:Date.now()}})
          store.close()
        }
        view=mount(session,{index:()=>new Map(entries.map(e=>[e.id,e])),mediaProgress:e=>{if(e) eventsSeen.push(e)},
          report:()=>eventsSeen.push({phase:'failed'})})
        await view.load()
        view.refresh()
        dispatchEvent(new Event('pageshow'))
      }
      window.inspectTask=async()=>{
        const store=await session.openMediaCatalog()
        const {state,rows}=await store.load()
        store.close()
        return {same:state.metadataTaskId===taskId,queue:state.queueTaskId===taskId,series:rows[0].editorial?.id}
      }
      window.changeDrive=()=>{session.revision++;view.refresh()}
      await unlock(mode==="quota")
      if(mode==='manual') await view.start(['a'])
    },mode)
    if(mode==='migration'){
      await page.waitForFunction(()=>eventsSeen.at(-1)?.phase==='done')
      const inspect=()=>page.evaluate(()=>({scans,requests}))
      const before=await inspect()
      assert.equal(before.scans,1)
      assert.equal(before.requests.length,1)
      assert.equal(new URL(before.requests[0]).searchParams.get('search'),'Scary Movie 5')
      await page.evaluate(()=>unlock(false))
      await page.waitForTimeout(2100)
      assert.deepEqual(await inspect(),before)
      assert.deepEqual(errors,[])
      await page.close()
      console.log('Reclassement RC44 unique à la connexion OK')
      continue
    }
    if(mode!=='quota'){
      await page.waitForFunction(()=>eventsSeen.at(-1)?.phase==='done')
      const trace=await page.evaluate(async()=>({requests,scans,series:(await inspectTask()).series,
        phases:[...new Set(eventsSeen.map(e=>e.phase))]}))
      assert.equal(trace.series,321)
      assert.equal(trace.scans,1)
      assert.equal(trace.requests.length,2)
      assert.deepEqual(errors,[])
      traces.push(trace)
      await page.close()
      continue
    }
    const check=()=>page.evaluate(()=>({sent,scans,phases:eventsSeen.map(e=>e.phase)}))
    await page.waitForFunction(()=>eventsSeen.at(-1)?.phase==='partial')
    assert.equal((await check()).sent,0)
    assert.equal((await page.evaluate(()=>inspectTask())).same,true)
    const spent=await check()
    await page.evaluate(()=>unlock(false))
    await page.waitForTimeout(900)
    assert.deepEqual(await check(),spent)
    const button=page.getByRole('button',{name:'Nouvelle analyse de cette sélection'})
    await button.click()
    await page.waitForFunction(()=>eventsSeen.at(-1)?.phase==='done')
    assert.deepEqual(await page.evaluate(()=>inspectTask()),{same:false,queue:true,series:321})
    assert.equal((await check()).sent,2)
    const before=await check()
    await page.evaluate(()=>unlock(false))
    await page.waitForTimeout(2100)
    assert.deepEqual(await check(),before)
    await page.evaluate(()=>changeDrive())
    await page.waitForFunction(()=>scans===3&&eventsSeen.at(-1)?.phase==='done')
    assert.equal((await check()).sent,2)
    assert.deepEqual(errors,[])
    await page.close()
  }
  assert.deepEqual(traces[1],traces[0])
  console.log('Parité automatique et manuelle OK')
  console.log('Connexion sans relance, reprise à crédit constant, analyse explicite, réception Drive OK')
}finally{await browser.close()}
