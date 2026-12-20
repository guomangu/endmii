// Unified Cast, DLNA & AirPlay Coordinator (Spécification 07).
// Separates source classification, multi-protocol discovery, receiver grouping,
// automatic route selection with bounded fallback, and revocable E2EE relay leases.

export const PROTOCOLS=['cast','dlna','airplay']
const PROTOCOL_MAP={Cast:'cast',DLNA:'dlna',AirPlay:'airplay',cast:'cast',dlna:'dlna',airplay:'airplay'}
const VALID_STATES=new Set(['ok','network','missing','timeout','incompatible','failed','denied','unavailable'])

// Explicitly normalize and validate a native Rust batch discovery payload (Lot B / F05).
// Throws a contract-error on malformed schema instead of silently returning empty success.
export function normalizeNativeBatch(raw,{now=Date.now,ttlMs=180000}={}){
  if(!raw || typeof raw!=='object' || !Array.isArray(raw.devices) || !raw.states || typeof raw.states!=='object'){
    throw Object.assign(new Error('Réponse de découverte native invalide.'),{code:'contract-error'})
  }
  const engineStates={cast:'unavailable',dlna:'unavailable',airplay:'unavailable'}
  for(const [rustKey,jsKey] of [['Cast','cast'],['DLNA','dlna'],['AirPlay','airplay']]){
    const val=raw.states[rustKey] ?? raw.states[jsKey]
    if(typeof val!=='string' || !VALID_STATES.has(val)){
      throw Object.assign(new Error('État de protocole natif invalide.'),{code:'contract-error'})
    }
    engineStates[jsKey]=val
  }
  const expiresAt=now()+ttlMs
  const routes=[]
  let rejected=0
  for(const item of raw.devices){
    const proto=PROTOCOL_MAP[item?.protocol]
    if(!item || typeof item.id!=='string' || !item.id || typeof item.name!=='string' || !item.name.trim() || !proto){
      rejected++
      continue
    }
    routes.push({
      routeId:item.id,
      label:item.name.trim(),
      protocol:proto,
      transport:'embedded',
      capabilities:{audio:'unknown',video:'unknown',image:'unknown',pause:'unknown',seek:'unknown',volume:'unknown',stop:'unknown'},
      pairing:'unknown',
      expiresAt
    })
  }
  return {
    routes,
    engineStates,
    counts:{received:raw.devices.length,rejected,translated:routes.length}
  }
}

// Adapter wrapping the Fedora Drive native WebKitGTK bridge (window.guuuCast).
export function createNativeCastAdapter(bridge=globalThis.guuuCast){
  if(typeof bridge!=='function') return null
  let current
  function revoke(id){
    if(current?.id!==id || !current) return
    const {controller,signal,abort}=current
    current=null
    signal.removeEventListener('abort',abort)
    controller.abort()
    globalThis.guuuCastReader(id,null)
  }
  return {
    native:true,
    async capabilities(){
      return bridge('capabilities',{})
    },
    async discoverBatch(protocols,{seconds=3}={}){
      void protocols
      return bridge('discover',{seconds})
    },
    async start(route,{mediaDescriptor:media,token:id,signal}){
      if(typeof media.readRange!=='function' || !Number.isSafeInteger(media.size) || media.size<=0 ||
        !['video/mp4','audio/mp4','audio/mpeg'].includes(media.mime)) throw new Error('Format ou taille incompatible.')
      if(typeof globalThis.guuuCastReader!=='function') throw new Error('Mettez à jour le pont de diffusion.')
      signal.throwIfAborted()
      const controller=new AbortController()
      const abort=()=>revoke(id)
      current={id,controller,signal,abort}
      signal.addEventListener('abort',abort,{once:true})
      try{
        globalThis.guuuCastReader(id,async(offset,length)=>{
          controller.signal.throwIfAborted()
          if(!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(length) ||
            length<=0 || length>256*1024 || offset>media.size-length) throw new RangeError('Plage invalide.')
          const bytes=await media.readRange(offset,length,controller.signal)
          controller.signal.throwIfAborted()
          if(!(bytes instanceof Uint8Array) || bytes.length!==length) throw new Error('Plage incomplète.')
          return bytes
        })
        const result=await bridge('start',{route,id,mime:media.mime,size:media.size,consent:true})
        return {...result,sessionId:id}
      }catch(error){
        revoke(id)
        await bridge('stop',{id}).catch(()=>{})
        throw error
      }
    },
    control(id,action,value){ return bridge('control',{id,action,value}) },
    async stop(id){
      revoke(id)
      return bridge('stop',{id})
    }
  }
}

