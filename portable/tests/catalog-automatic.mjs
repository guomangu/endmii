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
test('Série sans année · une position manquante conserve la série avec couverture partielle',async t=>{
  const episodes=[1,2].map(number=>({season:1,number}))
  const {run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:{...show,_embedded:{episodes}})
  const result=await run([[undated(1),undated(2),undated(3)]])
  assert.equal(result.matched,1)
  assert.equal(saved[0].item.coverage,'partial')
})
test('Série sans année · insuffisance de preuves, noms privés et années locales concurrentes',async t=>{
  const {run,urls}=await fixture(t,()=>[])
  await run([[undated(1),{...undated(1),id:'copy'}]])
  await run([[undated(1),{...undated(2),name:'S01E02.mkv'}]])
  assert.ok(urls.length>0&&urls.every(url=>url.includes('Horizon')))
  urls.length=0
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

import {analyze} from '../catalog-engine.js'
const tree=[{id:'a',folder:true,name:'Animes'},{id:'s',parent:'a',folder:true,name:'Bleach'},
  {id:'b',parent:'s',folder:true,name:"04- Karakura's Battle"}]
const source={id:'v',parent:'b',name:'Bleach - 168 - Le nouveau capitaine apparait ! Son nom est Shûsuke Amagai'}
test('V3 · arc numérique et titre français, sans saison implicite',()=>{
  for(const ext of ['.mkv','.mp4','']){
    const [r]=analyze([...tree,{...source,name:source.name+ext,mime:'video/mp4'}]).rows
    assert.deepEqual([r.title,r.absolute,r.arcIndex,r.arc,r.anime,r.season,r.episodeTitle],
      ['Bleach',168,4,"Karakura's Battle",true,undefined,source.name.split(' - ')[2]])
  }
  assert.equal(analyze([...tree,source]).rows[0].review,true)
})
test('V3 · intention absolue unique, identifiant annuel et affiche sans attribution arbitraire',async t=>{
  const poster='https://static.tvmaze.com/uploads/images/medium_portrait/1/2.jpg'
  const entry={...show,name:'Bleach',image:{medium:poster},_embedded:{episodes:[{id:158524,season:2008,number:14}]}}
  const {urls,run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show:entry}]:entry)
  const rows=analyze([...tree,{...source,name:source.name+'.mkv'}]).rows
  assert.equal((await run([rows])).matched,1)
  assert.equal(urls.length,2)
  assert.equal(saved[0].item.episodes[0].id,158524)
  assert.equal(saved[0].item.poster,poster)
  assert.equal(rows[0].season,undefined)
})

test('RC31 · une identité TVmaze confirmée réutilise directement sa fiche sans recherche',async t=>{
  const {urls,run,saved}=await fixture(t,()=>show)
  const row={...series,editorial:{id:123,name:show.name,year:'2011',provider:'TVmaze',automatic:true}}
  assert.equal((await run([[row]])).matched,1)
  assert.equal(urls.length,1)
  assert.equal(new URL(urls[0]).pathname,'/shows/123')
  assert.equal((await run([[{...row,editorial:saved[0].item}]])).requested,0)
})

test('V3 · permutations, variantes, arcs et voisin contradictoire',()=>{
  const files=['167','[168]','0169v2'].map(id=>({id,parent:'b',name:'Bleach – '+id+' – Épisode - 2.mp4'}))
  for(const name of ['04_冬','04 - 冬','Arc 04 - 冬']){
    const folders=[...tree.slice(0,2),{...tree[2],name}]
    for(const input of [files,files.slice().reverse()]){
      const {rows}=analyze([...folders,...input])
      assert.deepEqual(rows.map(r=>r.absolute),[167,168,169])
      assert.equal(new Set(rows.map(r=>r.group)).size,1)
      assert.ok(rows.every(r=>r.arcIndex===4&&r.episodeTitle==='Épisode - 2'))
    }
  }
  const {rows}=analyze([...tree,...files,{id:'x',parent:'b',name:'Autre - 123 - Début.mkv'},
    {id:'y',parent:'b',name:'170.mkv'}])
  assert.equal(rows.find(r=>r.id==='y').review,true)
})

