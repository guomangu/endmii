import test from 'node:test'
import assert from 'node:assert/strict'
import {autoEnrich,refreshPlan} from '../catalog-batch.js'
import {projectEditorial} from '../catalog-editorial.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {configureOnline} from '../catalog-transport.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {settings} from '../catalog-plan.js'

const row={id:'a',group:'work',type:'series',year:2011,title:'Orbite',season:1,episodes:[1]}
const ep={id:73,showId:44,title:'Départ',season:1,number:1}
const item={provider:'TVmaze',id:44,name:'Orbite',year:'2011',automatic:true,checkedAt:1,fieldCoverage:{},
  episodes:[ep],dates:'2011-02-01 – 2015-03-20',summary:'Personnel'}

test('Double épisode · un ID déjà attaché ne devient pas un second épisode',()=>{
  const [first]=projectEditorial([{...row,episodes:[1,2]}],item)
  const [next]=projectEditorial([first],{...item,episodes:[{...ep,number:2}]})
  assert.deepEqual(next.editorial.episodes,[ep])
  assert.equal(refreshPlan(next).reason,'ambiguous')
})

test('Position absolue vérifiée · la renumérotation conserve l’ID et une seule occurrence',()=>{
  const source={...row,episodes:[],absolute:8,providerPosition:{provider:'TVmaze',showId:44,mapping:'verified',episodeId:73,absolute:8}}
  const [first]=projectEditorial([source],item)
  const [next]=projectEditorial([first],{...item,episodes:[{...ep,number:2,title:''}]})
  assert.deepEqual(next.editorial.episodes,[{...ep,number:2}])
  assert.equal(next.editorial.fieldCoverage.episodes,true)
  const [missing]=projectEditorial([source],{...item,episodes:[]})
  assert.equal(refreshPlan(missing).priority,1)
})

async function setup(t,respond){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend(), identity={profileId:'synthetic',origin:'localhost',prefix:'test'}
  const controller=new AbortController(), urls=[], config=settings({profile:'standard',enabled:true,automatic:true,providers:['tvmaze','wikidata']})
  t.after(()=>controller.abort())
  const session={id:'synthetic',signal:controller.signal,access:'owner',
    openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
  configureOnline(session,config)
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(new URL(url).pathname)
    return Response.json(respond(new URL(url)),{headers:{'cache-control':'max-age=300','age':'200'}})
  })
  const run=async(rows,evaluations=new Map())=>{
    let projected
    const result=await autoEnrich({session,groups:[rows],config,allowed:()=>true,taskId:crypto.randomUUID(),
      evaluations,accept:(list,update)=>{projected=projectEditorial(list,update)}})
    return {projected,result}
  }
  return {run,urls}
}

test('Rescan · les verrous restent individuels et la relecture du cache ne prolonge pas son délai',async t=>{
  const {run,urls}=await setup(t,()=>({id:44,name:'Orbite',premiered:'2011-02-01',
    _embedded:{episodes:[{...ep,name:'Départ'},{...ep,id:74,number:2,name:'Retour'}]}}))
  const [first]=projectEditorial([row],item)
  first.editorial.fields.summary.locked=true
  const rows=[first,{...row,id:'b',episodes:[2]}]
  const {projected}=await run(rows)
  assert.equal(projected[0].editorial.summary,'Personnel')
  assert.equal(projected[0].editorial.dates,item.dates)
  assert.equal(projected[1].editorial.summary,undefined)
  const deadline=projected[0].editorial.recheckAt
  assert.ok(deadline<=Date.now()+100000)
  const again=await run(rows)
  assert.equal(again.projected[0].editorial.recheckAt,deadline)
  assert.deepEqual(urls,['/shows/44'])
})

test('ID confirmé · une réponse sans année complète un épisode sans retirer la date validée',async t=>{
  const {run,urls}=await setup(t,()=>({id:44,name:'Orbite',_embedded:{episodes:[{...ep,name:'Départ'}]}}))
  const [first]=projectEditorial([row],{...item,episodes:[]})
  const {projected}=await run([first])
  assert.equal(projected[0].editorial.year,'2011')
  assert.equal(projected[0].editorial.episodes[0].title,'Départ')
  assert.deepEqual(urls,['/shows/44'])
})