export function classifyCastSource(src){
  if(!src || typeof src!=='string') return {compatible:false,kind:'none',reason:'Aucune source média active.'}
  if(src.startsWith('blob:')){
    return {
      compatible:false,
      kind:'blob',
      reason:'Source locale chiffrée (Blob) : nécessite le relais local autorisé ou « Diffuser l’onglet ».'
    }
  }
  try{
    const url=new URL(src,typeof location!=='undefined'?location.href:'https://local.invalid/')
    if(/(?:^|\/)__media\//.test(url.pathname) || url.pathname.includes('/guuu-media/') || url.pathname.includes('media-sw')){
      return {
        compatible:false,
        kind:'service-worker',
        reason:'Source locale déchiffrée par le service worker : nécessite le relais local autorisé ou « Diffuser l’onglet ».'
      }
    }
    if(url.hostname==='127.0.0.1' || url.hostname==='localhost' || url.hostname==='[::1]'){
      return {
        compatible:false,
        kind:'loopback',
        reason:'Source limitée à cet appareil (127.0.0.1) : le récepteur ne peut pas joindre cette adresse directement.'
      }
    }
    if(url.protocol==='https:' || url.protocol==='http:'){
      return {compatible:true,kind:'network',reason:'Source réseau adressable.'}
    }
  }catch{ /* fall through */ }
  return {compatible:false,kind:'unknown',reason:'Protocole source non compatible avec la lecture distante.'}
}

export function diagnoseCastCapabilities(player){
  const src=player?.currentSrc || player?.src || ''
  const source=classifyCastSource(src)
  const hasRemoteApi=!!(player?.remote && typeof player.remote.prompt==='function' && !player.disableRemotePlayback)
  const state=hasRemoteApi ? (player.remote.state || 'disconnected') : 'unavailable'
  return {
    hasRemoteApi,
    state,
    source,
    canNativePrompt:hasRemoteApi && source.compatible,
    tabCastFallback:!hasRemoteApi || !source.compatible
  }
}

// Revocable, optionally time-limited local relay lease for E2EE media casting.
// Requires explicit user consent before any unencrypted LAN transport.
export function createRelayLease({mediaId, routeId='', sessionId='', ttlMs=Infinity, consentGiven=false, now=Date.now}){
  if(!consentGiven){
    throw Object.assign(new Error('Accord explicite requis avant toute diffusion sur le réseau local.'),{code:'consent-required'})
  }
  const bytes=new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const token=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  const expiresAt=now()+ttlMs
  let revoked=false
  return {
    mediaId,
    routeId,
    sessionId,
    token,
    expiresAt,
    isValid(candidateToken,candidateMediaId,at=now()){
      return !revoked && at<expiresAt && candidateToken===token && candidateMediaId===mediaId
    },
    revoke(){ revoked=true }
  }
}

// Convert normalized 0..1 volume to Rust 0..100 integer scale once.
export function volumeToPercent(v){
  if(typeof v!=='number' || !Number.isFinite(v)) throw new RangeError('Volume invalide.')
  return Math.round(Math.min(1,Math.max(0,v))*100)
}

// Group discovered routes into stable Receivers.
// Never merges by IP or name alone — requires confirmed physicalId or explicit user link.
export function groupReceivers(routes, {userLinks=new Map(), existingOrder=[]}={}){
  const byDevice=new Map()
  for(const route of routes){
    if(!route?.routeId || !PROTOCOLS.includes(route.protocol)) continue
    const linked=userLinks.get(route.routeId)
    const deviceId=linked || route.physicalId || ('route:'+route.routeId)
    let rec=byDevice.get(deviceId)
    if(!rec){
      rec={deviceId,label:route.label || 'Appareil sans nom',routes:[]}
      byDevice.set(deviceId,rec)
    }
    if(!rec.routes.some(r=>r.routeId===route.routeId)){
      rec.routes.push(route)
    }
  }
  // Preserve existing row order during selection to avoid stealing focus.
  const orderIndex=new Map(existingOrder.map((id,i)=>[id,i]))
  return [...byDevice.values()].sort((a,b)=>{
    const ia=orderIndex.has(a.deviceId)?orderIndex.get(a.deviceId):Infinity
    const ib=orderIndex.has(b.deviceId)?orderIndex.get(b.deviceId):Infinity
    if(ia!==ib) return ia-ib
    return a.label.localeCompare(b.label)
  })
}