import {projectEditorial} from '../catalog-editorial.js'
import {relatedSources} from '../catalog-relations.js'
test('R04 · une racine pour deux arcs et une saison, OVA associé sans fusion',()=>{
  const {rows}=analyze([...tree,{...source,name:source.name+'.mkv'},
    {id:'c',folder:true,name:'05 - Suite',parent:'s'},
    {id:'2',parent:'c',name:'Bleach - 169 - Retour.mkv'},
    {id:'3',parent:'s',name:'Bleach S01E01.mkv'},
    {id:'4',parent:'s',name:'Bleach - OVA.mkv'}])
  const series=rows.filter(r=>r.type==='series')
  assert.equal(series.length,3)
  assert.equal(new Set(series.map(r=>r.group)).size,1)
  assert.equal(relatedSources(rows).bonuses.get(series[0].group)[0].id,'4')
})
test('R06 · la correspondance vérifiée est liée à une adaptation et une position',()=>{
  const ep={id:158524,season:2008,number:14}
  const item={provider:'TVmaze',id:12,episodes:[ep]}
  const proof={provider:item.provider,showId:12,absolute:168,mapping:'verified',episodeId:ep.id}
  const rows=[proof,undefined,{...proof,showId:9},{...proof,absolute:169}].map(providerPosition=>({absolute:168,providerPosition}))
  assert.deepEqual(projectEditorial(rows,item).map(r=>r.editorial.episodes),[[ep],[],[],[]])
  assert.deepEqual(projectEditorial(rows,{...item,episodes:[ep,ep]})[0].editorial.episodes,[])
})

test('V3 · diagnostics anonymes et arbitrage unique entre adaptations',async t=>{
  const remake={...show,id:145,premiered:'1999-02-01'}
  const {run,saved,urls}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show},{show:remake}]:
    {...remake,_embedded:{episodes:[{season:1,number:1}]}})
  let choices=0
  const result=await run([[undated(1),undated(2),{...undated(3),manual:true},{...undated(4),personal:true}]],{
    choose:(list,items)=>{
      assert.equal(list.length,2)
      assert.deepEqual(items.map(i=>i.id),[123,145])
      choices++
      return items[1].id
    }
  })
  assert.equal(choices,1)
  assert.equal(urls.length,2)
  assert.equal(saved[0].item.id,145)
  assert.equal(saved[0].item.fieldCoverage.identity,true)
  assert.equal(saved[0].item.fieldCoverage.illustration,false)
  assert.deepEqual(result.reasons,{protected:1,private:1,partial:1})
  assert.ok(!JSON.stringify(result).includes('Horizon'))
})

test('V3 · album sans année, artiste et deux pistes concordantes, aucun titre de piste envoyé',async t=>{
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const entity=(id,value)=>({id,labels:{fr:{value}}})
  const {urls,run,saved}=await fixture(t,url=>{
    const params=url.searchParams
    if(params.get('action')==='wbsearchentities') return {search:[{id:'Q1',label:'Orbite',description:'album musical'}]}
    if(params.get('ids')==='Q1') return {entities:{Q1:{...entity('Q1','Orbite'),claims:{
      P31:[claim({id:'Q482994'})],P577:[claim({precision:11,time:'+2022-01-01T00:00:00Z'})],
      P175:[claim({id:'Q2'})],P658:[claim({id:'Q3'}),claim({id:'Q4'})]}}}}
    return {entities:{Q2:entity('Q2','Astre'),Q3:entity('Q3','Nord'),Q4:entity('Q4','Sud')}}
  })
  const rows=['Nord','Sud'].map(title=>({id:title,type:'music',album:'Orbite',albumArtist:'Astre',
    knownTags:{album:'Orbite',albumArtist:'Astre',title}}))
  assert.equal((await run([[rows[0]]])).requested,0)
  const result=await run([rows]); assert.equal(result.matched,1,JSON.stringify({result,urls}))
  assert.equal(saved[0].item.year,'2022')
  assert.ok(urls.every(url=>!url.includes('Nord')&&!url.includes('Sud')))
})

