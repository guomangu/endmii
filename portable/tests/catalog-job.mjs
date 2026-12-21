import test from 'node:test'
import assert from 'node:assert/strict'
import {grammarVersion} from '../catalog-engine.js'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

test('Pause, fermeture, reprise, correction, actualisation et retrait virtuel',async()=>{
  const db=createMemoryIndexBackend(), errors=[]
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const entries=Array.from({length:601},(_,i)=>({id:String(i),parent:'',name:'Orbite.2020.720p.mkv'}))
  let view, job, pause=true, attempts=0
  function open(){
    const controller=new AbortController()
    const session={entries,signal:controller.signal,access:'owner',hasEntry:id=>!!entries[id],
      openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},null,db)}
    for(const field of ['read','get','head','decrypt','stream','preview','fetch','url','probe'])
      Object.defineProperty(session,field,{get(){attempts++;throw new Error(field)}})
    job=createJob(session,{onError:error=>errors.push(error),onChange:data=>{
      view=data
      if(pause && data.rows.length && data.progress.status==='running'){pause=false;job.pause()}
    }})
    return controller
  }
  const first=open()
  await job.start()
  assert.equal(view.progress.status,'paused')
  first.abort()
  open()
  await job.load()
  assert.equal(view.progress.status,'paused')
  await job.resume()
  assert.equal(view.rows.length,601)
  const [a,b]=view.rows
  await job.save([{...a,title:'Choix',manual:true},{...b,removed:true}])
  await job.start()
  assert.equal(view.rows.length,600)
  assert.equal(view.rows.find(r=>r.id===a.id).title,'Choix')
  assert.equal(entries.length,601)
  assert.equal(attempts,0)
  assert.deepEqual(errors,[])
  job.close()
})

test('Les refus de sauvegarde et de synchronisation sont transmis à la vue',async()=>{
  const session={signal:new AbortController().signal,hasEntry:id=>id==='a',openMediaCatalog:()=>({
    load:()=>({rows:[]}),close(){},save(){throw Error('quota')},sync(){throw Error('offline')}
  })}
  const job=createJob(session,{onError:assert.fail,onChange(){}})
  await job.load()
  await assert.rejects(job.save([{id:'b'}]),/Droit/)
  await assert.rejects(job.save([{id:'a',conflicts:[{}]}]),/conflit/)
  await assert.rejects(job.save([{id:'a'}]),/quota/)
  await assert.rejects(job.sync(),/offline/)
  job.close()
})

test('Quota pendant le lot, reprise réduite, renommage et remplacement signalé',async()=>{
  let view,quota=true
  const entries=Array.from({length:501},(_,i)=>({id:String(i),parent:'',name:'Orbite.2020.mkv',size:10}))
  const errors=[],sizes=[]
  const session={signal:new AbortController().signal,revision:1,entries,openMediaCatalog:()=>({
    load:()=>({rows:[]}),close(){},save(delta,state,options){
      if(!delta.length||!options?.automatic) return
      sizes.push(delta.length)
      if(quota) throw Object.assign(Error(),{code:'CATALOG_QUOTA'})
    }
  })}
  const job=createJob(session,{onError:e=>errors.push(e),onChange:data=>{view=data}})
  await job.start()
  assert.equal(view.progress.status,'paused')
  assert.match(view.progress.error,/Stockage plein/)
  assert.equal(view.rows.length,0)
  quota=false
  await job.resume()
  assert.ok(Math.max(...sizes.slice(1))<sizes[0])
  const [a,b]=view.rows
  await job.save([{...a,title:'Choisi',manual:true},{...b,watched:true}])
  entries[0].size=20
  entries[0].name='Autre.mkv'
  session.revision++
  await job.start()
  assert.equal(view.rows[0].name,'Autre.mkv')
  assert.equal(view.rows[0].size,20)
  assert.equal(view.rows[0].title,'Choisi')
  assert.ok(view.rows[0].review)
  assert.equal(view.rows[1].watched,true)
  assert.equal(errors.length,1)
  job.close()
})

