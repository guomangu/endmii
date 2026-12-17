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
  if(!origin || !origin.startsWith('https://')) return fallback
  const host=new URL(origin).hostname
  if(host===android || host==='localhost' || host==='[::1]' || host.startsWith('127.') && /^[\d.]+$/.test(host))
    return fallback
  return validateOrigin(origin)
}
function durable(){return globalThis.location?.origin?.startsWith('https://')===true}
export function linkOrigin(){
  if(memory!==undefined) return memory
  if(durable()){
    try{
      const value=localStorage.getItem(preference)
      if(value) return validateOrigin(value)
    }catch{}
  }
  return defaultOrigin()
}
function save(value,reset){
  persistent=false
  memory=value
  if(durable()){
    try{
      if(reset) localStorage.removeItem(preference)
      else localStorage.setItem(preference,value)
      persistent=true
      memory=undefined
    }catch{}
  }
  return value
}
export function linkOriginPersistent(){return persistent}
export function setLinkOrigin(value){return save(validateOrigin(value),false)}
export function resetLinkOrigin(){return save(defaultOrigin(),true)}
