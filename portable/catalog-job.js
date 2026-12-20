import {project,analyzeSteps} from './catalog-engine.js'
import {openCatalog} from './catalog-store.js'

// Classification stays under the user's control. Technical observations
// describe the current index, never an older version of the same source.
function refreshSource(prev,row){
  if(!prev?.manual) return typeof prev?.watched==='boolean'?{...row,watched:prev.watched}:row
  const next={...prev}
  for(const key of ['name','parent','media','size','knownTags','mime','revision','modified','importedAt']){
    if(key in row) next[key]=row[key]
    else delete next[key]
  }
  if(['size','revision'].some(k=>k in prev && k in row && prev[k]!==row[k])){
    next.review=true
    next.reason='Source modifiée, classement à confirmer'
  }
  return next
}

const tick=()=>new Promise(resolve=>setTimeout(resolve,0))

async function* batches(session,roots,batch,signal){
  let worker, entries=[]
  try{
    if(typeof Worker==='function'){
      try{ worker=new Worker(new URL('./catalog-worker.js',import.meta.url),{type:'module'}) }
      catch { /* local fallback */ }
    }
    let failure, rejectPending
    if(worker) worker.onerror=event=>{
      event.preventDefault()
      failure=new Error('Analyse interrompue')
      rejectPending?.(failure)
    }
    const stop=()=>{worker?.terminate();rejectPending?.(signal.reason)}
    signal.addEventListener('abort',stop,{once:true})
    let count=0
    for(const entry of session.catalogEntries?.()??session.entries){
      signal.throwIfAborted()
      entries.push(project(entry))
      if(++count%batch===0){
        if(worker){worker.postMessage({entries});entries=[]}
        await tick()
      }
    }
    if(!worker){
      for(const value of analyzeSteps(entries,roots,batch)){
        signal.throwIfAborted()
        yield value
        await tick()
      }
      return
    }
    worker.postMessage({entries})
    let request={roots,batch}
    while(true){
      signal.throwIfAborted()
      if(failure) throw failure
      const result=await new Promise((resolve,reject)=>{
        rejectPending=reject
        worker.onmessage=event=>resolve(event.data)
        worker.postMessage(request)
      })
      if(result.done) break
      yield result.value
      request={}
    }
  }finally{worker?.terminate()}
}

export function createJob(session,{onChange,onError}){
  let store, opening, pending=Promise.resolve(), closed=false, running
  const rows=new Map()
  let batchLimit=Infinity
  let state={}, progress={status:'idle',processed:0,total:null,partial:false}
  const active=()=>!closed&&!session.signal.aborted
  const allowed=id=>!session.hasEntry||session.hasEntry(id)
  function emit(){
    if(active()) onChange({rows:Array.from(rows.values()).filter(r=>!r.removed&&allowed(r.id)),state:{...state},progress:{...progress}})
  }
  function serial(fn,propagate=false){
    const result=pending.then(async()=>{
      if(active()) return fn()
    })
    pending=result.catch(error=>{if(!propagate&&active()&&error.name!=='AbortError') onError(error)})
    return propagate?result:pending
  }
  function hydrate(data){
    rows.clear()
    for(const row of data.rows) if(allowed(row.id)) rows.set(row.id,row)
    state=data.state??{}
    progress=state.checkpoint?{...state.checkpoint,status:'paused'}:{status:'idle',processed:0,total:null,partial:false}
    emit()
  }
  function load(){
    if(!opening) opening=serial(async()=>{
      const db=await openCatalog(session)
      if(!active()){db.close();return}
      store=db
      const data=await store.load()
      if(active()) hydrate(data)
    })
    return opening
  }
  async function commit(delta,patch,options){
    if(!active()) return
    const next={...state,...patch}
    if(delta.some(row=>!allowed(row.id)||row.conflicts?.length)) throw new Error('Droit retiré ou choix en conflit.')
    await store.save(delta,next,options)
    if(!active()) return
    state=next
    for(const r of delta) rows.set(r.id,r)
  }
  function interrupt(){
    running?.abort()
    running=undefined
  }
  async function start(roots=null){
    await load()
    if(!active()||!store) return
    if(running && JSON.stringify(roots)===JSON.stringify(progress.roots)) return
    interrupt()
    const control=running=new AbortController(), {signal}=control
    const revision=session.revision
    const check=()=>{
      signal.throwIfAborted()
      if(session.revision!==revision) throw new Error('Index modifié. Reprenez l’analyse.')
    }
    const batch=Math.min(batchLimit,globalThis.matchMedia?.('(max-width: 850px)').matches?100:500)
    const scan={automatic:true,revision}
    progress={status:'running',processed:0,total:null,partial:false,roots}
    let error
    try{
      await serial(async()=>{
        try{check();await commit([],{checkpoint:progress},scan);emit()}catch(e){error=e}
      })
      if(error) throw error
      let last=0, shown=false
      for await(const part of batches(session,roots,batch,signal)){
        check()
        await serial(async()=>{
          try{
            check()
            const delta=[]
            for(const row of part.rows){
              const prev=rows.get(row.id)
              if(prev?.removed||prev?.conflicts?.length) continue
              const updated=refreshSource(prev,row)
              if(!prev||JSON.stringify(prev)!==JSON.stringify(updated)) delta.push(updated)
            }
            const next={...progress,processed:part.counts.examined,counts:part.counts,partial:part.partial}
            if(delta.length) await commit(delta,{checkpoint:next},scan)
            check()
            progress=next
            if((!shown&&delta.length)||Date.now()-last>250){emit();last=Date.now();shown||=delta.length>0}
          }catch(e){error=e}
        })
        if(error) throw error
      }
      await serial(async()=>{
        try{
          check()
          await commit([],{checkpoint:null},scan)
          check()
          progress={...progress,status:'done',total:progress.partial?null:progress.processed}
          emit()
        }catch(e){error=e}
      })
      if(error) throw error
    }catch(e){
      if(active()&&!signal.aborted){
        const quota=e.code==='CATALOG_QUOTA'||e.name==='QuotaExceededError'
        if(quota) batchLimit=Math.max(10,Math.floor(batch/2))
        const message=quota?'Stockage plein. Libérez de l’espace puis reprenez avec des lots plus petits.':
          session.revision!==revision?'Index modifié. Reprenez l’analyse.':'Lot non enregistré. Reprenez l’analyse.'
        progress={...progress,status:'paused',error:message}
        emit()
        onError(e)
      }
    }finally{if(running===control) running=undefined}
  }
  function close(){
    closed=true
    interrupt()
    store?.close()
    rows.clear()
    state={}
    session.signal.removeEventListener('abort',close)
  }
  session.signal.addEventListener('abort',close,{once:true})
  return {load,start,close,
    pause(){
      if(!running) return
      interrupt()
      progress={...progress,status:'paused'}
      emit()
    },
    resume(){if(progress.status==='paused') return start(progress.roots)},
    cancel(){
      interrupt()
      return serial(async()=>{
        await commit([],{checkpoint:null})
        progress={...progress,status:'idle'}
        emit()
      })
    },
    save(delta,patch={}){return serial(async()=>{await commit(delta,patch);emit()},true)},
    sync(){return serial(async()=>{
      if(running) throw new Error('Suspendez l’analyse avant la synchronisation.')
      const data=await store.sync()
      if(active()) hydrate(data)
    },true)}
  }
}