test('Réidentifier propose sans publier, ferme la session et ignore les résultats tardifs', async()=>{
  const controller=new AbortController(), entries=[{id:'a',name:'Orbite.2020.mp4'}]
  let current,writes=0
  const session={entries,signal:controller.signal,openMediaCatalog:()=>({
    load:()=>({rows:[{id:'a',title:'Choix',manual:true,watched:true}]}),
    close(){},save(){writes++}
  })}
  const job=createJob(session,{onError:assert.fail,onChange:view=>{current=view}})
  const proposals=await job.start(['a'],{preview:true})
  assert.equal(proposals[0].title,'Orbite')
  assert.equal(proposals[0].watched,true)
  assert.equal(current.rows[0].title,'Choix')
  assert.equal(writes,0)
  await job.save(proposals)
  assert.equal(current.rows[0].title,'Orbite')
  controller.abort()
  await job.start()
  assert.equal(writes,1)
})

test('Un échec de démarrage du worker bascule sur le traitement fractionné',async()=>{
  const original=globalThis.Worker
  let view,closed=0
  globalThis.Worker=class{
    postMessage(){queueMicrotask(()=>this.onerror({preventDefault(){}}))}
    terminate(){closed++}
  }
  try{
    const session={entries:[{id:'a',name:'Nord.S01E01.mp4'}],signal:new AbortController().signal,
      openMediaCatalog:()=>({load:()=>({rows:[]}),close(){},save(){}})}
    const job=createJob(session,{onError:assert.fail,onChange:v=>{view=v}})
    await job.start()
    assert.equal(view.progress.status,'done')
    assert.equal(view.rows.length,1)
    assert.ok(closed>0)
    job.close()
  }finally{
    if(original===undefined) delete globalThis.Worker
    else globalThis.Worker=original
  }
})

test('Une source masquée puis autorisée retrouve son retrait et sa décision sans réapparition automatique',async()=>{
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  let view
  const files=[{id:'one',name:'Orbite.2020.mp4'},{id:'two',name:'Nord.S02E01.mkv'}]
  const session={signal:new AbortController().signal,access:'owner',entries:files,
    hasEntry:id=>session.entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'a',prefix:'test',origin:'local'},null,db)}
  const open=()=>createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
  let job=open()
  await job.start()
  const [movie,show]=view.rows
  await job.save([{...movie,removed:true},{...show,title:'Choisi',manual:true}])
  assert.equal(view.removed.length,1)
  job.close()
  session.entries=[]
  job=open()
  await job.load()
  assert.deepEqual(view.removed,[])
  assert.deepEqual(view.rows,[])
  session.entries=files
  await job.start()
  assert.equal(view.removed.length,1)
  assert.equal(view.rows.length,1)
  assert.equal(view.rows[0].title,'Choisi')
  await job.save([{...view.removed[0],removed:false}])
  assert.equal(view.rows.length,2)
  assert.deepEqual(view.removed,[])
  job.close()
})

test('Pages autorisées et notifications incrémentales sans recopie des vues',async()=>{
  const entries=Array.from({length:4501},(_,i)=>({id:String(i),name:'Soleil '+i+'.2024.mkv'}))
  let active=true,view,initial,checks=0,changes=0
  const session={entries,signal:new AbortController().signal,revision:1,hasEntry:id=>{
    checks++
    return active || id!=='0'
  },openMediaCatalog:()=>({
    async load({onPage}){
      await onPage([{...entries[0],title:'Décision',manual:true}])
      await onPage([{id:'removed',removed:true}])
      return {rows:[],state:{}}
    },
    close(){},save(){}
  })}
  const job=createJob(session,{onError:assert.fail,onChange:data=>{
    if(!view){assert.equal(data.delta,null);initial=data.rows}
    else if(data.delta){
      assert.equal(data.rows,initial)
      assert.ok(data.delta.length<=2000)
      changes+=data.delta.length
    }
    view=data
  }})
  await job.start()
  assert.equal(view.rows.length,entries.length)
  assert.equal(view.rows[0].title,'Décision')
  assert.equal(view.removed.length,1)
  assert.equal(changes,entries.length)
  assert.ok(checks<entries.length*3)
  await job.save([{...view.rows[1],removed:true}])
  assert.equal(view.removed.length,2)
  assert.equal(view.delta.length,1)
  active=false
  session.revision++
  await job.save([],{})
  assert.equal(view.delta,null)
  assert.ok(view.rows.every(row=>row.id!=='0'))
  job.close()
  assert.equal(initial.length,0)
})

