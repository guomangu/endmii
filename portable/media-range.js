// The key, account and encrypted storage client never leave this document.
// One short-lived channel per HTTP request. No persistent token registry.
import {bufferedChunks} from './play-queue.js'
const PART = 4 * 1024 ** 2
const scope = new URL('./',import.meta.url).pathname
const routes = new Map()
const script = new URL('./media-sw.js', import.meta.url).href
let connecting

function incoming(event) {
  if (event.source?.scriptURL !== script || event.data?.type !== 'guuu-range-v1' ||
      event.ports.length !== 1) return
  const port = event.ports[0]
  const attach = routes.get(event.data.token)
  if (attach) attach(port)
  else {
    port.postMessage(null)
    port.close()
  }
}

export function webScope(path) {
  return path.length<=300 && /^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(path)
}
function notice(message){
  const node=document.getElementById('worker-status')
  if(node) node.textContent=message
  return false
}
const foreign='Un autre service worker couvre cette adresse. Lecture par plages désactivée. Utilisez une origine dédiée à GUUU.'
async function connect() {
  const workers = navigator.serviceWorker
  // Leave other applications' registrations untouched.
  if (!workers || !isSecureContext || window!==window.top ||
      !webScope(scope) || ![scope,scope+'index.html'].includes(location.pathname) ||
      script!==location.origin+scope+'media-sw.js' || (scope!=='/portable/' && location.protocol!=='https:')) return false
  if (workers.controller && workers.controller.scriptURL !== script) return notice(foreign)
  // A root install needs a dedicated origin. Never replace a foreign
  // registration, even when it is waiting or the page has no controller yet.
  const registrations=await workers.getRegistrations()
  for (const registration of registrations) {
    if (!location.href.startsWith(registration.scope) && !registration.scope.startsWith(location.origin+scope)) continue
    const known=registration.scope===location.origin+scope ||
      (scope==='/' && registration.scope===location.origin+'/portable/')
    const owners=[registration.active,registration.waiting,registration.installing].filter(Boolean)
    if (!known || !owners.length || owners.some(w=>w.scriptURL!==registration.scope+'media-sw.js')) return notice(foreign)
  }
  const registration=await workers.register(script, {scope,updateViaCache:'none'})
  if(registration.waiting || (registration.installing && registration.active))
    notice('Mise à jour en attente. Terminez les lectures et transferts, puis fermez les fenêtres GUUU avant de rouvrir le Drive.')
  return new Promise(resolve => {
    const {port1,port2} = new MessageChannel()
    let sent = false
    const finish = ok => {
      clearTimeout(timer)
      workers.removeEventListener('controllerchange', probe)
      port1.close()
      resolve(ok)
    }
    const timer = setTimeout(()=>finish(false),3000)
    function probe() {
      if (sent || !workers.controller) return
      if (workers.controller.scriptURL !== script) return finish(false)
      sent = true
      port1.onmessage = event => finish(event.data === 'guuu-ready-v1')
      try { workers.controller.postMessage('guuu-ping-v1',[port2]) }
      catch { finish(false) }
    }
    workers.addEventListener('controllerchange',probe)
    probe()
  })
}

export async function available() {
  if (!connecting) {
    connecting = new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),5000)
      connect().then(resolve,()=>resolve(false)).finally(()=>clearTimeout(timer))
    }).finally(()=>{ connecting=undefined })
  }
  return connecting
}

// Only fixed codes cross the UI boundary, never signed URLs or storage text.
export function rangeFailure(error){
  if(['denied','missing','integrity','network','expired','revoked'].includes(error?.code))return error.code
  if(error?.status===401 || error?.status===403)return 'denied'
  if(error?.status===404)return 'missing'
  return Number.isInteger(error?.status)?'network':'integrity'
}

