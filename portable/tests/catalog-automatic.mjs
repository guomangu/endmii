import test from 'node:test'
import assert from 'node:assert/strict'
import {autoEnrich} from '../catalog-batch.js'
import {settings} from '../catalog-plan.js'
import {configureOnline} from '../catalog-transport.js'
import {createKnowledge} from '../catalog-knowledge.js'
import {createMemoryIndexBackend} from '../local-index.js'

const series={id:'a',type:'series',title:'Horizon',group:'g',year:2011}
const config=settings({profile:'standard',enabled:true,automatic:true,providers:['tvmaze','wikidata']})
const show={id:123,name:'Horizon',premiered:'2011-02-01',genres:['Science','Drama']}
async function fixture(t,respond){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend(), identity={profileId:'synthetic',origin:'localhost',prefix:'test'}
  const urls=[],saved=[],controller=new AbortController()
  t.after(()=>controller.abort())
  const session={id:'synthetic',signal:controller.signal,access:'owner',
    openCatalogKnowledge:()=>createKnowledge(session,key,identity,db)}
  configureOnline(session,config)
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(init.credentials,'omit')
    urls.push(url)
    return Response.json(respond(new URL(url),session))
  })
  const taskId=crypto.randomUUID()
  const run=(groups,options)=>autoEnrich({session,groups,config,allowed:()=>true,taskId,
    signal:controller.signal,accept:(list,item)=>saved.push({list,item}),...options})
  return {urls,saved,run,session}
}
test('Consentement distinct, refus et données privées ne déclenchent aucun envoi',async t=>{
  const {urls,run,session}=await fixture(t,()=>[])
  await run([[series]],{config:settings({...config,automatic:false})})
  const excluded=[{review:true},{manual:true},{rejectedGroups:['g']},{personal:true},{pinned:true},
    {title:'Mariage de Léa'},{title:'dossier/Horizon'},{year:null},{editorial:{id:5}},{conflicts:['f']}]
  await run([excluded.map((props,i)=>({...series,id:String(i),...props}))])
  configureOnline(session,{...config,automatic:false})
  await run([[series]])
  assert.deepEqual(urls,[])
})
test('148 épisodes, doublons et rejeu depuis le cache chiffré',async t=>{
  const {urls,saved,run}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:show)
  const rows=Array.from({length:148},(_,i)=>({...series,id:String(i),absolute:i+1}))
  for(let i=0;i<2;i++){
    const events=[]
    const result=await run([rows.slice(0,40),rows,rows],{progress:event=>events.push(event)})
    assert.equal(result.total,1)
    assert.equal(result.processed,1)
    assert.equal(result.sent,i===0?2:0)
    assert.equal(result.hits,i===0?0:2)
    assert.equal(result.active+result.queued,0)
    if(i===0){
      assert.ok(events.some(e=>e.queued===1))
      assert.deepEqual(events.filter(e=>e.active).map(e=>e.sent),[1,2])
    }
    assert.ok(events.every(e=>!JSON.stringify(e).includes(series.title)))
    assert.equal(result.files,148)
    assert.equal(result.matched,1)
  }
  assert.equal(urls.length,2)
  assert.equal(saved[0].item.automatic,true)
  assert.deepEqual(saved[0].item.genres,show.genres)
  assert.equal(saved[0].item.selectedAt,undefined)
})
test('Homonymes et incompatibilités calendaires restent sans association',async t=>{
  const {saved,run}=await fixture(t,url=>url.searchParams.get('q')==='Horizon'?
    [{show},{show:{...show,id:99}}]:[{show:{...show,name:'Nord'}}])
  const result=await run([[series],[{...series,title:'Nord',group:'g2',id:'b',year:2012}]])
  assert.equal(result.ambiguous,2,JSON.stringify(result))
  assert.equal(saved.length,0)
})
test('Wikidata · année manquante sur le candidat, confirmation par les faits et deux réalisateurs',async t=>{
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const entity=(id,value)=>({id,labels:{fr:{value}}})
  const {saved,run,urls}=await fixture(t,url=>{
    const params=url.searchParams
    if(params.get('action')==='wbsearchentities') return {search:[{id:'Q1',label:'Orbite',description:'film français'}]}
    if(params.get('ids')==='Q1') return {entities:{Q1:{...entity('Q1','Orbite'),claims:{
      P577:[claim({precision:11,time:'+2022-01-01T00:00:00Z'})],P57:[claim({id:'Q2'}),claim({id:'Q3'})]}}}}
    return {entities:{Q2:entity('Q2','Alice'),Q3:entity('Q3','Bob')}}
  })
  const result=await run([[{id:'a',type:'film',title:'Orbite',year:2022}]])
  assert.equal(urls.length,3)
  assert.equal(result.matched,1)
  assert.deepEqual(saved[0].item.directors,['Alice','Bob'])
})