test('Un chargement paginé interrompu ne publie aucune vue partielle',async()=>{
  const events=[],errors=[]
  const session={signal:new AbortController().signal,openMediaCatalog:()=>({
    async load({onPage}){
      await onPage([{id:'a',title:'Privé'}])
      throw Error('segment absent')
    },close(){}
  })}
  const job=createJob(session,{onError:e=>errors.push(e),onChange:e=>events.push(e)})
  await job.load()
  assert.equal(events.length,0)
  assert.equal(errors.length,1)
  job.close()
})

test('Une indisponibilité initiale du cache ne condamne pas les relances',async()=>{
  let count=0,current
  const errors=[]
  const session={signal:new AbortController().signal,entries:[],openMediaCatalog:()=>{
    if(!count++) throw Error('indisponible')
    return {load:()=>({rows:[],state:{}}),save(){},close(){}}
  }}
  const job=createJob(session,{onError:error=>errors.push(error),onChange:view=>{current=view}})
  await job.load()
  assert.equal(errors.length,1)
  await job.start()
  assert.equal(current.progress.status,'done')
  job.close()
})

test('RC29 · continuité après synchronisation et réouverture, sans écraser un choix récent',async()=>{
  const db=createMemoryIndexBackend(), remotePages=new Map()
  const remote={list:async()=>[...remotePages.keys()],put:async(k,v)=>remotePages.set(k,v),get:async k=>remotePages.get(k)}
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const entries=['a','b','c'].map(id=>({id,parent:'',name:'Orbite.S01E01.mkv'}))
  const session={signal:new AbortController().signal,revision:1,access:'owner',entries,
    hasEntry:id=>entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},remote,db)}
  const db1=await session.openMediaCatalog()
  await db1.save(entries.map(e=>({...e,type:'film',title:'Avant',signature:'classified:[3,0]',watched:true})),{})
  db1.close()
  let view
  const open=()=>createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
  let job=open()
  await job.start()
  assert.equal(view.state.previousCatalog,undefined)
  assert.ok(view.rows.every(row=>row.type==='series'))
  await job.save([{...view.rows.find(r=>r.id==='b'),manual:true,title:'Correction'}])
  await job.sync()
  job.close()
  entries.pop()
  job=open()
  await job.load()
  assert.equal(job.finishMigration,undefined)
  await job.start()
  assert.deepEqual(view.rows.map(r=>r.title).sort(),['Correction','Orbite'])
  assert.ok(view.rows.every(r=>r.watched))
  assert.equal(view.state.previousCatalog,undefined)
  job.close()
})