export async function openRange(session,entry,mime,signal,prefix=new Map(),patch,onState) {
  const {size,id}=entry
  if (!Number.isSafeInteger(size) || size<=0 || size>2*1024**4 ||
      !/^(?:audio|video)\/[a-z0-9.+-]+$/i.test(mime) ||
      signal?.aborted || session.locked || !(await available()) ||
      signal?.aborted || session.signal?.aborted || session.locked) return null
  const grant=session.fileSignal?.(id)
  grant?.throwIfAborted()
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
  const cache = new Map(), streams = new Set(), waiting = new Set()
  let closed = false
  function state(code){
    if(closed || signal?.aborted)return
    try{onState?.(code)}catch{}
  }
  function ended(){
    if(grant?.aborted)state('denied')
    else if(session.revoked)state(session.access==='owner'?'denied':'revoked')
    else if(session.expires<=Date.now())state('expired')
    close()
  }

  function evict(index) {
    const slot = cache.get(index)
    if (!slot) return
    cache.delete(index)
    slot.abort.abort()
    slot.bytes?.fill(0)
  }

  function startSlot(index,isPrefetch=false) {
    if (cache.size>=4) {
      const idle = [...cache].find(([,candidate])=>!candidate.readers.size)
      if (!idle) {
        if (isPrefetch) return null
        throw new Error('Busy')
      }
      evict(idle[0])
    }
    const abort = new AbortController()
    const slot = {abort,readers:new Set()}
    slot.ready = (async()=>{
      let retrying=false
      const control={signal:abort.signal,mediaRange:true,onState(){
        if(!abort.signal.aborted && !retrying){
          retrying=true
          state('retrying')
        }
      }}
      for await (const bytes of bufferedChunks(session,id,index,control,prefix,size)) {
        if (abort.signal.aborted || !(bytes instanceof Uint8Array) ||
            bytes.length!==Math.min(PART,size-index*PART)) throw new Error('Invalid block')
        slot.bytes = bytes
        if(retrying && !session.locked)state('resumed')
        return
      }
      throw Object.assign(new Error('Missing block'),{code:'missing'})
    })().catch(error=>{
      if (isPrefetch && !slot.readers.size) {
        if (cache.get(index)===slot) evict(index)
        return
      }
      if(!closed && !abort.signal.aborted){
        state(rangeFailure(error))
        close()
      }
      throw error
    })
    cache.set(index,slot)
    return slot
  }

  async function block(index,reader) {
    let slot = cache.get(index)
    if (!slot) slot = startSlot(index,false)
    cache.delete(index)
    cache.set(index,slot)
    // Prefetch the next 4 MiB block in parallel to eliminate stalls at block boundaries (MP4, AVI, WebM, MOV).
    if (!closed && (index+1)*PART<size && !cache.has(index+1)) startSlot(index+1,true)
    slot.readers.add(reader)
    const release = () => {
      slot.readers.delete(reader)
      if (!slot.readers.size && !slot.bytes && cache.get(index)===slot) evict(index)
    }
    reader.addEventListener('abort',release,{once:true})
    try {
      await slot.ready
      reader.throwIfAborted()
      slot.abort.signal.throwIfAborted()
      return slot.bytes
    } finally {
      reader.removeEventListener('abort',release)
      release()
    }
  }

  function attach(port) {
    let busy = false
    const reading = new AbortController()
    function cancel() {
      if (reading.signal.aborted) return
      streams.delete(cancel)
      waiting.delete(cancel)
      reading.abort()
      port.postMessage(null)
      port.close()
    }
    // HEAD and rejected HTTP ranges never evict a live media request.
    // The slot is acquired only on the first downstream pull.
    if (waiting.size>=4) waiting.values().next().value()
    waiting.add(cancel)
    let attached=false
    port.onmessageerror = cancel
    port.onmessage = async event => {
      const {offset,length}=event.data || {}
      if (busy || closed || !Number.isSafeInteger(offset) || offset<0 ||
          !Number.isInteger(length) || length<=0 || length>256*1024 ||
          offset+length>size || offset%PART+length>PART) return cancel()
      if (!attached) {
        if (streams.size>=2) streams.values().next().value()
        waiting.delete(cancel)
        streams.add(cancel)
        attached=true
      }
      busy = true
      try {
        const bytes=await block(Math.floor(offset/PART),reading.signal)
        if (session.locked || session.signal?.aborted) return ended()
        if (!reading.signal.aborted && !closed) {
          const start=offset%PART
          const raw=bytes.subarray(start,start+length)
          const data=new Uint8Array(patch ? patch(raw,offset) : raw)
          if(data.length!==length) return cancel()
          port.postMessage(data,[data.buffer])
        }
      } catch { cancel() }
      finally { busy=false }
    }
    port.postMessage({size,mime})
  }

  function close() {
    if (closed) return
    closed=true
    routes.delete(token)
    for (const cancel of waiting) cancel()
    for (const cancel of streams) cancel()
    for (const index of cache.keys()) evict(index)
    signal?.removeEventListener('abort',close)
    grant?.removeEventListener('abort',ended)
    session.signal?.removeEventListener('abort',ended)
    window.removeEventListener('pagehide',close)
    // Keep the stateless reject handler for stale URLs after lock.
  }
  routes.set(token,attach)
  navigator.serviceWorker.addEventListener('message',incoming)
  signal?.addEventListener('abort',close,{once:true})
  grant?.addEventListener('abort',ended,{once:true})
  session.signal?.addEventListener('abort',ended,{once:true})
  window.addEventListener('pagehide',close,{once:true})
  return {url:location.origin+scope+'__media/'+token,close}
}
