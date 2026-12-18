// Explicit, read-only spot check. No listing, publication or repair.
const block=4*1024**2
const deferred='Contrôle interrompu pour laisser la priorité à la lecture ou aux transferts. Relancez-le plus tard.'
let running=false
function occupied(){
  const page=globalThis.document
  return page?.querySelector('#transfer-list [data-state="running"]') ||
    Array.from(page?.querySelectorAll('audio,video') || []).some(player=>!player.paused && !player.ended)
}

export async function checkSample(session,{signal,report=()=>{}}={}){
  const summary={checked:0,total:0,bytes:0,skipped:''}
  const skip=message=>({...summary,skipped:message})
  const active=()=>{
    signal?.throwIfAborted()
    session.signal.throwIfAborted()
    if(session.locked || session.access!=='owner') throw new DOMException('Compte indisponible','AbortError')
  }
  active()
  if(running) return skip('Un contrôle est déjà en cours.')
  if(occupied()) return skip(deferred)
  const priority=new AbortController()
  const timeout=AbortSignal.timeout(45000)
  const stop=AbortSignal.any([signal,session.signal,priority.signal,timeout].filter(Boolean))
  const interrupt=()=>priority.abort()
  const page=globalThis.document
  page?.addEventListener('play',interrupt,true)
  running=true
  try{
    const entries=session.sampleEntries(8).slice(0,8)
    summary.total=entries.length
    if(!entries.length) return skip('Aucun fichier non vide à vérifier.')
    for(const entry of entries){
      active()
      if(occupied()) return skip(deferred)
      const index=Math.floor(Math.random()*Math.ceil(entry.size/block))
      report('Contrôle d’un bloc par fichier · '+(summary.checked+1)+' / '+summary.total)
      // Let UI events (including Cancel) run before the next network read.
      await new Promise(resolve=>setTimeout(resolve,0))
      active()
      stop.throwIfAborted()
      if(occupied()) return skip(deferred)
      const chunks=session.chunks(entry.id,index,{signal:stop,mediaRange:true})
      let bytes
      try{
        const result=await chunks.next()
        bytes=result.value
        active()
        stop.throwIfAborted()
        if(result.done || !(bytes instanceof Uint8Array) || bytes.length!==Math.min(block,entry.size-index*block))
          throw new Error('Bloc incomplet.')
        summary.bytes+=bytes.length
        summary.checked++
      }finally{
        if(bytes instanceof Uint8Array) bytes.fill(0)
        await chunks.return()
      }
    }
    active()
    stop.throwIfAborted()
    return summary
  }catch(error){
    active()
    if(priority.signal.aborted) return skip(deferred)
    if(timeout.aborted) return skip('Délai du contrôle atteint. Réessayez sur une connexion stable.')
    throw error
  }finally{
    running=false
    page?.removeEventListener('play',interrupt,true)
  }
}
