import test from 'node:test'
import assert from 'node:assert/strict'
import {createJob,previewRepair,previewProgressively} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {automaticIdentity,publicIdentity} from '../catalog-batch.js'
import {diagnosis,settings} from '../catalog-plan.js'

const entries=['Orbite.S01E01','Orbite.S01E02','Aube.S02E01','Aube.S02E02','Aube.S02E03','Aube.S02E04'].map((name,i)=>({name:name+'.mkv',id:String(i),parent:''}))
const old=entries.map((row,i)=>({...row,group:i===1?'second':'first',signature:'classified:[11,0]',type:'film',title:'Avant'}))
test('Aperçu de réparation, partitions, ajouts sans historique, décisions et annulation',async()=>{
  const before=new Map(old.slice(0,4).map(row=>[row.id,row]))
  before.set('gone',{id:'gone'})
  before.set('3',{...old[3],manual:true})
  const result=previewRepair(entries,null,before,new Set(['5']))
  assert.deepEqual(['split','merged','added','recovered','preserved','missing'].map(k=>result[k]),[1,1,1,1,1,1])
  assert.equal(result.changes.find(r=>r.id==='3').after.title,'Avant')
  assert.equal(await previewProgressively(entries,null,before,()=>false),undefined)
})

test('Migration cumulative, conservation des nouvelles sources et du titre choisi',async()=>{
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const session={signal:new AbortController().signal,revision:1,access:'owner',entries,
    hasEntry:id=>entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},null,db)}
  const first=await session.openMediaCatalog()
  await first.save([{...old[0],favorite:true,watched:true,tags:{genre:['Noir']},resume:70}],{})
  first.close()
  let view
  const job=createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
  await job.start()
  assert.equal(view.rows.length,entries.length)
  const keep=view.rows.find(r=>r.id==='1')
  await job.save([{...keep,manual:true,title:'Titre choisi'}])
  assert.equal(view.state.previousCatalog,undefined)
  await job.start()
  assert.equal(view.rows.length,entries.length)
  assert.equal(view.rows.find(r=>r.id==='1').title,'Titre choisi')
  const restored=view.rows.find(r=>r.id==='0')
  assert.deepEqual([restored.resume,restored.favorite,restored.watched,restored.tags.genre],[70,true,true,['Noir']])
  await job.start()
  assert.equal(view.progress.counts.reused,entries.length)
  job.close()
})

test('Le consentement à un titre de dossier ne suit ni renommage ni déplacement',()=>{
  const row={type:'series',id:'a',group:'g',title:'Orbite',year:2013,name:'02.mkv',folderOnly:true,seriesRoot:'p'}
  const config=settings({enabled:true,automatic:true,providers:['tvmaze']})
  const check=r=>diagnosis([r],config,()=>true,automaticIdentity)
  assert.equal(check(row).automatic,false)
  const confirmed={...row,confirmedTitle:publicIdentity(row)}
  assert.equal(check(confirmed).automatic,true)
  assert.equal(check({...confirmed,seriesRoot:'q'}).automatic,false)
  assert.equal(check({...confirmed,title:'Aube'}).automatic,false)
  assert.equal(check({...confirmed,personal:true}).manual,false)
  assert.equal(check({...confirmed,editorial:{id:5,episodes:[{id:2,season:1,number:2}]}}).linked,0)
})
