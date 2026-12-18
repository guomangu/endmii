// Stateless by design. Only the requesting window can resolve its own URL.
const scope=new URL(self.registration.scope).pathname
// Worker version 0.1.0-rc18. Never activate an update over a running player.
const supported=scope.length<=300 && /^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(scope) &&
  scope!=='/s/' && (self.location.protocol==='https:' || scope==='/portable/') && self.location.pathname===scope+'media-sw.js'
const documents=[scope,scope+'index.html']
const prefix=scope+'__media/'
self.addEventListener('install',event=>event.waitUntil(supported ? Promise.resolve() : Promise.reject(new Error('Invalid scope'))))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('message',event=>{
  if (event.data==='guuu-ping-v1') event.ports[0]?.postMessage('guuu-ready-v1')
})

const base = {
  'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'
}
const failure = (status,extra) => new Response(null,{status,headers:{...base,...extra}})

function range(header,size) {
  if (header===null) return [0,size-1]
  const match=/^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match) return null
  if (!match[1]) {
    const suffix=Number(match[2])
    return suffix>0 ? [Math.max(0,size-suffix),size-1] : null
  }
  const start=Number(match[1]),end=match[2]?Math.min(Number(match[2]),size-1):size-1
  return start<=end && start<size ? [start,end] : null
}

async function respond(event,token) {
  const {request}=event
  if (!token || !event.clientId || !['GET','HEAD'].includes(request.method) ||
      !['','audio','video'].includes(request.destination)) return failure(403)
  const client=await self.clients.get(event.clientId)
  if (client?.type!=='window') return failure(403)
  const source=new URL(client.url)
  if (source.origin!==self.location.origin || !documents.includes(source.pathname)) return failure(403)
  const {port1:port,port2}=new MessageChannel()
  let done=false, timer, pending, body
  function stop() {
    if (done) return
    done=true
    clearTimeout(timer)
    request.signal.removeEventListener('abort',abort)
    port.postMessage(null)
    port.close()
    pending?.(null)
    pending=null
  }
  function abort() {
    if (!done) body?.error(new Error('Media unavailable'))
    stop()
  }
  function receive(timeout) {
    if (done) return Promise.resolve(null)
    return new Promise(resolve=>{
      pending=resolve
      timer=setTimeout(abort,timeout)
    })
  }
  port.onmessageerror=abort
  port.onmessage=event=>{
    if (!pending || !event.data) return abort()
    clearTimeout(timer)
    const resolve=pending
    pending=null
    resolve(event.data)
  }
  request.signal.addEventListener('abort',abort,{once:true})
  if (request.signal.aborted) {stop();return failure(403)}
  client.postMessage({type:'guuu-range-v1',token},[port2])
  const meta=await receive(2000)
  if (!meta || !Number.isSafeInteger(meta.size) || meta.size<=0 ||
      !/^(?:audio|video)\/[a-z0-9.+-]+$/i.test(meta.mime)) {
    stop()
    return failure(404)
  }
  const header=request.headers.get('range')
  const bounds=range(header,meta.size)
  if (!bounds) {
    stop()
    return failure(416,{'Content-Range':'bytes */'+meta.size})
  }
  const [start,end]=bounds
  const headers={...base,'Content-Type':meta.mime,'Content-Length':String(end-start+1)}
  if (header!==null) headers['Content-Range']='bytes '+start+'-'+end+'/'+meta.size
  const init={status:header===null?200:206,headers}
  if (request.method==='HEAD') {stop();return new Response(null,init)}
  let offset=start
  const part=4*1024**2
  return new Response(new ReadableStream({
    start(controller){body=controller},
    async pull(controller) {
      const length=Math.min(end-offset+1,part-offset%part,256*1024)
      port.postMessage({offset,length})
      const data=await receive(120000)
      if (done) return
      if (!(data instanceof Uint8Array) || data.length!==length) return abort()
      controller.enqueue(data)
      offset+=length
      if (offset>end) {controller.close();stop()}
    },
    cancel:stop
  },{highWaterMark:0}),init)
}

self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url)
  if (url.origin===self.location.origin && event.request.mode==='navigate' &&
      documents.includes(url.pathname) && !self.navigator.onLine) {
    // No CacheStorage and no network capability in this worker.
    event.respondWith(new Response(`<!doctype html><html lang="fr"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>GUUU · Hors connexion</title><main><h1>GUUU · Hors connexion</h1>
      <p>Reconnectez votre appareil pour ouvrir le Drive.</p>
      <a href="./">Réessayer</a></main></html>`,{headers:{
        'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}))
    return
  }
  if (url.origin!==self.location.origin || !url.pathname.startsWith(prefix)) return
  const token=!url.search && /^([0-9a-f]{64})$/.exec(url.pathname.slice(prefix.length))?.[1]
  event.respondWith(respond(event,token).catch(()=>failure(404)))
})
