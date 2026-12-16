// LIST reste paginé. Le moteur ne télécharge que les événements inconnus.
export function synchronize(ready, changed, status) {
  const running=new WeakSet()
  const seen=new WeakMap()
  async function poll() {
    const session=ready()
    if(!session || session.locked || running.has(session) || document.hidden) return
    running.add(session)
    try {
      await session.refresh()
      if(session!==ready() || session.locked) return
      if(seen.get(session)!==session.revision) {
        changed()
        seen.set(session,session.revision)
      }
      status('')
    } catch {
      if(session===ready() && !session.locked) status('Synchronisation interrompue. Nouvelle tentative automatique.')
    } finally { running.delete(session) }
  }
  window.addEventListener('online',poll)
  document.addEventListener('visibilitychange',poll)
  setInterval(poll,30000)
}