import {displayKey,resolveWorks} from '../catalog-relations.js'
import {createCatalog,openCatalog} from '../catalog-store.js'
test('V5 MIX · une série stable au rechargement chiffré, sans position inventée',async t=>{
  const entry={...show,name:'Bleach',_embedded:{episodes:[{id:158524,season:2008,number:14}]}}
  const {urls,saved,run,session}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show:entry}]:entry)
  const {rows}=analyze([...tree,...['Bleach - 167 - Titre','Bleach - 168 - Titre','169']
    .map((name,i)=>({name:name+'.mkv',id:'mix'+i,parent:'b'}))])
  const local=rows[0].group
  assert.deepEqual(rows.map(r=>r.absolute),[167,168,169])
  assert.equal((await run([rows])).matched,1)
  assert.equal(urls.length,2)
  assert.ok(urls.every(url=>!url.includes('169')&&!url.includes('Titre')))
  const {list,item}=saved[0]
  const enriched=new Map(projectEditorial(list,item).map(r=>[r.id,r]))
  const mixed=rows.map(row=>enriched.get(row.id)||row)
  const db=createMemoryIndexBackend(),profile={profileId:'mix',origin:'localhost',prefix:'test'}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  session.hasEntry=id=>rows.some(r=>r.id===id)
  session.openMediaCatalog=()=>createCatalog(session,key,profile,null,db)
  const store=await openCatalog(session)
  await store.save(rows)
  await store.save([...enriched.values()],{}, {automatic:true})
  store.close()
  const restored=await openCatalog(session)
  const after=(await restored.load()).rows
  restored.close()
  for(const scope of [rows,mixed,after]){
    assert.equal(scope.length,3)
    assert.deepEqual(new Set(scope.map(displayKey)),new Set([local]))
    assert.ok(scope.every(row=>!row.providerPosition&&!row.editorial?.episodes?.length))
  }
  assert.equal(after.filter(row=>row.editorial?.id===show.id).length,2)
  assert.equal((await run([after])).requested,0)
  assert.equal(urls.length,2)
})
test('V5 · des adaptations incompatibles ne fusionnent pas par un voisin local',()=>{
  const base={...series,seriesRoot:'root',absolute:168}
  const named={...base,editorial:{automatic:true,provider:'TVmaze',id:123}}
  const bare={...base,id:'c'}
  for(const patch of [{editorial:{...named.editorial,id:456}},{edition:'live'},{year:2009}]){
    const other={...named,id:'b',...patch}
    const resolved=[...resolveWorks([named,bare,other]).values()]
    assert.equal(new Set(resolved.map(displayKey)).size,3)
    assert.ok(resolved.every(row=>row.workConflict&&row.group===base.group))
    assert.equal(new Set([...resolveWorks([bare,named]).values()].map(displayKey)).size,1)
  }
  assert.equal(named.workConflict,undefined)
  const stale={...base,season:1,episodes:[2]}
  assert.deepEqual(projectEditorial([stale],{...named.editorial,episodes:[{season:1,number:2}]})[0].editorial.episodes,[])
})

test('V5 · seules les racines autorisées et directement corroborées partagent leur carte',()=>{
  const first={...series,seriesRoot:'one',editorial:{automatic:true,provider:'TVmaze',id:123}}
  const second={...first,id:'b',group:'g2',seriesRoot:'two'}
  const bare={...second,id:'c',editorial:undefined}
  const keys=rows=>new Set([...resolveWorks(rows).values()].map(displayKey))
  assert.equal(keys([first,second,bare]).size,1)
  assert.equal(keys([first,bare]).size,2)
  assert.equal(keys([first,{...second,veto:true},bare]).size,3)
  assert.equal(keys([first,{...second,edition:'Longue'},bare]).size,3)
})

test('36 œuvres locales restent comptées quand seules sept recherches sont autorisées',async t=>{
  const {run,urls}=await fixture(t,()=>[])
  const groups=Array.from({length:36},(_,i)=>[1,2,3].map(n=>({
    ...series,id:i+'-'+n,group:'local-'+i,title:'Aube '+i,absolute:n,
    name:(i<7?'Aube '+i+' - ':'')+n+'.mkv',folderOnly:i>=7
  })))
  const stats=await run(groups)
  assert.deepEqual([stats.examined,stats.works,stats.total,stats.processed],[108,36,7,7])
  assert.equal(urls.length,7)
})

