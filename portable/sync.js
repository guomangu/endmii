import {pollAllowed,failedPoll,clearPoll} from './reconnect.js'

export const SYNC_LABELS={
  upToDate:'À jour',
  checking:'Vérification en cours',
  pending:'Modifications en attente',
  strictRequired:'Contrôle complet requis',
  offline:'Hors ligne — vérification impossible'
}

// Inventaire paginé, contrôle de l’enveloppe, coordination inter-onglets et échantillon tournant.
export function synchronize(ready, changed, status, options={}) {
  const running=new WeakSet()
  const seen=new WeakMap()
  let timer, channel
  const emitState=options.onState
  const channelName='guuu-sync-v1'

  function notifyTabs(vaultId){
    if(!channel || !vaultId) return
    // Inter-tab messages carry only an opaque vault identifier — never secrets or file names.
    try { channel.postMessage({type:'invalidate',vaultId}) } catch { /* ignore */ }
  }

  async function poll(forceFull=false) {
    const session=ready()
    if(!session || session.locked || running.has(session) || (typeof document!=='undefined' && document.hidden && !forceFull) || !pollAllowed(session)) return
    if(typeof navigator!=='undefined' && navigator.onLine===false){
      emitState?.(SYNC_LABELS.offline)
      return
    }
    running.add(session)
    emitState?.(SYNC_LABELS.checking)
    try {
      if(forceFull || !session.pollJournal) await session.refresh()
      else await session.pollJournal()
      clearPoll(session)
      if(!timer || session!==ready() || session.locked) return
      if(seen.get(session)!==session.revision) {
        changed()
        seen.set(session,session.revision)
        notifyTabs(session.id || session.vaultId)
      }
      status('')
      emitState?.(session.strictMode ? SYNC_LABELS.strictRequired : SYNC_LABELS.upToDate)
    } catch(error) {
      if(!timer || session.locked) return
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
  cleanup.syncNow=()=>poll(false)
  cleanup.verifyFullJournal=()=>poll(true)
  cleanup.notifyLocalWrite=vaultId=>notifyTabs(vaultId)
  return cleanup
}
