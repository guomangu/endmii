// Only the public generation preference is durable. Incoming links never
// consult it, even when generated and opened on the same device.
const fallback='https://guuu.fr', legacy='guuu:public-origin:v1', preference='guuu:link-route:v2'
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
export function validateWebBase(text){
  requireOrigin(typeof text==='string' && text.length<=300)
  const match=/^(https:\/\/[a-z0-9.-]+)(\/|\/portable\/|\/s\/)?$/i.exec(text.trim())
  requireOrigin(match)
  const origin=validateOrigin(match[1])
  const path=match[2]||'/'
  if(origin===fallback){
    requireOrigin(path==='/' || path==='/s/')
    return origin+'/s/'
  }
  requireOrigin(path==='/' || path==='/portable/')
  return origin+path
}
function route(base,relay,approved){
  const webBase=validateWebBase(base),origin=validateOrigin(relay)
  const chosen=new URL(webBase).origin
  return Object.freeze({webBase,chosen,origin,requiresConsent:!approved && chosen!==origin})
}
export function defaultLinkRoute(){
  const site=defaultOrigin()
  const nested=site!==fallback && /^\/portable\/(index\.html)?$/.test(globalThis.location?.pathname)
  return route(site+(nested?'/portable/':''),fallback,false)
}
export function newLinkRoute(base,relay){
  if(base!==undefined) return route(base,relay===undefined?fallback:relay,relay!==undefined)
  if(memory!==undefined) return memory
  if(durable()){
    // A corrupted preference must never silently select another relay.
    const raw=globalThis.localStorage?.getItem(preference)
    if(raw!=null){
      requireOrigin(typeof raw==='string' && raw.length<=1024)
      const saved=JSON.parse(raw)
      const result=route(saved.webBase,saved.origin,true)
      requireOrigin(raw===JSON.stringify({webBase:result.webBase,origin:result.origin}))
      return result
    }
    const previous=globalThis.localStorage?.getItem(legacy)
    if(previous!=null) return route(validateOrigin(previous),fallback,false)
  }
  return defaultLinkRoute()
}
export function linkOrigin(){return newLinkRoute().chosen}
export function creationOrigin(explicit){
  if(explicit!==undefined) return validateOrigin(explicit)
  const result=newLinkRoute()
  if(result.requiresConsent) throw new Error('Confirmez le service de liens pour cette opération.')
  return result.origin
}
function save(result,reset){
  persistent=false
  memory=result
  if(durable()){
    try{
      const value=JSON.stringify({webBase:result.webBase,origin:result.origin})
      if(reset){
        localStorage.removeItem(legacy)
        localStorage.removeItem(preference)
      }else{
        localStorage.setItem(preference,value)
        if(localStorage.getItem(preference)===value) localStorage.removeItem(legacy)
      }
      persistent=localStorage.getItem(preference)===(reset?null:value) && localStorage.getItem(legacy)==null
      if(persistent) memory=undefined
    }catch{}
  }
  return result
}
export function linkOriginPersistent(){return persistent}
export function setLinkRoute(base,relay){return save(route(base,relay,true),false)}
export function setLinkOrigin(value){
  const site=validateOrigin(value)
  return setLinkRoute(site,site).chosen
}
export function resetLinkOrigin(){return save(defaultLinkRoute(),true).chosen}

// A pasted URL must use the exact public route. Do not normalize paths or
// turn a pasted host into a durable preference.
export function parseLink(text){
  const invalid=()=>{throw new Error('Lien GUUU incomplet ou invalide.')}
  if(typeof text!=='string'||text.length>880) invalid()
  const match=/^(https:\/\/[a-z0-9.-]+)(\/(?:s\/|portable\/)?)(#(link|access|pair)=([A-Za-z0-9._-]+))$/.exec(text)
  if(!match) invalid()
  const [,origin,path,fragment,kind,data]=match
  validateOrigin(origin)
  const fields=data.split('.'), count=kind==='link'?4:3
  const hex=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
  if(!hex(fields[0]) || !hex(fields[2]) || (kind==='link' && !['0','1'].includes(fields[3]))) invalid()
  const v2=fields.length===count+3 && fields[count+1]==='v2'
  if(!v2 && path!=='/s/') invalid()
  if(fields.length===count){
    if(origin!==fallback || !hex(fields[1])) invalid()
  }else if((!v2 && fields.length!==count+1) || !/^[a-f0-9]{32}$/.test(fields[count]) ||
    !/^[A-Za-z0-9_-]{81}[AQgw]$/.test(fields[1])) invalid()
  if(v2){
    const webBase=validateWebBase(origin+path)
    const token=fields[count+2]
    if(webBase!==origin+path || !/^[A-Za-z0-9_-]{4,338}$/.test(token)) invalid()
    let host
    try{host=atob(token.replaceAll('-','+').replaceAll('_','/'))}catch{invalid()}
    if(btoa(host).replace(/=+$/,'').replaceAll('+','-').replaceAll('/','_')!==token) invalid()
    const relay='https://'+host
    if(validateOrigin(relay)!==relay) invalid()
    return {fragment,origin:relay,webBase}
  }
  return {fragment,origin}
}

export function incomingOrigin(incoming){
  if(incoming===undefined) return defaultOrigin()
  const origin=validateOrigin(incoming.origin)
  requireOrigin(origin===incoming.origin && (origin===fallback || incoming.confirmed===true))
  return origin
}