test('Préfixe de diffusion · une seule recherche publique pour six MP4, aucune adresse transmise',async t=>{
  const {urls,run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:show)
  const files=[{id:'p',folder:true,name:'Animes'},{id:'s',folder:true,name:'Horizon',parent:'p'}]
  for(let n=1;n<=6;n++){
    const name='[Studio-Exemple] Horizon '+(n===5?'- ':'')+'0'+n+(n===2?'v2':'')+' vostfr HD.Test@example.invalid'
    for(const suffix of ['.mp4','.nfo','-thumb.jpg','-poster.jpg']) files.push({id:n+suffix,parent:'s',name:name+suffix})
  }
  const {rows}=analyze(files,['s'])
  assert.deepEqual(rows.map(row=>row.absolute),[1,2,3,4,5,6])
  const result=await run([rows])
  assert.deepEqual([result.works,result.total,result.matched,saved[0]?.list.length],[1,1,1,6])
  assert.equal(urls.length,2)
  assert.equal(new URL(urls[0]).searchParams.get('q'),'Horizon')
  assert.ok(urls.every(url=>!/studio|example|vostfr|mp4|%40/i.test(url)))
})

test('RC37 · dossiers de diffusion distincts, une seule recherche pour la série réconciliée',async t=>{
  const episodes=[1,2,3].map(number=>({season:1,number}))
  const {urls,run,saved}=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:{...show,_embedded:{episodes}})
  const folders=new Map([['root',{id:'root',folder:true,name:'Horizon',parent:''}]])
  const rows=episodes.map(({number})=>{
    const folder='release'+number
    const name='Horizon.S01E0'+number+'.1080p'
    folders.set(folder,{id:folder,folder:true,name,parent:'root'})
    return {...undated(number),name:name+'.mkv',seriesRoot:folder,parent:folder,group:JSON.stringify(['series','horizon',folder])}
  })
  const resolved=[...resolveWorks(rows,id=>folders.get(id)).values()]
  const result=await run([resolved])
  assert.deepEqual([result.works,result.total,result.matched,urls.length,saved[0]?.list.length],[1,1,1,2,3])
})

import {refreshPlan} from '../catalog-batch.js'
test('Rescan · deux réponses partielles puis projection identique, sans recherche de titre',async t=>{
  const first={...show,summary:'Résumé',_embedded:{episodes:[{id:21,season:1,number:1,name:'Début'}]}}
  const second={...show,_embedded:{episodes:[{id:22,season:1,number:2,name:'Suite'}]},genres:['Mystère']}
  const initial=await fixture(t,url=>url.pathname.startsWith('/search')?[{show}]:first)
  const rows=[1,2].map(n=>({...series,id:String(n),season:1,episodes:[n]}))
  await initial.run([rows])
  const prior=projectEditorial(rows,initial.saved[0].item)
  assert.equal(prior[1].editorial.coverage,'partial')
  assert.equal(refreshPlan({...prior[1],searchRefused:true}).allowed,false)
  const stale=prior.map(row=>({...row,editorial:{...row.editorial,checkedAt:1}}))
  assert.equal(refreshPlan(stale[1]).priority,1)
  const next=await fixture(t,()=>second)
  await next.run([stale])
  assert.deepEqual(next.urls.map(url=>new URL(url).pathname),['/shows/123'])
  const enriched=projectEditorial(stale,next.saved[0].item)
  assert.deepEqual(enriched.map(row=>row.editorial.episodes[0].title),['Début','Suite'])
  assert.ok(enriched.every(row=>row.editorial.summary==='Résumé'&&row.editorial.genres.includes('Mystère')))
  assert.equal((await next.run([enriched])).requested,0)
  const repeated=projectEditorial(enriched,{...next.saved[0].item,checkedAt:Date.now()+1000})
  assert.ok(repeated.every((row,i)=>row===enriched[i]))
})

test('Une ambiguïté attend le choix sans renvoyer le titre à chaque analyse',async t=>{
  const {run,urls}=await fixture(t,()=>[{show},{show:{...show,id:145}}])
  const evaluations=new Map(), options=[]
  const choose=(_,items)=>{options.push(items.map(item=>item.id))}
  await run([[series]],{evaluations,choose})
  const again=await run([[series]],{evaluations:new Map(structuredClone([...evaluations])),choose})
  assert.equal(again.requested,0)
  assert.equal(urls.length,1)
  assert.deepEqual(options,[[123,145],[123,145]])
})