test('Sauvegarde automatique sérialisée, contrôle tardif et changement d’identité locale',async()=>{
  const {createJob}=await import('../catalog-job.js')
  const entries=[{id:'a',name:'Orbite (2022).mkv'}]
  let view
  const writes=[]
  const session={entries,signal:new AbortController().signal,revision:1,openMediaCatalog:()=>({
    load:()=>({rows:[]}),close(){},save(delta,state,options){writes.push(options)}
  })}
  const job=createJob(session,{onError:assert.fail,onChange:value=>{view=value}})
  await job.start()
  const delta=[{...view.rows[0],editorial:{id:'Q1',provider:'Wikidata',automatic:true}}]
  assert.equal(await job.saveAutomatic(delta,()=>false),false)
  assert.equal(view.rows[0].editorial,undefined)
  assert.equal(await job.saveAutomatic(delta,()=>true),true)
  assert.equal(writes.at(-1).automatic,true)
  assert.equal(view.rows[0].editorial.id,'Q1')
  entries[0].name='Autre (2024).mkv'
  session.revision++
  await job.start()
  assert.equal(view.rows[0].editorial,undefined)
  assert.equal(view.rows[0].title,'Autre')
  job.close()
})

test('Homonyme non daté · la date et la classe de la fiche doivent corroborer le seul candidat daté',async t=>{
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const {saved,run}=await fixture(t,url=>{
    if(url.searchParams.get('action')==='wbsearchentities') return {search:[
      {id:'Q2',label:'Voyage',description:'court métrage'},
      {id:'Q1',label:'Voyage',description:'film de 2020'}]}
    return {entities:{Q1:{id:'Q1',labels:{fr:{value:'Voyage'}},claims:{
      P31:[claim({id:'Q11424'})],P577:[claim({precision:11,time:'+2020-04-04T00:00:00Z'})]}}}}
  })
  await run([[{id:'voyage',type:'film',title:'Voyage',year:2020}]])
  assert.equal(saved[0]?.item.id,'Q1')
})

const undated=(n,title='Horizon')=>({...series,id:String(n),year:undefined,title,
  name:title+'.S01E0'+n+'.mkv',season:1,episodes:[n]})
test('Série sans année · deux positions distinctes et catalogue concordant',async t=>{
  const episodes=[1,2].map(number=>({season:1,number}))
  const {urls,run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:{...show,_embedded:{episodes}})
  const result=await run([[undated(1),undated(2)]])
  assert.equal(result.files,2)
  assert.equal(urls.length,2)
  assert.equal(saved[0].item.year,'2011')
  assert.ok(urls.every(url=>!url.includes('S01')))
})
test('Série sans année · refus des homonymes, même si une seule adaptation possède les épisodes',async t=>{
  const {run,urls}=await fixture(t,()=>[{show},{show:{...show,id:145,premiered:'1999-02-01'}}])
  assert.equal((await run([[undated(1),undated(2)]])).ambiguous,1)
  assert.equal(urls.length,1)
})
test('Série sans année · une seule position incompatible bloque le lot entier',async t=>{
  const episodes=[1,2].map(number=>({season:1,number}))
  const {run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:{...show,_embedded:{episodes}})
  const result=await run([[undated(1),undated(2),undated(3)]])
  assert.equal(result.ambiguous,1)
  assert.equal(saved.length,0)
})
test('Série sans année · insuffisance de preuves, noms privés et années locales concurrentes',async t=>{
  const {run,urls}=await fixture(t,()=>[])
  await run([[undated(1),{...undated(1),id:'copy'}]])
  await run([[undated(1),{...undated(2),name:'S01E02.mkv'}]])
  await run([[undated(1,'Vacances'),undated(2,'Vacances')]])
  await run([[undated(1),undated(2)],[{...series,manual:true}]])
  assert.deepEqual(urls,[])
})

test('Révocation pendant la recherche · aucun détail, aucune écriture',async t=>{
  const {urls,saved,run}=await fixture(t,(_url,session)=>{
    configureOnline(session,{...config,automatic:false})
    return [{show}]
  })
  const result=await run([[series]])
  assert.equal(urls.length,1)
  assert.equal(result.sent,1)
  assert.equal(result.files,0)
  assert.equal(saved.length,0)
})

test('Une fiche vérifiée complète aussi les épisodes nus du même groupe sans envoyer de nom de dossier',async t=>{
  const episodes=[1,2,3].map(number=>({season:1,number}))
  const {urls,run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:{...show,_embedded:{episodes}})
  const bare={...undated(3),name:'03 - Retour.mkv'}
  const result=await run([[bare,undated(1),undated(2),{...bare,id:'other',group:'g2'},
    {...bare,id:'manual',manual:true},{...bare,id:'missing',episodes:[4]}]])
  assert.equal(result.files,3)
  assert.deepEqual(saved[0].list.map(r=>r.id).sort(),['1','2','3'])
  assert.equal(urls.length,2)
  assert.ok(urls.every(url=>!url.includes('Retour')))
})
