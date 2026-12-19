// Unified Fast-Reopen Coordinator (Lots 1–3 — Cahier consolidé 04).
// Combines:
//  1) Encrypted local index (portable/local-index.js)
//  2) Remote generation verification & differential catch-up
//  3) Strict fallback whenever authorization, continuity, or compatibility is not proven.
import {sha256} from './crypto.js'
import {saveLocalIndex,loadLocalIndex,clearLocalIndex,buildPagedProjection} from './local-index.js'

export const SYNC_STATUS={
  UP_TO_DATE:'À jour',
  CHECKING:'Vérification en cours',
  PENDING:'Modifications en attente',
  STRICT_REQUIRED:'Contrôle complet requis',
  OFFLINE:'Hors ligne — vérification impossible',
  DENIED:'Accès refusé ou révoqué'
}

export async function computeProjectionHash(events){
  const sorted=[...events.entries()].sort((a,b)=>a[0].localeCompare(b[0]))
  return sha256(JSON.stringify(sorted))
}

// Evaluate whether a vault + remote state qualifies for the fast path.
// Never forces fast-path when per-object rights or legacy writers are possible.
export function evaluateFastPath({local, remoteManifest, remoteIds, anchor, rightsUniform=false, allWritersCompatible=false}){
  if(!rightsUniform){
    return {mode:'strict',reason:'Droits par objet non prouvés uniformes : relecture stricte requise.'}
  }
  if(anchor && remoteManifest){
    if(remoteManifest.generation < anchor.generation){
      return {mode:'blocked',reason:'Recul de génération détecté par rapport au repère du profil.'}
    }
    if(remoteManifest.generation === anchor.generation && anchor.digest && remoteManifest.digest && remoteManifest.digest !== anchor.digest){
      return {mode:'blocked',reason:'Même génération avec empreinte divergente : audit requis.'}
    }
  }
  if(!local || local.corrupted){
    return {mode:'rebuild',reason:local?.corrupted?'Index local corrompu : reconstruction depuis la source saine.':'Aucun index local.'}
  }
  // Check for legacy client writes outside manifest by comparing exact ID sets when remoteIds is provided.
  const localSet=new Set(local.eventIds || [])
  if(remoteIds){
    const remoteSet=new Set(remoteIds)
    let added=[], removed=[]
    for(const id of remoteSet) if(!localSet.has(id)) added.push(id)
    for(const id of localSet) if(!remoteSet.has(id)) removed.push(id)
    if(added.length===0 && removed.length===0){
      if(remoteManifest && local.generation===String(remoteManifest.generation) && allWritersCompatible){
        return {mode:'cache-hit',reason:'Génération identique et droits vérifiés.'}
      }
      if(!remoteManifest){
        return {mode:'cache-hit',reason:'Inventaire paginé identique au cache local vérifié.'}
      }
    }
    if(!allWritersCompatible && remoteManifest && local.generation===String(remoteManifest.generation) && (added.length>0 || removed.length>0)){
      return {mode:'delta',added,removed,reason:'Modifications détectées hors manifeste (client ancien).'}
    }
    return {mode:'delta',added,removed,reason:'Rattrapage différentiel des changements.'}
  }
  if(remoteManifest && local.generation===String(remoteManifest.generation) && allWritersCompatible){
    return {mode:'cache-hit',reason:'Génération identique et écrivains compatibles.'}
  }
  return {mode:'strict',reason:'Continuité non démontrée : contrôle strict.'}
}

