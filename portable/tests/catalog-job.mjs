import test from 'node:test'
import assert from 'node:assert/strict'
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
