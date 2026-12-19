import {pause,retryDelay} from './s3.js'

// A manual refresh can resume a polling loop stopped by a permanent error.
// Wall-clock jumps cannot extend the attempt counter or the monotonic delays.
const failures=new WeakMap()
export function pollAllowed(session){
  const state=failures.get(session)
  return !state || performance.now()>=state.next
}
export function failedPoll(session,error){
  const attempt=failures.get(session)?.attempt??0
  const retry=retryDelay(error?.status,attempt,error?.hint)!==null
  failures.set(session,{attempt:attempt+1,next:retry?performance.now()+30000*2**attempt:Infinity})
  return retry
}
export function clearPoll(session){failures.delete(session)}

export async function reconnect(session,{signal,report=()=>{},verifySources=true}={}){
  const signals=[session.signal,signal].filter(Boolean)
  const stop=signals.length>1?AbortSignal.any(signals):signals[0]
  const active=()=>{
    stop?.throwIfAborted()
    if(session.locked) throw new DOMException('Compte fermé','AbortError')
  }
  for(let attempt=0;;attempt++){
    active()
    try{
      const result=!verifySources && typeof session.pollJournal==='function'
        ? await session.pollJournal(stop)
        : await session.refresh(message=>{active();report(message);active()},true,stop)
      active()
      clearPoll(session)
      return result
    }catch(error){
      if(session.revoked) throw error
      active()
      const delay=retryDelay(error?.status,attempt,error?.hint)
      if(delay===null){
        failures.set(session,{attempt:3,next:Infinity})
        throw error
      }
      const wait=Math.max(delay,1000*2**attempt)
      report('Connexion interrompue. Nouvelle tentative dans '+Math.ceil(wait/1000)+' s.')
      await pause(wait,stop)
    }
  }
}