test('Un verrou de champ protège la valeur et une collision de position suspend la mise à jour',()=>{
  const item={provider:'TVmaze',id:123,automatic:true,checkedAt:10,projectionVersion:5,
    fieldCoverage:{},summary:'Ancien',episodes:[{id:1,showId:123,season:1,number:1,title:'Début'}]}
  const [before]=projectEditorial([{...series,season:1,episodes:[1]}],item)
  before.editorial.fields.summary.locked=true
  const [after]=projectEditorial([before],{...item,checkedAt:20,summary:'Nouveau',genres:['Drame'],
    episodes:[{...item.episodes[0],id:2,title:'Autre'}]})
  assert.equal(after.editorial.summary,'Ancien')
  assert.equal(after.editorial.fields.summary.at,10)
  assert.equal(after.editorial.fields.genres.at,20)
  assert.equal(after.editorial.episodes[0].id,1)
  assert.equal(after.editorial.positionConflicts[0].id,2)
  assert.equal(refreshPlan(after).reason,'ambiguous')
})

for(const type of ['film','music']){
  test('Rescan Wikidata · '+(type==='film'?'film':'album')+' enrichi par identifiant, sans renvoyer le titre',async t=>{
    const row={id:'a',type,year:2022,...(type==='film'?{title:'Orbite'}:{album:'Orbite',albumArtist:'Astre'})}
    const claim=value=>({mainsnak:{datavalue:{value}}})
    const entity=(id,value)=>({id,labels:{fr:{value}}})
    const {urls,run,saved}=await fixture(t,url=>{
      const ids=url.searchParams.get('ids')
      if(ids==='Q1') return {entities:{Q1:{...entity('Q1','Orbite'),claims:{
        P31:[claim({id:type==='film'?'Q11424':'Q482994'})],
        P577:[claim({precision:11,time:'+2022-01-01T00:00:00Z'})],
        P136:[claim({id:'Q3'})],
        ...(type==='music'?{P175:[claim({id:'Q2'})]}:{})
      }}}}
      return {entities:{Q2:entity('Q2','Astre'),Q3:entity('Q3','Fiction')}}
    })
    const prior=projectEditorial([row],{provider:'Wikidata',id:'Q1',name:'Orbite',automatic:true,
      year:'2022',summary:'Présentation initiale',checkedAt:1,schema:3})
    assert.equal((await run([prior])).matched,1)
    assert.equal(urls.length,2)
    assert.ok(urls.every(url=>new URL(url).searchParams.get('action')==='wbgetentities'&&!url.includes('Orbite')))
    const result=projectEditorial(prior,saved[0].item)
    assert.deepEqual(result[0].editorial.genres,['Fiction'])
    assert.equal(result[0].editorial.summary,'Présentation initiale')
    assert.equal((await run([result])).requested,0)
    assert.equal(urls.length,2)
  })
}

test('RC40 · 51 décisions dont 45 budgets de groupe épuisés, sans minuteur de reprise',async t=>{
  const {urls,run,session}=await fixture(t,()=>[])
  configureOnline(session,settings({...config,limits:{group:0}}))
  const rows=Array.from({length:51},(_,i)=>({...series,id:String(i),group:'g'+i,title:'Horizon '+i}))
  let left=6
  const evaluations=new Map()
  evaluations.get=key=>left-->0?{reason:'missing',until:Date.now()+60000}:Map.prototype.get.call(evaluations,key)
  const stats=await run([rows],{evaluations})
  assert.equal(stats.total,51)
  assert.equal(stats.processed,51)
  assert.equal(stats.errors,45)
  assert.equal(stats.blocked,45)
  assert.equal(stats.deferred,0)
  assert.equal(stats.retryAt,undefined)
  assert.deepEqual(stats.failures,{tvmaze:{groupBudget:45}})
  assert.equal(urls.length,0)
})

test('Un échec réseau suspend le fournisseur sans inventer des erreurs supplémentaires',async t=>{
  const {urls,run}=await fixture(t,()=>{throw new TypeError('Horizon')})
  const rows=Array.from({length:5},(_,i)=>({...series,id:String(i),group:'g'+i,title:'Horizon '+i}))
  const result=await run([rows])
  assert.equal(result.errors,1)
  assert.equal(result.deferred,5)
  assert.deepEqual(result.failures,{tvmaze:{network:1}})
  assert.equal(urls.length,1)
  assert.ok(result.retryAt>Date.now())
})

