import {project,analyzeSteps} from './catalog-engine.js'
import {openCatalog} from './catalog-store.js'

// Classification stays under the user's control. Technical observations
// describe the current index, never an older version of the same source.
function refreshSource(prev,row){
  if(!prev?.manual){
    if(prev) for(const key of ['watched','artistEditorial','saga','edition','collection','relations','rejectedGroups']){
      if(key in prev) row[key]=prev[key]
    }
    return row
  }
  const next={...prev}
  for(const key of ['name','parent','media','size','knownTags','mime','revision','modified','importedAt','signature','sidecarCandidates']){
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

async function* batches(session,roots,batch,signal,rows,useWorker=true){
  let worker, rejectPending
  const stop=()=>{worker?.terminate();rejectPending?.(signal.reason)}
  try{
    if(useWorker && typeof Worker==='function'){
      try{ worker=new Worker(new URL('./catalog-worker.js',import.meta.url),{type:'module'}) }
      catch { /* local fallback */ }
    }
    const send=request=>new Promise((resolve,reject)=>{
      signal.throwIfAborted()
      rejectPending=reject
      worker.onmessage=event=>resolve(event.data)
      worker.onmessageerror=worker.onerror=event=>{
        event.preventDefault()
        reject(Object.assign(new Error('Analyse interrompue'),{workerFailed:true}))
      }
      worker.postMessage(request)
    })
    signal.addEventListener('abort',stop,{once:true})
    // The fallback exposes only the same signature projection as the worker.
    // Avoid a second map whose entries would all point back into the catalog.
    const reuse={get(id){
      const signature=rows?.get(id)?.signature
      return signature===undefined ? undefined : {signature}
    }}
    let count=0, entries=[], signatures=[]
    for(const raw of session.catalogEntries?.()??session.entries){
      signal.throwIfAborted()
      const entry=project(raw)
      entries.push(entry)
      if(worker){
        const signature=rows?.get(entry.id)?.signature
        if(signature!==undefined) signatures.push([entry.id,signature])
      }
      if(++count%batch===0){
        if(worker){await send({entries,signatures});entries=[];signatures=[]}
        else await tick()
      }
    }
    if(!worker){
      for(const value of analyzeSteps(entries,roots,batch,reuse)){
        signal.throwIfAborted()
        yield value
        await tick()
      }
      return
    }
    if(entries.length) await send({entries,signatures})
    let request={roots,batch}
    while(true){
      const result=await send(request)
      if(result.done) break
      yield result.value
      request={}
    }
  }catch(error){
    if(!error.workerFailed||signal.aborted) throw error
    worker.terminate()
    yield* batches(session,roots,batch,signal,rows,false)
  }finally{
    signal.removeEventListener('abort',stop)
    worker?.terminate()
  }
}

export function createJob(session,{onChange,onError}){
  let store, opening, pending=Promise.resolve(), closed=false, running
  const rows=new Map()
  let batchLimit=Infinity
  const lifetime=new AbortController()
  let state={}, progress={status:'idle',processed:0,total:null,partial:false}
  const active=()=>!closed&&!session.signal.aborted
  const allowed=id=>!session.hasEntry||session.hasEntry(id)
  function recoverMissing(part){
    if(!store.lookup) return
    const missing=[]
    for(const row of part) if(!rows.has(row.id)) missing.push(row.id)
    if(missing.length) for(const row of store.lookup(missing,{immutable:true})) if(allowed(row.id)) rows.set(row.id,row)
  }
  function emit(){
    if(!active()) return
    const visible=[],removed=[]
    for(const [id,row] of rows){
      // Drop the cleartext view on revocation. A later authorised analysis
      // consults the store before attempting to replace any saved decision.
      if(!allowed(id)){rows.delete(id);continue}
      if(row.removed) removed.push(row)
      else visible.push(row)
    }
    onChange({rows:visible,removed,state:{...state},progress:{...progress}})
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
      const data=await store.load({immutable:true})
      if(active()) hydrate(data)
    })
    return opening
  }
  async function commit(delta,patch,options){
    if(!active()) return
    const next={...state,...patch}
    if(delta.some(row=>!allowed(row.id)||row.conflicts?.length)) throw new Error('Droit retiré ou choix en conflit.')
    const write=()=>store.save(delta,next,{...options,immutable:true})
    try{await write()}catch(error){
      if(!session.openCatalogArt || error.code!=='CATALOG_QUOTA' || !active()) throw error
      try{await (await session.openCatalogArt()).purge()}catch{throw error}
      if(!active()) return
      await write()
    }
    if(!active()) return
    state=next
    for(const r of delta) rows.set(r.id,r)
  }
  function interrupt(){
    running?.abort()
    running=undefined
  }
  async function start(roots=null,{preview=false}={}){
    await load()
    if(!active()||!store) return
    if(preview){
      if(running) throw new Error('Suspendez l’analyse avant la prévisualisation.')
      const revision=session.revision, proposals=new Map()
      for await(const part of batches(session,roots,100,lifetime.signal)){
        if(!active()||session.revision!==revision) throw new Error('Aperçu périmé.')
        for(const row of part.rows){
          const prev=rows.get(row.id)
          if(!allowed(row.id)||prev?.conflicts?.length||prev?.removed||prev?.rejectedGroups?.includes(row.group)) continue
          proposals.set(row.id,refreshSource(prev && {...prev,manual:false},row))
        }
      }
      return [...proposals.values()].filter(row=>allowed(row.id))
    }
    if(running){
      if(progress.roots===null) return
      roots=roots===null?null:[...new Set([...progress.roots,...roots])]
      if(roots?.length===progress.roots.length) return
    }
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
      let last=0, shown=false, dirty=false
      for await(const part of batches(session,roots,batch,signal,rows)){
        check()
        await serial(async()=>{
          try{
            check()
            recoverMissing(part.rows)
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
            dirty||=delta.length>0
            if((!shown&&dirty)||Date.now()-last>Math.min(2000,250+rows.size/50)){
              emit()
              last=Date.now()
              shown||=dirty
              dirty=false
            }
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
    lifetime.abort()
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
      const data=await store.sync({immutable:true})
      if(active()) hydrate(data)
    },true)}
  }
}