test('Trois révisions distantes en cours de scan · reprise dans le dossier seul et conservation des lots',async()=>{
  const entries=[{id:'p',name:'Sélection',folder:true},{id:'out',name:'Hors sélection (2024).mkv'},
    ...Array.from({length:600},(_,i)=>({id:String(i),parent:'p',name:'Film '+i+' (2023).mkv'}))]
  let view
  const starts=[],published=[]
  const session={entries,signal:new AbortController().signal,revision:1,openMediaCatalog:()=>({
    load:()=>({rows:[]}),close(){},save(){}
  })}
  const job=createJob(session,{onError:assert.fail,onChange:data=>{
    view=data
    assert.notEqual(data.progress.status,'paused')
    if(data.progress.status!=='running') return
    if(!data.progress.processed&&starts.at(-1)!==session.revision) starts.push(session.revision)
    if(data.rows.length>0&&data.rows.length!==published.at(-1)&&published.length<3){
      published.push(data.rows.length)
      entries.push({id:'new'+session.revision,parent:'p',name:'Arrivée '+session.revision+' (2024).mkv'})
      session.revision++
    }
  }})
  await job.start(['p'])
  assert.equal(view.progress.status,'done')
  assert.deepEqual(view.progress.roots,['p'])
  assert.ok(view.progress.counts.reused>0)
  assert.deepEqual(starts,[1,2,3,4])
  assert.equal(published.length,3)
  assert.ok(published.every((count,i)=>!i||count>published[i-1]))
  assert.equal(view.progress.processed,603)
  assert.equal(view.rows.length,603)
  for(const n of [1,2,3]) assert.ok(view.rows.some(r=>r.id==='new'+n))
  assert.ok(!view.rows.some(r=>r.id==='out'))
  job.close()
})

for(const [release,version] of [['RC31',9],['RC33',10],['RC41',15]]) test(release+' · position révisée et nouvelle analyse sans perdre la série ni la progression',async()=>{
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const entries=[{id:'p',folder:true,name:'Orbite'},{id:'a',parent:'p',name:'Orbite - 169 - Retour.mkv'}]
  const session={signal:new AbortController().signal,revision:1,access:'owner',entries,
    hasEntry:id=>entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},null,db)}
  const first=await session.openMediaCatalog()
  await first.save([{...entries[1],type:'series',title:'Orbite',signature:'classified:['+version+',0]',watched:true,
    absolute:168,editorial:{id:5,automatic:true,episodes:[{id:2}]}}],{})
  first.close()
  let view
  const job=createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
  await job.start()
  const [row]=view.rows
  assert.ok(row.signature.startsWith('classified:['+grammarVersion(row.name)+','))
  assert.deepEqual([row.absolute,row.watched,row.editorial.id,row.editorial.episodes],[169,true,5,[]])
  await job.start()
  const [again]=view.rows
  assert.deepEqual([again.absolute,again.watched,again.editorial.id,again.editorial.episodes],[169,true,5,[]])
  job.close()
})

test('Reclassement musical et changement d’identité sans transfert de fiche',async()=>{
  const {refreshSource}=await import('../catalog-job.js')
  const before={id:'a',title:'Ciel',type:'music',genre:'Ancien',track:3,group:'avant',favorite:true,
    editorial:{automatic:true,id:'Q10'},searchRefused:true,warnings:['avant']}
  const after=refreshSource(before,{id:'a',title:'Ciel',type:'music',genre:'Jazz',track:4,group:'après'})
  assert.deepEqual([after.genre,after.track,after.group,after.warnings,after.favorite],['Jazz',4,'après',undefined,true])
  const renamed=refreshSource(after,{id:'a',title:'Terre',type:'music'})
  assert.equal(renamed.editorial,undefined)
  assert.deepEqual(renamed.editorialHistory,[before.editorial])
  assert.equal(renamed.searchRefused,true)
})

test('Une RC38 sans version de regroupement est sauvegardée avant reclassement',async()=>{
  const {legacySource}=await import('../catalog-job.js')
  const {analyze}=await import('../catalog-engine.js')
  for(const name of ['Ciel (2011) S01E01.mkv','Musique.mp3']){
    const [row]=analyze([{id:'a',name,parent:''}]).rows
    assert.equal(legacySource(row),false)
    const previous={...row,signature:row.signature.replace(',1,""',',""')}
    assert.equal(legacySource(previous),true)
    assert.equal(legacySource({...previous,manual:true}),false)
  }
})
