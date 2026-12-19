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
export function synchronize(ready, changed, status, options={}) {
  const running=new WeakSet()
  const seen=new WeakMap()
  let timer, channel, lastBatchSync=0, deferredManual=false
  const emitState=options.onState
  const channelName='guuu-sync-v1'

  function notifyTabs(vaultId){
    if(!channel || !vaultId) return
    // Inter-tab messages carry only an opaque vault identifier — never secrets or file names.
    try { channel.postMessage({type:'invalidate',vaultId}) } catch { /* ignore */ }
  }

  async function poll(forceFull=false, verifySources=false, signal) {
    const session=ready()
    if(!session){
      if(forceFull || verifySources){
        deferredManual=true
        status('Synchronisation différée pendant l’opération en cours.')
        emitState?.(SYNC_LABELS.deferred)
      }
      return
    }
    if(session.locked || running.has(session) || (typeof document!=='undefined' && document.hidden && !forceFull && !verifySources) || !pollAllowed(session)) return
    if(typeof navigator!=='undefined' && navigator.onLine===false){
      emitState?.(SYNC_LABELS.offline)
      return
    }
    deferredManual=false
    running.add(session)
    emitState?.(verifySources ? SYNC_LABELS.verifying : SYNC_LABELS.checking)
    try {
      if(verifySources) await session.refresh(undefined,true,signal)
      else if(forceFull || !session.pollJournal) await session.refresh(undefined,false,signal)
      else await session.pollJournal()
      clearPoll(session)
      if(signal?.aborted || !timer || session!==ready() || session.locked) return
      if(seen.get(session)!==session.revision) {
        changed()
        seen.set(session,session.revision)
        notifyTabs(session.id || session.vaultId)
      }
      status('')
      emitState?.(session.strictMode ? SYNC_LABELS.strictRequired : SYNC_LABELS.upToDate)
    } catch(error) {
      if(signal?.aborted || error?.name==='AbortError' || !timer || session.locked) return
      const retry=failedPoll(session,error)
      if(session===ready()){
        status(retry?'Synchronisation interrompue. Nouvelle tentative automatique.':
          'Synchronisation suspendue. Vérifiez la connexion et les droits, puis choisissez Actualiser.')
        emitState?.(retry ? SYNC_LABELS.pending : SYNC_LABELS.strictRequired)
      }
    } finally { running.delete(session) }
  }

  function onOnline(){ poll(false) }
  function onVisibility(){ if(typeof document==='undefined' || !document.hidden) poll(false) }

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
          if(ev?.data?.type==='invalidate') poll(false)
        }
      }catch{ channel=undefined }
    }
    timer=setInterval(()=>poll(false),30000)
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
    if(typeof window!=='undefined'){
      window.removeEventListener('pagehide',stop)
      window.removeEventListener('pageshow',start)
    }
  }
  cleanup.syncNow=()=>poll(true,false)
  cleanup.verifyFullJournal=(signal)=>poll(true,true,signal)
  cleanup.onBatchGroup=()=>{
    const now=Date.now()
    if(now-lastBatchSync>=5000){
      lastBatchSync=now
      return poll(false,false)
    }
  }
  cleanup.onBatchComplete=()=>{
    lastBatchSync=Date.now()
    return poll(false,false)
  }
  cleanup.hasDeferred=()=>deferredManual
  cleanup.notifyLocalWrite=vaultId=>notifyTabs(vaultId)
  return cleanup
}
