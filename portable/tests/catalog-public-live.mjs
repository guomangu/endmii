// Public fixtures only. No account, vault, stored credentials or user input.
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {fileURLToPath} from 'node:url'
if(process.env.ENDMII_LIVE_PUBLIC!=='1') process.exit(0)
const browser=await chromium.launch()
try{
 const page=await browser.newPage({serviceWorkers:'block'})
 const origin='http://127.0.0.1:1420'
 await page.route(origin+'/**',route=>{
   const name=new URL(route.request().url()).pathname
   if(name==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
   if(!/^\/portable\/[a-z0-9-]+\.js$/.test(name)) return route.abort()
   return route.fulfill({path:fileURLToPath(new URL('../..'+name,import.meta.url))})
 })
 page.on('response',r=>{if(!r.url().startsWith(origin)) console.log(new URL(r.url()).host,r.status())})
 page.on('requestfailed',r=>console.log(new URL(r.url()).pathname,r.failure()?.errorText))
 page.on('console',m=>{if(m.type()==='log') console.log(m.text())})
 await page.goto(origin)
 const errors=await page.evaluate(async()=>{
  const {createMemoryIndexBackend}=await import('/portable/local-index.js')
  const {createKnowledge}=await import('/portable/catalog-knowledge.js')
  const {configureOnline,onlineRequest}=await import('/portable/catalog-online.js')
  const {specialistQuery}=await import('/portable/catalog-specialists.js')
  const {frenchIntro}=await import('/portable/catalog-additional.js')
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const controller=new AbortController(), signal=controller.signal
  const session={id:'fixture',access:'owner',signal,openCatalogKnowledge:()=>createKnowledge(session,key,
    {profileId:'fixture',origin:location.origin,prefix:'public-test'},createMemoryIndexBackend())}
  const config={enabled:true,automatic:true,profile:'standard',providers:['tvmaze','wikidata','wikipedia','openopus','bnf','openlibrary']}
  configureOnline(session,config)
  const {autoEnrich}=await import('/portable/catalog-batch.js')
  const {analyze}=await import('/portable/catalog-engine.js')
  const {isVerified}=await import('/portable/catalog-relations.js')
  const {createIndex}=await import('/portable/catalog-views.js')
  const errors=[]
  for(const [kind,title,year] of [['series','Dark','2017'],['film','Interstellar','2014'],['bnf','Germinal'],
    ['openlibrary','Dune'],['openopus','Debussy'],['music','Abbey Road','1969'],['wikipedia','Q13417189']]){
   const scope={groupId:title,taskId:'public',allowed:()=>true,signal}
   try{
    if(year){
     const records=kind==='series'?Array.from({length:3},(_,i)=>({id:String(i),name:title+' ('+year+') S01E0'+(i+1)+'.mkv'})):
       kind==='film'?[{id:'film',name:title+' ('+year+').mkv'}]:
       [{id:'album',name:'01 - Come Together.flac',knownTags:{album:title,albumArtist:'The Beatles',year:Number(year),track:1}}]
     const {rows}=analyze(records)
     let data
     const stats=await autoEnrich({...scope,groups:[rows],session,config,accept:(list,item)=>{
       if(list.length!==records.length) throw Error('Groupe incomplet')
       data=item
     }})
     if(!data || stats.files!==records.length) throw Error('Association absente '+JSON.stringify(stats))
     const verified=rows.map(row=>({...row,editorial:data}))
     if(!verified.every(isVerified)||!createIndex([verified]).values('genre').length) throw Error('Groupes manquants')
     console.log(JSON.stringify({title,year:data.year,genres:data.genres?.length,directors:data.directors,artists:data.artists,episodes:data.episodes?.length,files:stats.files}))
     if(data.year!==year||!data.genres?.length||kind==='film'&&!data.directors?.includes('Christopher Nolan')||
       kind==='series'&&data.episodes?.length!==26||kind==='music'&&!data.artists?.includes('The Beatles')) throw Error('Fiche incomplète')
    }else if(kind==='wikipedia'){
     const result=await frenchIntro(title,(spec,init)=>onlineRequest(session,{...scope,...spec},init),scope.allowed)
     console.log('FR '+result.fields.wikipediaPage+' save='+result.save)
    }else{
     const res=await onlineRequest(session,{...scope,provider:kind,url:specialistQuery(kind,title),operation:'search',kind:'audiobook',interactiveOnly:true})
     const {notices}=await res.json()
     if(!notices?.length) throw Error('Notice absente')
     console.log(kind+' '+notices.length+' '+notices[0].name)
    }
   }catch(e){errors.push([kind,e.code||e.message])}
  }
  controller.abort()
  return errors
 })
 console.log({errors})
 if(errors.length) process.exitCode=1
}finally{await browser.close()}
