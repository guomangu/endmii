// Only the public generation preference is durable. Incoming links never
// consult it, even when generated and opened on the same device.
const fallback='https://guuu.fr', preference='guuu:public-origin:v1'
const android='appassets.androidplatform.net'
const reserved=/\.(localhost|local|internal|home|lan|corp|private|intranet|localdomain|arpa|onion|alt|test|invalid|example)$/
let memory, persistent=false
function requireOrigin(condition){
  if(!condition) throw new Error('Indiquez une origine HTTPS publique sans port, chemin ni paramètres.')
}
export function validateOrigin(text){
  requireOrigin(typeof text==='string' && text.length<=300 && /^[\x20-\x7e]+$/.test(text))
  const value=text.trim().toLowerCase().replace(/\/$/,'')
  requireOrigin(/^https:\/\/[a-z0-9.-]+$/.test(value))
  const host=value.slice(8),labels=host.split('.')
  requireOrigin(host.length<=253 && labels.length>=2 && /^[a-z]{2,63}$/.test(labels.at(-1)) &&
    labels.every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) &&
    host!==android && !host.endsWith('.'+android) && !reserved.test(host))
  try{requireOrigin(new URL(value).origin===value)}catch{requireOrigin(false)}
  return value
}
export function defaultOrigin(){
  const origin=globalThis.location?.origin
  if(!origin) return fallback
  const host=new URL(origin).hostname
  if(origin==='https://'+android || host==='localhost' || host==='[::1]' || /^127\.[\d.]+$/.test(host))
    return fallback
  return validateOrigin(origin)
}
function durable(){return globalThis.location?.origin?.startsWith('https://')===true}
export function linkOrigin(){
  if(memory!==undefined) return memory
  if(durable()){
    // A corrupted preference must never silently select another relay.
    const value=globalThis.localStorage?.getItem(preference)
    if(value!=null) return validateOrigin(value)
  }
  return defaultOrigin()
}
// This proposal is only for newly issued links. Never rewrite incoming
// capabilities, renewals or the preference when the static site needs a relay.
export function newLinkRoute(chosen=linkOrigin()){
  chosen=validateOrigin(chosen)
  const requiresConsent=chosen==='https://guuv.fr'
  return Object.freeze({chosen,origin:requiresConsent ? fallback : chosen,requiresConsent})
}

// An explicit destination is already approved by the caller. A missing
// approval must not initiate any transfer from the static site.
export function creationOrigin(explicit){
  if(explicit!==undefined) return validateOrigin(explicit)
  const route=newLinkRoute()
  if(route.requiresConsent) throw new Error('Confirmez le service de liens pour cette opération.')
  return route.origin
}
function save(value,reset){
  persistent=false
  memory=value
  if(durable()){
    try{
      if(reset) localStorage.removeItem(preference)
      else localStorage.setItem(preference,value)
      const saved=localStorage.getItem(preference)
      persistent=reset ? saved==null : saved===value
      if(persistent) memory=undefined
    }catch{}
  }
  return value
}
export function linkOriginPersistent(){return persistent}
export function setLinkOrigin(value){return save(validateOrigin(value),false)}
export function resetLinkOrigin(){return save(defaultOrigin(),true)}

// A pasted URL must use the exact public route. Do not normalize paths or
// turn a pasted host into a durable preference.
export function parseLink(text){
  const invalid=()=>{throw new Error('Lien GUUU incomplet ou invalide.')}
  if(typeof text!=='string'||text.length>530) invalid()
  const match=/^(https:\/\/[a-z0-9.-]+)\/s\/(#(link|access|pair)=([A-Za-z0-9._-]+))$/.exec(text)
  if(!match) invalid()
  const [,origin,fragment,kind,data]=match
  validateOrigin(origin)
  const fields=data.split('.'), count=kind==='link'?4:3
  const hex=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
  if(!hex(fields[0]) || !hex(fields[2]) || (kind==='link' && !['0','1'].includes(fields[3]))) invalid()
  if(fields.length===count){
    if(origin!==fallback || !hex(fields[1])) invalid()
  }else if(fields.length!==count+1 || !/^[a-f0-9]{32}$/.test(fields[count]) ||
    !/^[A-Za-z0-9_-]{81}[AQgw]$/.test(fields[1])) invalid()
  return {fragment,origin}
}

export function incomingOrigin(incoming){
  if(incoming===undefined) return defaultOrigin()
  const origin=validateOrigin(incoming.origin)
  requireOrigin(origin===incoming.origin && (origin===fallback || incoming.confirmed===true))
  return origin
}