test('Album confirmé · une piste restante reçoit le genre sans envoyer ses tags ni perdre les crédits',async t=>{
  const entity=(id,value)=>({id,labels:{fr:{value}}})
  const {run,urls}=await setup(t,url=>{
    assert.equal(url.searchParams.get('action'),'wbgetentities')
    assert.ok(!url.href.includes('Nord'))
    if(url.searchParams.get('ids')==='Q1') return {entities:{Q1:{...entity('Q1','Orbite'),claims:{
      P136:[{mainsnak:{datavalue:{value:{id:'Q2'}}}}]}}}}
    return {entities:{Q2:entity('Q2','Jazz')}}
  })
  const source={id:'a',group:'work',type:'music',album:'Orbite',albumArtist:'Astre',
    knownTags:{album:'Orbite',albumArtist:'Astre',title:'Nord'},
    editorial:{provider:'Wikidata',automatic:true,id:'Q1',name:'Orbite',year:'2011',artists:['Astre']}}
  const {projected}=await run([source])
  assert.equal(urls.length,2)
  assert.deepEqual(projected[0].editorial.artists,['Astre'])
  assert.deepEqual(projected[0].editorial.genres,['Jazz'])
})

test('Le profil distingue une lacune actualisable d’un champ non fourni ou sans correspondance',async()=>{
  const {coverageProfile}=await import('../catalog-batch.js')
  const complete={...item,genres:['Drame'],cast:[{name:'Orion'}]}
  const missing={...row,editorial:complete}
  assert.equal(refreshPlan(missing).priority,2)
  assert.equal(coverageProfile(missing).illustration,'missing')
  const [checked]=projectEditorial([row],complete)
  assert.equal(coverageProfile(checked).illustration,'notProvided')
  assert.equal(refreshPlan(checked).priority,3)
  assert.equal(coverageProfile({...checked,absolute:10}).absolute,'unavailable')
  assert.equal(coverageProfile({...checked,type:'music',track:3,knownTags:{title:'Orbite'}}).track,'missing')
})

test('Un écart technique du fournisseur garde une échéance et ne devient pas un homonyme',async t=>{
  const {run}=await setup(t,()=>({id:44,name:'Autre',premiered:'2011-02-01'}))
  const evaluations=new Map()
  await run([{...row,editorial:item}],evaluations)
  const [entry]=evaluations.values()
  assert.equal(entry.reason,'incomplete')
  assert.ok(Number.isFinite(entry.until))
})

test('Trois analyses partielles de la même série cumulent les fiches sans perdre les épisodes',async()=>{
  const {refreshSource}=await import('../catalog-job.js')
  const source={...row,episodes:[1,2]}
  const second={...ep,id:74,number:2,title:'Retour'}
  const [first]=projectEditorial([source],{...item,genres:['Drame']})
  const [next]=projectEditorial([refreshSource(structuredClone(first),{...source})],
    {...item,checkedAt:2,summary:'',genres:['Action'],episodes:[second]})
  const [last]=projectEditorial([refreshSource(structuredClone(next),{...source})],
    {...item,checkedAt:3,summary:'',episodes:[],genres:[],language:'Français'})
  assert.deepEqual(last.editorial.episodes,[ep,second])
  assert.equal(last.editorial.summary,item.summary)
  assert.deepEqual(last.editorial.genres,['Drame','Action'])
  assert.equal(last.editorial.language,'Français')
  assert.equal(last.editorial.fieldCoverage.episodes,true)
})

test('Arrêter puis rouvrir conserve la fiche enregistrée et permet de la compléter',async()=>{
  const {createJob}=await import('../catalog-job.js')
  const {createCatalog}=await import('../catalog-store.js')
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const entries=[{id:'a',parent:'',name:'Orbite.2011.S01E01.mkv'}]
  let view
  function open(){
    const controller=new AbortController()
    const session={entries,signal:controller.signal,access:'owner',hasEntry:id=>id==='a',
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},null,db)}
    return createJob(session,{onError:e=>{throw e},onChange:data=>{view=data}})
  }
  const first=open()
  await first.start()
  assert.equal(await first.saveAutomatic(projectEditorial(view.rows,item),()=>true),true)
  await first.cancel()
  first.close()
  const next=open()
  await next.load()
  assert.equal(view.rows[0].editorial.summary,item.summary)
  await next.start()
  const update={...item,summary:'',checkedAt:2,genres:['Drame']}
  assert.equal(await next.saveAutomatic(projectEditorial(view.rows,update),()=>true),true)
  assert.equal(view.rows[0].editorial.summary,item.summary)
  assert.deepEqual(view.rows[0].editorial.genres,['Drame'])
  next.close()
})
