import {pollAllowed,failedPoll,clearPoll} from './reconnect.js'

export const SYNC_LABELS={
  upToDate:'À jour',
  checking:'Vérification en cours',
  verifying:'Relecture intégrale du journal',
  deferred:'Synchronisation différée',
  pending:'Modifications en attente',
  strictRequired:'Contrôle complet requis',
  offline:'Hors ligne — vérification impossible'
}

// Inventaire paginé, contrôle de l’enveloppe, coordination inter-onglets et échantillon tournant.
// Audit D1/D2: coordinateur unique par session avec fusion des appels concurrents, rattrapage
// unique en fin de rafale, reprise manuelle après suspension 403 et filtrage BroadcastChannel.
export function synchronize(ready, changed, status, options={}) {
  const inFlight=new WeakMap() // session -> { promise, verifySources, trailing: null | { forceFull, verifySources, explicit } }
  const seen=new WeakMap()
  const instanceId=Math.random().toString(36).slice(2)
  let timer, channel, lastBatchSync=0, deferred=null
  const emitState=options.onState
  const channelName='guuu-sync-v1'

  function notifyTabs(vaultId){
    if(!channel || !vaultId) return
    // Inter-tab messages carry only an opaque vault identifier — never secrets or file names.
    try { channel.postMessage({type:'invalidate',vaultId,source:instanceId}) } catch { /* ignore */ }
  }

  async function executePoll(session, forceFull, verifySources, signal) {
    if(typeof navigator!=='undefined' && navigator.onLine===false){
      emitState?.(SYNC_LABELS.offline)
      return
    }
    emitState?.(verifySources ? SYNC_LABELS.verifying : SYNC_LABELS.checking)
    try {
      if(verifySources) await session.refresh(undefined,true,signal)
      else if(forceFull && !session.pollJournal) await session.refresh(undefined,false,signal)
      else if(session.pollJournal) await session.pollJournal(signal)
      else await session.refresh(undefined,false,signal)
      clearPoll(session)
      if(signal?.aborted || !timer || session.locked) return
      const active=ready()
      if(seen.get(session)!==session.revision) {
        seen.set(session,session.revision)
        if(session===active) changed()
        notifyTabs(session.id || session.vaultId)
      }
      if(session===active){
        status('')
        emitState?.(session.strictMode ? SYNC_LABELS.strictRequired : SYNC_LABELS.upToDate)
      }
    } catch(error) {
      if(signal?.aborted || error?.name==='AbortError' || !timer || session.locked) return
      const retry=failedPoll(session,error)
      if(session===ready()){
        status(retry?'Synchronisation interrompue. Nouvelle tentative automatique.':
          'Synchronisation suspendue. Vérifiez la connexion et les droits, puis choisissez Actualiser.')
        emitState?.(retry ? SYNC_LABELS.pending : SYNC_LABELS.strictRequired)
      }
    }
  }

  function poll(forceFull=false, verifySources=false, signal, explicit=false, explicitSession=null) {
    const session=explicitSession || ready()
    if(!session){
      if(forceFull || verifySources || explicit){
        deferred={session:explicitSession,verifySources:!!(deferred?.verifySources || verifySources)}
        status('Synchronisation différée pendant l’opération en cours.')
        emitState?.(SYNC_LABELS.deferred)
      }
      return Promise.resolve()
    }
    if(session.locked || session.revoked) return Promise.resolve()
    if(typeof document!=='undefined' && document.hidden && !forceFull && !verifySources && !explicit) return Promise.resolve()
    // Explicit user actions may probe once even after a permanent suspension (Audit D2).
    if(!explicit && !pollAllowed(session)) return Promise.resolve()

    const currentRun=inFlight.get(session)
    if(currentRun){
      // Coalesce concurrent requests into ONE trailing catch-up pass, preserving verifySources priority.
      currentRun.trailing={
        forceFull:!!(currentRun.trailing?.forceFull || forceFull),
        verifySources:!!(currentRun.trailing?.verifySources || verifySources),
        explicit:!!(currentRun.trailing?.explicit || explicit)
      }
      return currentRun.promise
    }
    if(deferred && (!deferred.session || deferred.session===session)) deferred=null
    const entry={verifySources,trailing:null,promise:null}
    entry.promise=(async()=>{
      try{
        await executePoll(session,forceFull,verifySources,signal)
        while(entry.trailing && !session.locked && !session.revoked && timer){
          const next=entry.trailing
          entry.trailing=null
          await executePoll(session,next.forceFull,next.verifySources,undefined)
        }
      }finally{
        if(inFlight.get(session)===entry) inFlight.delete(session)
      }
    })()
    inFlight.set(session,entry)
    return entry.promise
  }

  function replayDeferred(){
    if(!deferred) return
    const req=deferred
    const s=req.session || ready()
    if(!s || s.locked){ deferred=null; return }
    deferred=null
    return poll(true,req.verifySources,undefined,true,s)
  }

  function onOnline(){ void poll(false) }
  function onVisibility(){
    if(typeof document==='undefined' || !document.hidden){
      if(deferred) void replayDeferred()
      else void poll(false)
    }
  }

  function start(){
    if(timer) return
    if(typeof window!=='undefined'){
      window.addEventListener('online',onOnline)
      document.addEventListener('visibilitychange',onVisibility)
    }
    if(typeof BroadcastChannel==='function' && !channel){
      try{
        channel=new BroadcastChannel(channelName)
        channel.onmessage=ev=>{
          const data=ev?.data
          if(data?.type!=='invalidate' || data.source===instanceId) return
          const active=ready()
          const activeId=active?.id || active?.vaultId
          if(data.vaultId && activeId && data.vaultId!==activeId) return
          void poll(false)
        }
      }catch{ channel=undefined }
    }
    timer=setInterval(()=>{
      if(deferred) void replayDeferred()
      else void poll(false)
    },30000)
  }
  function stop(){
    clearInterval(timer)
    timer=undefined
    if(typeof window!=='undefined'){
      window.removeEventListener('online',onOnline)
      document.removeEventListener('visibilitychange',onVisibility)
    }
    if(channel){
      try { channel.close() } catch { /* ignore */ }
      channel=undefined
    }
  }
  start()
  if(typeof window!=='undefined'){
    window.addEventListener('pagehide',stop)
    window.addEventListener('pageshow',start)
  }
  const cleanup=()=>{
    stop()
    deferred=null
    if(typeof window!=='undefined'){
      window.removeEventListener('pagehide',stop)
      window.removeEventListener('pageshow',start)
    }
  }
  cleanup.syncNow=(session)=>poll(true,false,undefined,true,session||null)
  cleanup.verifyFullJournal=(signal,session)=>poll(true,true,signal,true,session||null)
  cleanup.onBatchGroup=(session)=>{
    const now=Date.now()
    if(now-lastBatchSync>=5000){
      lastBatchSync=now
      return poll(false,false,undefined,false,session||null)
    }
  }
  cleanup.onBatchComplete=(session)=>{
    lastBatchSync=Date.now()
    if(deferred) return replayDeferred()
    return poll(false,false,undefined,false,session||null)
  }
  cleanup.hasDeferred=()=>!!deferred
  cleanup.notifyLocalWrite=vaultId=>notifyTabs(vaultId)
  return cleanup
}
