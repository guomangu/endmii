import {pollAllowed,failedPoll,clearPoll} from './reconnect.js'

// Inventaire paginé, contrôle de l’enveloppe et échantillon tournant.
export function synchronize(ready, changed, status) {
  const running=new WeakSet()
  const seen=new WeakMap()
  let timer
  async function poll() {
    const session=ready()
    if(!session || session.locked || running.has(session) || document.hidden || !pollAllowed(session)) return
    running.add(session)
    try {
      if(session.pollJournal) await session.pollJournal()
      else await session.refresh()
      clearPoll(session)
      if(!timer || session!==ready() || session.locked) return
      if(seen.get(session)!==session.revision) {
        changed()
        seen.set(session,session.revision)
      }
      status('')
    } catch(error) {
      if(!timer || session.locked) return
      const retry=failedPoll(session,error)
      if(session===ready()) status(retry?'Synchronisation interrompue. Nouvelle tentative automatique.':
        'Synchronisation suspendue. Vérifiez la connexion et les droits, puis choisissez Actualiser.')
    } finally { running.delete(session) }
  }
  function start(){
    if(timer) return
    window.addEventListener('online',poll)
    document.addEventListener('visibilitychange',poll)
    timer=setInterval(poll,30000)
  }
  function stop(){
    clearInterval(timer)
    timer=undefined
    window.removeEventListener('online',poll)
    document.removeEventListener('visibilitychange',poll)
  }
  start()
  window.addEventListener('pagehide',stop)
  window.addEventListener('pageshow',start)
  return ()=>{
    stop()
    window.removeEventListener('pagehide',stop)
    window.removeEventListener('pageshow',start)
  }
}
