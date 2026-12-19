// Common Cast / Remote Playback diagnostics & controller (Section 4 — Cahier consolidé 04).
// Clearly separates native Remote Playback, Tab Casting guidance, and optional
// time-limited local LAN relay (never exposing vault keys or S3 credentials to the receiver).

export function classifyCastSource(src){
  if(!src || typeof src!=='string') return {compatible:false,kind:'none',reason:'Aucune source média active.'}
  if(src.startsWith('blob:')){
    return {
      compatible:false,
      kind:'blob',
      reason:'Source locale chiffrée (Blob) : un récepteur TV ne peut pas la lire directement. Utilisez « Diffuser l’onglet » dans Chrome ou un relais local autorisé.'
    }
  }
  try{
    const url=new URL(src,typeof location!=='undefined'?location.href:'https://local.invalid/')
    if(url.pathname.includes('/guuu-media/') || url.pathname.includes('media-sw')){
      return {
        compatible:false,
        kind:'service-worker',
        reason:'Source fournie par le service worker local : utilisez « Diffuser l’onglet » dans Chrome ou un relais local autorisé.'
      }
    }
    if(url.hostname==='127.0.0.1' || url.hostname==='localhost' || url.hostname==='[::1]'){
      return {
        compatible:false,
        kind:'loopback',
        reason:'Source limitée à cet appareil (127.0.0.1) : le téléviseur ne peut pas joindre cette adresse.'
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

// Manage a revocable, time-limited local relay lease for E2EE media casting.
// Requires explicit user consent for unencrypted LAN transport.
export function createRelayLease({mediaId, ttlMs=15*60*1000, consentGiven=false}){
  if(!consentGiven){
    throw Object.assign(new Error('Accord explicite requis avant toute diffusion sur le réseau local.'),{code:'consent-required'})
  }
  const bytes=new Uint8Array(16)
  crypto.getRandomValues(bytes)
  const token=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  const expiresAt=Date.now()+ttlMs
  let revoked=false
  return {
    mediaId,
    token,
    expiresAt,
    isValid(candidateToken,candidateMediaId,now=Date.now()){
      return !revoked && now<expiresAt && candidateToken===token && candidateMediaId===mediaId
    },
    revoke(){ revoked=true }
  }
}
