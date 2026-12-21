import {project,analyzeSteps,grammarVersion,groupingVersion} from './catalog-engine.js'
import {openCatalog} from './catalog-store.js'

// Classification stays under the user's control. Technical observations
// describe the current index, never an older version of the same source.
const personalFields=['watched','tags','exclusions','artistEditorial','composerEditorial','saga','edition','collection','relations','rejectedGroups','favorite','history','resume','progress','providerChoice','confirmedTitle','searchRefused','editorialHistory','collectionIndex','sagaOrders']
function protectedSource(row,group){
  return !!(row.manual||row.pinned||row.separated||row.veto||row.conflicts?.length||
    row.rejectedGroups?.includes(group)||row.editorial&&!row.editorial.automatic)
}
export function refreshSource(prev,row){
  // Automatic metadata belongs to the identity that was verified. Treat a
  // renamed or reclassified source as new, preserving personal decisions.
  if(prev?.technical && ['id','size','revision','modified'].every(k=>prev[k]===row[k])) row.technical=prev.technical
  const changedIdentity=prev?.editorial?.automatic===true&&
    (row.review||row.personal||['type','title','year','album','albumArtist'].some(k=>prev[k]!==row[k]))
  if(!prev || (!protectedSource(prev,row.group) && (!prev.editorial||changedIdentity))){
    if(prev) for(const key of personalFields){
      if(key in prev) row[key]=prev[key]
    }
    if(changedIdentity) row.editorialHistory=[...(prev.editorialHistory||[]),prev.editorial].slice(-5)
    return row
  }
  const next={...prev}
  if(!protectedSource(prev,row.group)&&prev.editorial?.automatic){
    const fields=['season','episodes','absolute','episodeTitle','arc','arcIndex','sourceChapters','releaseRevision','seriesRoot','group','anime','evidence','score','reason','warnings','suggestion','review','folderOnly','sequence','genre','aliases','track','disc','artist','part','date','expectedRange']
    if(row.type==='series'&&fields.slice(0,3).some(k=>JSON.stringify(prev[k])!==JSON.stringify(row[k]))){
      next.editorial={...prev.editorial,episodes:[],coverage:'partial'}
      delete next.editorial.schema
      delete next.providerPosition
    }
    for(const key of fields){
      if(key in row) next[key]=row[key]
      else delete next[key]
    }
  }
  for(const key of ['technical','sagaHint','name','parent','media','size','knownTags','mime','revision','modified','importedAt','signature','sidecarCandidates','sidecarOverflow']){
    if(key in row) next[key]=row[key]
    else delete next[key]
  }
  if(['size','revision'].some(k=>k in prev && k in row && prev[k]!==row[k])){
    next.review=true
    next.reason='Source modifiée, classement à confirmer'
  }
  return next
}