// Execute the unified reopen flow:
// - Returns { mode, events, pages, projectionHash, stats, status, reason, anchor }
// - Throws on 401/403 or blocked rollback/divergence without publishing unauthorized data.
export async function reopenWithFastPath({
  masterKey,
  identity,
  backend,
  anchor=null,
  keepLocalIndex=true,
  rightsUniform=false,
  allWritersCompatible=false,
  fetchEnvelope,
  fetchRemoteManifest,
  listRemoteIds,
  fetchEvent,
  onPersistError
}){
  const stats={historicalGets:0,deltaGets:0,listCalls:0,fromCache:0,mode:'strict'}
  // Step 1: Verify envelope / authorization first (401/403 immediately blocks cache reopen!)
  if(fetchEnvelope){
    const env=await fetchEnvelope()
    if(env?.denied || env?.status===401 || env?.status===403){
      const err=new Error('Accès refusé ou révoqué.')
      err.status=env.status || 403
      err.code='denied'
      throw err
    }
  }
  // Step 2: Load local index header & remote state in parallel
  const [local, remoteManifest, remoteIds]=await Promise.all([
    keepLocalIndex && !identity.guest ? loadLocalIndex(masterKey,identity,backend).catch(()=>null) : Promise.resolve(null),
    fetchRemoteManifest ? fetchRemoteManifest().catch(()=>null) : Promise.resolve(null),
    listRemoteIds ? (stats.listCalls++, listRemoteIds()) : Promise.resolve(null)
  ])

  const decision=evaluateFastPath({local,remoteManifest,remoteIds,anchor,rightsUniform,allWritersCompatible})
  stats.mode=decision.mode

  if(decision.mode==='blocked'){
    const err=new Error(decision.reason)
    err.code='integrity-blocked'
    throw err
  }

  let events=new Map()

  if(decision.mode==='cache-hit'){
    for(const [id,ev] of local.records || []) events.set(id,ev)
    stats.fromCache=events.size
    const projectionHash=await computeProjectionHash(events)
    if(local.projectionHash && projectionHash!==local.projectionHash){
      // Corrupted projection hash -> fall back to full rebuild
      events=new Map()
      stats.fromCache=0
      stats.mode='rebuild'
    }else{
      const {pages}=buildPagedProjection(events)
      const nextAnchor=remoteManifest ? {generation:remoteManifest.generation,digest:remoteManifest.digest ?? projectionHash} : anchor
      return {
        mode:'cache-hit',
        events,
        pages,
        projectionHash,
        stats,
        status:SYNC_STATUS.UP_TO_DATE,
        reason:decision.reason,
        anchor:nextAnchor
      }
    }
  }

  if(decision.mode==='delta' && local && !local.corrupted){
    for(const [id,ev] of local.records || []) events.set(id,ev)
    for(const id of decision.removed || []) events.delete(id)
    stats.fromCache=events.size
    for(const id of decision.added || []){
      stats.deltaGets++
      const ev=await fetchEvent(id)
      if(ev) events.set(id,ev)
    }
  }else{
    // Strict or rebuild: read every event from remote
    const ids=remoteIds ?? (listRemoteIds ? (stats.listCalls++, await listRemoteIds()) : [])
    for(const id of ids){
      stats.historicalGets++
      const ev=await fetchEvent(id)
      if(ev) events.set(id,ev)
    }
  }

  const projectionHash=await computeProjectionHash(events)
  const {pages,eventIds}=buildPagedProjection(events)
  const nextGeneration=remoteManifest ? String(remoteManifest.generation) : String(Date.now())
  const nextAnchor=remoteManifest ? {generation:remoteManifest.generation,digest:remoteManifest.digest ?? projectionHash} : anchor

  if(keepLocalIndex && !identity.guest){
    try{
      await saveLocalIndex(masterKey,identity,{
        generation:nextGeneration,
        remoteRef:remoteManifest?.ref ?? null,
        anchor:nextAnchor,
        projectionHash,
        eventCount:events.size,
        validatedAt:Date.now(),
        pages,
        eventIds,
        records:[...events.entries()]
      },backend)
    }catch(error){
      // Persistence error (e.g. quota exceeded) must be visible without cancelling the session
      onPersistError?.(error)
    }
  }

  return {
    mode:stats.mode,
    events,
    pages,
    projectionHash,
    stats,
    status:rightsUniform ? SYNC_STATUS.UP_TO_DATE : SYNC_STATUS.STRICT_REQUIRED,
    reason:decision.reason,
    anchor:nextAnchor
  }
}

// Conditional manifest publish with conflict retry & ID-based merge (IDX-06).
export async function publishManifestConditional({
  readManifest,
  writeManifestConditional,
  localEvents,
  maxRetries=4
}){
  for(let attempt=0;attempt<maxRetries;attempt++){
    const current=await readManifest()
    const baseGen=current?.generation ?? 0
    const merged=new Map(current?.events ?? [])
    for(const [id,ev] of localEvents){
      if(!merged.has(id)) merged.set(id,ev)
    }
    const nextGen=baseGen+1
    const digest=await computeProjectionHash(merged)
    const candidate={generation:nextGen,prevGeneration:baseGen,digest,events:[...merged.entries()]}
    const res=await writeManifestConditional(candidate,current?.etag ?? null)
    if(res?.ok) return {generation:nextGen,digest,merged,attempts:attempt+1}
    if(res?.code!=='conflict') throw new Error('Échec de publication du manifeste.')
  }
  throw new Error('Conflit persistant lors de la mise à jour du manifeste.')
}

export {clearLocalIndex}