test('RC41 · un quota de libellés conserve le film vérifié sans inventer ses crédits',async t=>{
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const {saved,run,urls,session}=await fixture(t,url=>url.searchParams.get('action')==='wbsearchentities'?
    {search:[{id:'Q1',label:'Orbite',description:'film français'}]}:
    {entities:{Q1:{id:'Q1',labels:{fr:{value:'Orbite'}},claims:{
      P31:[claim({id:'Q11424'})],P577:[claim({precision:11,time:'+2022-01-01T00:00:00Z'})],P57:[claim({id:'Q2'})]}}}})
  const limited=settings({...config,limits:{group:2}})
  configureOnline(session,limited)
  const result=await run([[{id:'a',type:'film',title:'Orbite',year:2022}]],{config:limited})
  assert.equal(urls.length,2)
  assert.equal(result.matched,1)
  assert.equal(saved[0].item.coverage,'partial')
  assert.equal(saved[0].item.directors?.length||0,0)
})

for(const limit of ['group','task']) test('RC41 · réemploi du plafond '+limit+' uniquement dans la même tâche',async t=>{
  const {urls,run,session}=await fixture(t,()=>[])
  configureOnline(session,settings({...config,limits:{[limit]:0}}))
  const evaluations=new Map()
  assert.equal((await run([[series]],{evaluations})).requested,1)
  const again=await run([[series]],{evaluations})
  assert.equal(again.requested,0)
  assert.equal(again.errors,0)
  assert.equal(again.blocked,1)
  assert.equal(again.failures.tvmaze[limit+'Budget'],1)
  assert.equal((await run([[series]],{evaluations,taskId:crypto.randomUUID()})).requested,1)
  assert.equal(urls.length,0)
})

test('Connexion · la vérification locale respecte les décisions et ne dépense aucun crédit',async t=>{
  const {urls,saved,run}=await fixture(t,()=>[])
  const options={probe:true,progress:()=>assert.fail('progression prématurée'),choose:()=>assert.fail('choix prématuré')}
  assert.equal((await run([[series]],options)).pending,true)
  assert.equal((await run([[series]],{...options,allowed:()=>false})).pending,undefined)
  const evaluations=new Map()
  evaluations.get=()=>({reason:'ambiguous',options:[show]})
  assert.equal((await run([[series]],{...options,evaluations})).pending,undefined)
  evaluations.get=()=>({reason:'missing',until:Date.now()-1})
  assert.equal((await run([[series]],{...options,evaluations})).pending,true)
  assert.deepEqual(urls,[])
  assert.deepEqual(saved,[])
})

test('Wikidata · une réponse rejetée est localisée sans exposer la recherche',async t=>{
  const {run}=await fixture(t,()=>({search:[{id:'invalid',label:'Nom confidentiel'}]}))
  const result=await run([[{id:'a',type:'film',title:'Orbite',year:2022}]])
  assert.deepEqual(result.failures,{wikidata:{invalidSearch:1}})
  assert.equal(result.errors,1)
  assert.equal(result.blocked,1)
  assert.equal(result.matched,0)
})

// The synthetic device ledger survives between fixtures in this process.
let clock=0
function advanceLedger(t){
  clock=Math.max(clock,Date.now())+120000
  t.mock.method(Date,'now',()=>clock)
}
test('46 films · une recherche Wikidata invalide laisse les quatre associations intactes',async t=>{
  advanceLedger(t)
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const {run,urls,saved}=await fixture(t,url=>{
    clock+=8000 // advance only the test clock between simulated responses
    const term=url.searchParams.get('search')
    if(term){
      const index=Number(term.split(' ')[1])
      if(index===3) return {search:[{id:'bad'}]}
      return {search:index<=5?[{id:'Q'+index,label:term,description:'film de 2022'}]:[]}
    }
    const id=url.searchParams.get('ids')
    return {entities:{[id]:{id,labels:{fr:{value:'Orbite '+id.slice(1)}},claims:{
      P31:[claim({id:'Q11424'})],P577:[claim({precision:11,time:'+2022-01-01T00:00:00Z'})]}}}}
  })
  const groups=Array.from({length:46},(_,i)=>[{id:'v'+i,group:'g'+i,type:'film',title:'Orbite '+(i+1),year:2022}])
  const stats=await run(groups)
  assert.equal(stats.processed,46)
  assert.equal(stats.sent,50)
  assert.equal(urls.length,50)
  assert.equal(stats.matched,4)
  assert.deepEqual(saved.map(x=>x.item.id),['Q1','Q2','Q4','Q5'])
  assert.deepEqual(stats.failures,{wikidata:{invalidSearch:1}})
  assert.equal(stats.blocked,1)
  assert.equal(stats.errors,1)
})