export const parserStamp=JSON.stringify([grammarVersion('film.mkv'),grammarVersion('track.mp3'),groupingVersion])
export function legacySource(row){
  // RC38 signatures had a string parent (or null) directly after the grammar.
  const match=/^(?:classified|review|unknown):\[(\d+),(?:(\d+),)?/.exec(row.signature)
  if(!match) return false
  const version=Number(match[1]),current=grammarVersion(row.name)
  const outdated=version<current||version===current&&Number(match[2]||0)<groupingVersion
  return version>=3&&outdated&&!row.manual&&!row.pinned&&
    (!row.editorial||row.editorial.automatic===true)
}

// An absent row alone cannot prove whether RC35 ever saw this file.
function* repairSteps(entries,roots,previousMap,previousInventory){
  const references=[],changes=[],forward=new Map(),reverse=new Map(),present=new Set()
  const counts={added:0,recovered:0,missing:0,reclassified:0,merged:0,split:0,preserved:0,review:0}
  function link(map,a,b){
    if(!a||!b) return
    if(!map.has(a)) map.set(a,new Set())
    map.get(a).add(b)
  }
  function* inventory(){
    for(const entry of entries){present.add(entry?.id);yield entry}
  }
  let partial=false
  for(const page of analyzeSteps(inventory(),roots,500)){
    partial||=page.partial
    for(const row of page.rows){
      const before=previousMap.get(row.id)
      if(before?.removed&&!before.rollback) continue
      const locked=!!before&&protectedSource(before,row.group)
      const after=locked?before:refreshSource(before,row)
      if(before?.relations?.length) references.push(before)
      link(forward,before?.group,after.group)
      link(reverse,after.group,before?.group)
      if(before?.signature===row.signature) continue
      const kind=locked?'preserved':before&&!before.rollback?'reclassified':previousInventory?.has(row.id)||before?.rollback?'recovered':'added'
      counts[kind]++
      if(after.review||after.type==='unknown') counts.review++
      changes.push({id:row.id,before,after,kind,protected:locked})
    }
    yield
  }
  if(!partial) for(const [id,row] of previousMap) if(!row.removed&&!present.has(id)) counts.missing++
  for(const set of forward.values()) if(set.size>1) counts.split++
  for(const set of reverse.values()) if(set.size>1) counts.merged++
  // Never redirect a manual link through a split, a refusal or a merged adaptation.
  let linksToCheck=0
  for(const row of references) for(const {group} of row.relations){
    const targets=forward.get(group)
    if(targets&&(targets.size!==1||!targets.has(group))||!targets&&roots==null&&!partial) linksToCheck++
  }
  return {changes,...counts,partial,linksToCheck}
}
export function previewRepair(entries,roots,previousMap=new Map(),previousInventory){
  const steps=repairSteps(entries,roots,previousMap,previousInventory)
  for(;;){const step=steps.next();if(step.done) return step.value}
}
export async function previewProgressively(entries,roots,previousMap,valid,previousInventory){
  const steps=repairSteps(entries,roots,previousMap,previousInventory)
  let start=Date.now()
  while(valid()){
    const step=steps.next()
    if(step.done) return step.value
    if(Date.now()-start>=10){await tick();start=Date.now()}
  }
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
    // On large mobile scans keep projection messages small but amortise
    // encrypted manifest publication over two full segments. Preserve any
    // reduced batch after quota pressure and the main-thread fallback.
    const pageSize=rows && count>=50000 && batch===100 ? 500 : batch
    let request={roots,batch:pageSize}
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

// A signed offset addresses one of the two stable view arrays. Publishing
// another 500 sources does not copy or enumerate the previous 100,000.
function catalogRows(){
  const offsets=new Map()
  const visible=[],removed=[]
  const listFor=position=>position<0?removed:visible
  const positionOf=(list,index)=>list===removed?~index:index
  const indexOf=position=>position<0?~position:position
  function drop(id){
    const position=offsets.get(id)
    if(position===undefined) return
    const list=listFor(position), index=indexOf(position)
    const last=list.pop()
    if(index<list.length){
      list[index]=last
      offsets.set(last.id,position)
    }
    offsets.delete(id)
  }
  return {visible,removed,
    has:id=>offsets.has(id),
    get(id){
      const offset=offsets.get(id)
      if(offset!==undefined) return listFor(offset)[indexOf(offset)]
    },
    set(row){
      const position=offsets.get(row.id), list=row.removed?removed:visible
      if(position!==undefined && listFor(position)===list) list[indexOf(position)]=row
      else{
        if(position!==undefined) drop(row.id)
        offsets.set(row.id,positionOf(list,list.length))
        list.push(row)
      }
    },
    revalidate(allowed){
      let changed=false
      for(const id of offsets.keys()) if(!allowed(id)){drop(id);changed=true}
      return changed
    },
    clear(){
      offsets.clear()
      visible.length=removed.length=0
    }
  }
}

export function createJob(session,{onChange,onError,onLocalCommit}){
  let store, opening, pending=Promise.resolve(), closed=false, running
  let rows=catalogRows()
  const changed=new Map()
  let publishedRevision=session.revision
  let batchLimit=Infinity
  const lifetime=new AbortController()
  let state={}, progress={status:'idle',processed:0,total:null,partial:false}
  const active=()=>!closed&&!session.signal.aborted
  const allowed=id=>!session.hasEntry||session.hasEntry(id)
  function apply(row){
    if(!allowed(row.id)) return
    rows.set(row)
    changed.set(row.id,row)
  }
  function recoverMissing(part){
    if(!store.lookup) return
    const missing=[]
    for(const row of part) if(!rows.has(row.id)) missing.push(row.id)
    if(missing.length) for(const row of store.lookup(missing,{immutable:true})) apply(row)
  }
  function emit(reset=false){
    if(!active()) return
    // Revisit old permissions on each index generation, on interruption,
    // or when a provider offers no generation counter. New rows were checked
    // immediately before publication.
    if(!reset && (publishedRevision!==session.revision ||
       progress.status==='paused' || session.revision===undefined)){
      if(rows.revalidate(allowed)) reset=true
    }
    publishedRevision=session.revision
    const delta=reset?null:Array.from(changed.values())
    changed.clear()
    onChange({rows:rows.visible,removed:rows.removed,delta,state:{...state},progress:{...progress}})
  }
  function serial(fn,propagate=false){
    const result=pending.then(async()=>{
      if(active()) return fn()
    })
    pending=result.catch(error=>{if(!propagate&&active()&&error.name!=='AbortError') onError(error)})
    return propagate?result:pending
  }
  async function hydrate(read,keepProgress=false){
    const next=catalogRows()
    let lastYield=Date.now()
    const onPage=async page=>{
      lifetime.signal.throwIfAborted()
      for(const row of page) if(allowed(row.id)) next.set(row)
      if(Date.now()-lastYield>=12){
        await tick()
        lastYield=Date.now()
      }
    }
    const before=session.revision
    const data=await read({immutable:true,onPage})
    if(!active()) return
    if(keepProgress && data.sync?.unchanged && before===publishedRevision) return data.sync
    // Older stores and explicit sync return rows directly.
    for(let i=0;i<data.rows.length;i+=500) await onPage(data.rows.slice(i,i+500))
    if(!active()) return
    if(session.revision!==before || session.revision===undefined) next.revalidate(allowed)
    rows.clear()
    rows=next
    state=data.state??{}
    if(!keepProgress) progress=state.checkpoint?{...state.checkpoint,status:'paused'}:{status:'idle',processed:0,total:null,partial:false}
    emit(true)
    return data.sync
  }
  function load(){
    if(!opening) opening=serial(async()=>{
      let db
      try{
        db=await openCatalog(session)
        if(!active()){db.close();return}
        await hydrate(options=>db.load(options))
        if(active()) store=db
        else db.close()
      }catch(error){
        db?.close()
        opening=undefined
        throw error
      }
    })
    return opening
  }
  async function commit(delta,patch,options){
    if(!active()) return
    if(delta.some(row=>row.workIdentity!==undefined||row.workConflict!==undefined))
      delta=delta.map(({workIdentity,workConflict,...row})=>row)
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
    for(const r of delta) apply(r)
    if(delta.length||['remoteCatalog','folderRules','excludedFolders','savedViews'].some(field=>field in patch))
      onLocalCommit?.(patch)

  }
  function interrupt(){
    running?.abort()
    running=undefined
  }
  function checkpoint(patch){
    return serial(async()=>{if(store&&active()) await commit([],patch,{automatic:true,revision:session.revision})},true)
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
        try{
          check()
          const patch={checkpoint:progress}
          if(!state.previousCatalog && store.snapshot && rows.visible.some(legacySource))
            patch.previousCatalog=store.snapshot()
          await commit([],patch,scan)
          emit()
        }catch(e){error=e}
      })
      if(error) throw error
      // Bounded encrypted evidence for files skipped on the last completed scan.
      const skipped=new Set()
      let truncated=false
      const changes={added:0,moved:0,modified:0,conflicts:0,removed:0,reclassified:0}
      let last=0, shown=false, dirty=false
      for await(const part of batches(session,roots,batch,signal,rows)){
        check()
        await serial(async()=>{
          try{
            check()
            for(const id of part.skipped||[]){
              if(skipped.size<4096&&id.length<=128) skipped.add(id)
              else truncated=true
            }
            recoverMissing(part.rows)
            const delta=[]
            for(const row of part.rows){
              const prev=rows.get(row.id)
              if(prev?.removed&&!prev.rollback){changes.removed++;continue}
              if(prev?.conflicts?.length){changes.conflicts++;continue}
              if(!prev) changes.added++
              else if(prev.parent!==row.parent||prev.name!==row.name) changes.moved++
              else if(prev.size!==row.size||prev.revision!==row.revision) changes.modified++
              else if(prev.signature!==row.signature) changes.reclassified++
              const updated=refreshSource(prev,row)
              if(state.previousCatalog&&(!prev||prev.rollback||prev.addedInMigration)) updated.addedInMigration=true
              if(!prev||JSON.stringify(prev)!==JSON.stringify(updated)) delta.push(updated)
            }
            const next={...progress,processed:part.counts.examined,counts:{...part.counts,...changes},partial:part.partial}
            if(delta.length) await commit(delta,{checkpoint:next},scan)
            check()
            progress=next
            dirty||=delta.length>0
            if((!shown&&dirty)||changed.size>=2000||Date.now()-last>350){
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
          await commit([],{checkpoint:null,skippedIds:[...skipped].filter(allowed),skippedTruncated:truncated},scan)
          check()
          progress={...progress,status:'done',total:progress.partial?null:progress.processed}
          emit()
        }catch(e){error=e}
      })
      if(error) throw error
    }catch(e){
      if(active()&&!signal.aborted){
        const quota=e.code==='CATALOG_QUOTA'||e.name==='QuotaExceededError'
        if(!quota&&session.revision!==revision){
          // Keep the committed signatures, folder scope and pause control.
          // A remote publication invalidates only the uncommitted snapshot.
          await new Promise(resolve=>setTimeout(resolve,350))
          if(!active()||signal.aborted||running!==control) return
          running=undefined
          return start(roots)
        }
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
    changed.clear()
    state={}
    session.signal.removeEventListener('abort',close)
  }
  session.signal.addEventListener('abort',close,{once:true})
  return {load,start,close,checkpoint,
    async previewRepair(roots,valid){
      if(!active()||!valid()) return
      const previous=new Map([...rows.visible,...rows.removed].map(row=>[row.id,row]))
      const report=await previewProgressively(session.catalogEntries?.()??session.entries,roots,previous,
        ()=>active()&&valid(),new Set(state.skippedIds||[]))
      if(!report||!active()||!valid()) return
      report.truncated=!!state.skippedTruncated
      if(!report.partial) report.missing=Math.max(report.missing,store?.unavailableCount?.()||0)
      return report
    },
    finishMigration(restore){
      return serial(async()=>{
        if(running || !state.previousCatalog) throw new Error('Migration indisponible.')
        const revision=session.revision, delta=[]
        if(restore){
          const snapshot=await store.previousRows()
          const priorIds=new Set(snapshot.map(row=>row.id))
          for(const row of rows.visible){
            if(row.addedInMigration&&!priorIds.has(row.id)&&!protectedSource(row,row.group)&&allowed(row.id))
              delta.push({...row,removed:true,rollback:true,signature:null})
          }
          for(const prior of snapshot){
            const current=rows.get(prior.id)
            if(!legacySource(prior) || !current || current.separated || current.veto || current.removed || current.manual ||
              current.pinned || current.editorial&&!current.editorial.automatic || current.conflicts?.length ||
              current.rejectedGroups?.includes(prior.group) || !allowed(prior.id)) continue
            if(['name','parent','revision','size'].some(k=>current[k]!==prior[k])) continue
            const restored={...prior}
            for(const field of personalFields){
              if(field in current) restored[field]=current[field]
              else delete restored[field]
            }
            delta.push(restored)
          }
        }
        if(running || revision!==session.revision) throw new Error('Index modifié.')
        await commit(delta,{previousCatalog:null,checkpoint:null,...(restore?{scannedParser:parserStamp}:{})},{automatic:true,revision})
        progress={...progress,status:'idle'}
        emit()
      },true)
    },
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
    saveAutomatic(delta,validate){
      return serial(async()=>{
        if(!active()||!store||running||!delta.length||!validate()) return false
        const revision=session.revision
        await commit(delta,{},{automatic:true,revision})
        if(!active()) return false
        emit()
        return true
      },true)
    },
    save(delta,patch={}){return serial(async()=>{await commit(delta,patch);emit()},true)},
    get remoteAvailable(){return store?.remoteAvailable!==false&&!!store?.sync},
    sync(flags={}){return serial(async()=>{
      if(running) throw new Error('Suspendez l’analyse avant la synchronisation.')
      return hydrate(options=>store.sync({...options,...flags,skipUnchanged:publishedRevision===session.revision}),true)
    },true)}
  }
}