export function isRouteAdmissible(route, mediaDescriptor, now=Date.now()){
  if(!route || (route.expiresAt && route.expiresAt<=now)) return {ok:false,reason:'expired'}
  const kind=mediaDescriptor?.kind || 'video' // 'video' | 'audio' | 'image'
  const cap=route.capabilities?.[kind]
  if(cap==='no') return {ok:false,reason:kind==='video'?'audio-only':'unsupported-media'}
  return {ok:true,reason:'ok'}
}

export function selectRoutesForMedia(receiver, mediaDescriptor, {forcedProtocol=null, now=Date.now()}={}){
  const candidates=[]
  for(const route of receiver?.routes || []){
    if(forcedProtocol && route.protocol!==forcedProtocol) continue
    const check=isRouteAdmissible(route,mediaDescriptor,now)
    if(check.ok) candidates.push(route)
  }
  return candidates
}

// Unified Cast Coordinator managing discovery, route fallback, diagnostics, and active sessions.
export function createCastCoordinator({adapter=null, now=Date.now}={}){
  let activeScanId=0
  let activeSession=null
  const engineStates={cast:'unavailable',dlna:'unavailable',airplay:'unavailable'}
  const discoveredRoutes=new Map()
  const userLinks=new Map()
  let lastOrder=[]
  const diag={bridgeAvailable:!!adapter,batchCalls:0,received:0,rejected:0,translated:0,displayed:0,lastScanMs:0,lastError:''}

  async function capabilities(){
    if(!adapter?.capabilities){
      return {
        embedded:false,
        protocols:{cast:'unavailable',dlna:'unavailable',airplay:'unavailable'},
        systemPicker:typeof HTMLMediaElement!=='undefined' && 'remote' in HTMLMediaElement.prototype
      }
    }
    return adapter.capabilities()
  }

  async function discover(protocols=PROTOCOLS, signal){
    const scanId=++activeScanId
    const started=now()
    discoveredRoutes.clear()
    diag.lastError=''
    for(const p of PROTOCOLS) engineStates[p]=protocols.includes(p)?'searching':'unavailable'
    if(!adapter || (!adapter.discoverBatch && !adapter.discover)){
      for(const p of protocols) engineStates[p]='unavailable'
      diag.displayed=0
      diag.lastScanMs=Math.max(0,now()-started)
      return {scanId,cancelled:false,receivers:[],engineStates:{...engineStates},diagnostics:getDiagnostics()}
    }
    if(adapter.discoverBatch){
      diag.batchCalls++
      try{
        const raw=await adapter.discoverBatch(protocols,{scanId,signal})
        if(scanId!==activeScanId || signal?.aborted){
          return {scanId,cancelled:true,receivers:[],engineStates:{...engineStates},diagnostics:getDiagnostics()}
        }
        const normalized=normalizeNativeBatch(raw,{now})
        diag.received=normalized.counts.received
        diag.rejected=normalized.counts.rejected
        diag.translated=normalized.counts.translated
        for(const p of PROTOCOLS) engineStates[p]=normalized.engineStates[p]
        for(const route of normalized.routes){
          if(protocols.includes(route.protocol)) discoveredRoutes.set(route.routeId,route)
        }
      }catch(err){
        if(scanId!==activeScanId || signal?.aborted){
          return {scanId,cancelled:true,receivers:[],engineStates:{...engineStates},diagnostics:getDiagnostics()}
        }
        diag.lastError=err?.code || 'failed'
        for(const p of protocols) engineStates[p]=err?.code || 'failed'
      }
    }else{
      await Promise.allSettled(protocols.map(async proto=>{
        try{
          const res=await adapter.discover(proto,{scanId,signal})
          if(scanId!==activeScanId || signal?.aborted) return
          engineStates[proto]=res?.status || 'ok'
          for(const route of res?.routes || []){
            discoveredRoutes.set(route.routeId,route)
          }
        }catch(err){
          if(scanId!==activeScanId || signal?.aborted) return
          engineStates[proto]=err?.code || 'error'
        }
      }))
      if(scanId!==activeScanId || signal?.aborted){
        return {scanId,cancelled:true,receivers:[],engineStates:{...engineStates},diagnostics:getDiagnostics()}
      }
      diag.received=discoveredRoutes.size
      diag.translated=discoveredRoutes.size
      diag.rejected=0
    }
    const receivers=groupReceivers([...discoveredRoutes.values()],{userLinks,existingOrder:lastOrder})
    lastOrder=receivers.map(r=>r.deviceId)
    diag.displayed=receivers.length
    diag.lastScanMs=Math.max(0,now()-started)
    return {scanId,cancelled:false,receivers,engineStates:{...engineStates},diagnostics:getDiagnostics()}
  }

  function getDiagnostics(){
    return {...diag,engineStates:{...engineStates}}
  }

  function cancelDiscovery(){ activeScanId++ }

  function linkRoutes(routeIdA, routeIdB, groupId='user:'+routeIdA){
    userLinks.set(routeIdA,groupId)
    userLinks.set(routeIdB,groupId)
  }
  function unlinkRoute(routeId){ userLinks.delete(routeId) }

  let queue=Promise.resolve(), generation=0, pending, timer
  function startSession(options){
    const epoch=generation
    const result=queue.then(async()=>{
      if(epoch!==generation) throw Object.assign(new Error('Diffusion annulée.'),{code:'cancelled'})
      pending=new AbortController()
      try{return await begin(options,pending.signal)}finally{pending=null}
    })
    queue=result.catch(()=>{})
    return result
  }

  async function begin({receiver, mediaDescriptor, mediaId, consentGiven=false, forcedProtocol=null, ttlMs=Infinity},signal){
    const routes=selectRoutesForMedia(receiver,mediaDescriptor,{forcedProtocol,now:now()})
    if(!routes.length){
      throw Object.assign(new Error('Aucune route compatible disponible pour ce média.'),{code:'no-compatible-route'})
    }
    if(!consentGiven) throw Object.assign(new Error('Accord requis.'),{code:'consent-required'})
    await closeActive()
    signal.throwIfAborted()
    let lastError=null
    for(const route of routes){
      const lease=createRelayLease({mediaId,routeId:route.routeId,consentGiven,ttlMs,now})
      try{
        if(!adapter?.start) throw Object.assign(new Error('Moteur de diffusion indisponible.'),{code:'unavailable'})
        const remote=await adapter.start(route.routeId,{mediaId,mediaDescriptor,token:lease.token,expiresAt:lease.expiresAt,signal})
        if(signal.aborted || now()>=lease.expiresAt){
          await adapter.stop?.(remote?.sessionId)
          throw Object.assign(new Error('Diffusion annulée.'),{code:'cancelled'})
        }
        // Never declare 'playing' on an empty or unconfirmed response (F08 / V2-07).
        const state=remote?.confirmed===true || remote?.state==='playing' ? 'playing'
          : remote?.state==='loading' ? 'loading'
          : 'command-sent'
        activeSession={
          sessionId:remote?.sessionId || ('sess-'+lease.token.slice(0,12)),
          route,
          receiver,
          lease,
          state
        }
        if(Number.isFinite(lease.expiresAt)){
          timer=setTimeout(()=>stopSession(),Math.max(0,lease.expiresAt-now()))
          timer.unref?.()
        }
        return activeSession
      }catch(err){
        lease.revoke()
        lastError=err
        // Never bypass PIN refusal, user cancellation, or forced protocol choice (U05).
        if(signal.aborted || ['pin-refused','cancelled','consent-required'].includes(err?.code) || forcedProtocol) throw err
      }
    }
    throw lastError || new Error('Connexion au récepteur impossible.')
  }

  async function control(sessionId, action, value){
    if(!activeSession || activeSession.sessionId!==sessionId){
      throw Object.assign(new Error('Session de diffusion introuvable ou expirée.'),{code:'session-invalid'})
    }
    if(action==='volume'){
      if(activeSession.route.capabilities?.volume==='no'){
        throw Object.assign(new Error('Contrôle du volume non pris en charge sur cette route.'),{code:'unsupported-command'})
      }
      const pct=volumeToPercent(value)
      return adapter?.control?.(sessionId,'volume',pct)
    }
    return adapter?.control?.(sessionId,action,value)
  }

  function stopSession(sessionId){
    if(sessionId && activeSession?.sessionId!==sessionId) return Promise.resolve()
    generation++
    pending?.abort()
    const result=closeActive(sessionId)
    queue=Promise.all([queue,result]).then(()=>{})
    return result
  }

  async function closeActive(sessionId){
    if(!activeSession || (sessionId && activeSession.sessionId!==sessionId)) return
    clearTimeout(timer)
    const current=activeSession
    activeSession=null
    current.lease.revoke()
    try { await adapter?.stop?.(current.sessionId) } catch { /* tolerate unreachable TV */ }
  }

  function getActiveSession(){ return activeSession }

  return {
    capabilities,
    discover,
    cancelDiscovery,
    linkRoutes,
    unlinkRoute,
    startSession,
    control,
    stopSession,
    getActiveSession,
    getDiagnostics
  }
}