test('RC43 · accents du titre, type et année vérifiés avant association',async t=>{
  advanceLedger(t)
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const {saved,run}=await fixture(t,url=>{
    clock+=8000
    const params=url.searchParams
    const n=params.get('search')?.slice(-1)||params.get('ids').slice(1)
    const label='À l’école '+n,id='Q'+n
    const entry={id,label,description:'film de 2001'}
    if(params.get('search')) return {search:n==='4'?[entry,{...entry,id:'Q9'}]:[entry]}
    return {entities:{[id]:{id,labels:{fr:{value:label}},claims:{
      P31:n==='2'?[]:[claim({id:'Q11424'})],P577:[claim({precision:11,time:n==='3'?'+2002-01-01T00:00:00Z':'+2001-01-01T00:00:00Z'})]}}}}
  })
  const stats=await run([1,2,3,4].map(n=>[{id:'v'+n,group:'g'+n,type:'film',title:"A L'Ecole "+n,year:2001}]))
  assert.equal(stats.matched,1)
  assert.deepEqual(saved.map(x=>x.item.id),['Q1'])
})

test('Film traduit · confirmer le titre anglais dans la fiche et contrôler année et type',async t=>{
  advanceLedger(t)
  const claim=value=>({mainsnak:{datavalue:{value}}})
  const {saved,run}=await fixture(t,url=>{
    clock+=8000
    const params=url.searchParams
    const n=params.get('search')?.slice(-1)||params.get('ids').slice(1)
    const label='Titre français '+n,id='Q'+n,english='English title '+n
    if(params.get('search')) return {search:[{id,label,description:'film de 1985',match:{text:english}}]}
    return {entities:{[id]:{id,labels:{fr:{value:label},en:{value:n==='2'?'Other':english}},claims:{
      P31:n==='4'?[]:[claim({id:'Q11424'})],P577:[claim({precision:11,time:n==='3'?'+1986-01-01T00:00:00Z':'+1985-01-01T00:00:00Z'})]}}}}
  })
  const stats=await run([1,2,3,4].map(n=>[{id:'v'+n,group:'g'+n,type:'film',title:'English title '+n,year:1985}]))
  assert.equal(stats.matched,1)
  assert.deepEqual(saved.map(x=>x.item.id),['Q1'])
})

test('À échéance, les œuvres sans fiche puis les fiches les moins fournies passent en tête',async t=>{
  advanceLedger(t)
  const {urls,run}=await fixture(t,url=>{
    clock+=8000
    return url.pathname.startsWith('/search')?[]:{...show,id:Number(url.pathname.split('/').pop())}
  })
  const works=[1,2,3,4].map(n=>[{...series,id:'row'+n,group:'g'+n,...(n===4?{}:{
    editorial:{provider:'TVmaze',id:n,automatic:true,name:'Horizon',year:'2011',checkedAt:n===2?10:1,
      ...(n===1?{summary:'Résumé',genres:['Drame'],cast:[{name:'Actrice'}]}:{})}})}])
  await run(works)
  assert.deepEqual(urls.map(url=>new URL(url).pathname),['/search/shows','/shows/3','/shows/2','/shows/1'])
})

test('RC47 · cinq films reportés par le budget local, aucune erreur de fournisseur',async t=>{
  advanceLedger(t)
  clock+=24*60*60*1000
  const {urls,run,session}=await fixture(t,()=>({search:[]}))
  const groups=['Aube','Orbite','Mars','Lune','Midi'].map((title,i)=>[{id:'v'+i,group:'g'+i,type:'film',title,year:2020}])
  // Expire previous fixtures' rolling ledger before seeding one request.
  await run([groups[0]])
  clock+=8000
  const sent=urls.length
  assert.equal(sent,1)
  for(const daily of [1,0]){
    const limited=settings({...config,limits:{daily}})
    configureOnline(session,limited)
    const stats=await run(groups.slice(1).concat([groups[0]]),{config:limited})
    assert.equal(urls.length,sent)
    assert.equal(stats.sent,0)
    assert.equal(stats.errors,0)
    assert.equal(stats.stopped,false)
    assert.deepEqual(stats.failures,{local:{dailyBudget:5}})
    assert.equal(daily?stats.deferred:stats.blocked,5)
    assert.equal(!!(stats.retryAt>Date.now()),!!daily)
  }
})
