import {encodeTicket,unwrap,launchBase} from './access-code.js'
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
  const match=/^(https:\/\/[a-z0-9.-]+)(\/(?:[A-Za-z0-9_-]+\/)*)?$/i.exec(text.trim())
  requireOrigin(match)
  const origin=validateOrigin(match[1])
  const path=match[2]||'/'
  if(origin===fallback){
    requireOrigin(path==='/' || path==='/s/')
    return origin+'/s/'
  }
  requireOrigin(path!=='/s/')
  return origin+path
}
const setting=name=>globalThis.document?.querySelector?.('meta[name="guuu-'+name+'"]')?.content??''
const approved=()=>setting('launch-host')
export function validateLaunchBase(value){return launchBase(value,approved())}
export const validateRelayOrigin=validateOrigin
export function validateContext(value){return value===null?null:validateWebBase(value)}
export function ticketText(base,fragment){
  if(base!==null) return base+fragment
  if(setting('code-emission')==='disabled') throw new Error('Émission de codes autonomes désactivée. Configurez un site compatible.')
  return encodeTicket(fragment,true)
}
function route(base,relay){
  const launch=base?validateLaunchBase(base):''
  const origin=relay?validateRelayOrigin(relay):''
  let webBase=null
  if(launch){
    try{
      const historical=validateWebBase(launch)
      if(historical===launch || launch===fallback+'/') webBase=historical
    }catch{} // A launch site may have a port or a new /s/ path.
  }
  if(webBase===null && setting('code-emission')==='disabled') throw new Error('Configurez un site compatible.')
  return Object.freeze({webBase,launchBase:launch,chosen:launch?new URL(launch).origin:'',origin,requiresConsent:!origin})
}
export function defaultLinkRoute(){
  const loc=globalThis.location
  let base=setting('launch-base')
  if(base==='none') base=''
  else if(!base && loc?.origin?.startsWith('https://') && loc.origin!=='https://'+android){
    const path=loc.pathname?.replace(/index\.html$/,'') || '/'
    try{base=validateLaunchBase(loc.origin===fallback?fallback+'/s/':loc.origin+path)}catch{base=''}
  }
  return route(base,setting('relay-origin'))
}
let profile='', bridge, loading=false, readFailed=false, revision=0
const transient=new Map()
const nativeKey=id=>'guuu.routes.v3.'+(id||'0'.repeat(64))
export function bindLinkStorage(storage){
  bridge=storage
  return useLinkProfile()
}
export async function useLinkProfile(id=''){
  profile=id
  const ticket=++revision
  persistent=readFailed=loading=false
  memory=transient.get(id)??(!durable()?transient.get(''):undefined)
  if(!bridge || transient.has(id)) return
  loading=true
  try{
    let raw=await bridge('get',nativeKey(id))
    if(raw==null && id && !memory) raw=await bridge('get',nativeKey(''))
    if(revision!==ticket) return
    if(raw!=null) memory=readSaved(raw)
    persistent=true
  }catch{if(revision===ticket) readFailed=true}
  finally{if(revision===ticket) loading=false}
}
export async function persistLinkRoute(reset){
  if(!bridge) return
  const ticket=revision, id=profile, k=nativeKey(id)
  const value=reset && !id?null:serialize(memory)
  try{
    if(value===null) await bridge('remove',k)
    else await bridge('set',k,value)
    if(await bridge('get',k)!==value || revision!==ticket) return
    persistent=true
    transient.delete(id)
  }catch{if(revision===ticket) persistent=false}
}
export async function forgetLinkProfile(id){
  if(!/^[a-f0-9]{64}$/.test(id)) throw Error()
  transient.delete(id)
  if(bridge) await bridge('clearProfile',id)
  else if(durable()) localStorage.removeItem('guuu:link-route:v3:'+id)
}
const key=()=> 'guuu:link-route:v3'+(profile?':'+profile:'')
const serialize=result=>JSON.stringify({launchBase:result.launchBase,origin:result.origin})
function readSaved(raw,old=false){
  requireOrigin(typeof raw==='string' && raw.length<=1024)
  const saved=JSON.parse(raw)
  const result=route(old?validateWebBase(saved.webBase):saved.launchBase,saved.origin)
  requireOrigin(raw===(old?JSON.stringify({webBase:result.webBase,origin:result.origin}):serialize(result)))
  return result
}
export function newLinkRoute(base,relay=''){
  if(base!==undefined) return route(base,relay)
  if(loading || readFailed) throw new Error('Vérifiez les réglages de partage de ce profil.')
  if(memory!==undefined) return memory
  if(durable()){
    const raw=globalThis.localStorage?.getItem(key())
    if(raw!=null) return readSaved(raw)
    if(profile && transient.has('')) return transient.get('')
    const shared=profile?globalThis.localStorage?.getItem('guuu:link-route:v3'):null
    if(shared!=null) return readSaved(shared)
    const saved=globalThis.localStorage?.getItem(preference)
    const previous=globalThis.localStorage?.getItem(legacy)
    if(saved!=null || previous!=null){
      const inherited=saved!=null?readSaved(saved,true):route(validateOrigin(previous),'')
      return save(inherited,false)
    }
  }
  return defaultLinkRoute()
}
export function linkOrigin(){return newLinkRoute().chosen}
export function creationOrigin(explicit){
  if(explicit!==undefined) return validateOrigin(explicit)
  const result=newLinkRoute()
  if(!result.origin) throw new Error('Choisissez explicitement un relais pour cette opération.')
  return result.origin
}
function save(result,reset){
  revision++
  persistent=loading=readFailed=false
  memory=result
  transient.set(profile,result)
  if(durable()){
    try{
      const value=serialize(result)
      if(reset && !profile) localStorage.removeItem(key())
      else localStorage.setItem(key(),value)
      if(localStorage.getItem(key())!==(reset && !profile?null:value)) return result
      if(!profile){
        localStorage.removeItem(legacy)
        localStorage.removeItem(preference)
      }
      persistent=true
      transient.delete(profile)
      memory=undefined
    }catch{}
  }
  return result
}
export function linkOriginPersistent(){return persistent}
export function setLinkRoute(base,relay=''){return save(route(base,relay),false)}
export function setLinkOrigin(value){
  const site=validateOrigin(value)
  return setLinkRoute(site,site).chosen
}
export function resetLinkOrigin(){return save(defaultLinkRoute(),true).chosen}
// Repair only an explicitly supplied historical context. The caller must
// still authenticate the complete candidate with inspectIncoming before use.
export function restoreContext(text,base){
  requireOrigin(typeof text==='string' && text.length<=1800 && !text.includes('#code='))
  const match=/^(?:https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/(?:[A-Za-z0-9_-]+\/)*)?(#(?:link|pair|access)=[A-Za-z0-9._-]+)$/.exec(text)
  requireOrigin(match && typeof base==='string' && base.endsWith('/'))
  const url=base+match[1]
  const link=parseLink(url)
  // Context-free historical items have no locally checkable binding.
  requireOrigin(link.webBase===base || (!link.webBase && /[.][a-f0-9]{32}$/.test(link.fragment)))
  return url
}
export function accessCode(text){
  parseLink(text)
  const {ticket,native}=unwrap(text,approved())
  return encodeTicket(ticket,native)
}
export function launchUrl(text,base=newLinkRoute().launchBase){
  if(!base) throw new Error('Aucune adresse Web. Copiez le code.')
  return validateLaunchBase(base)+'#code='+accessCode(text)
}
// The public ticket opens a single encrypted offer. The three remaining
// capabilities are only inside that offer, never appended to the link.
const hex64=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const compact=text=>btoa(text).replace(/=+$/,'').replaceAll('+','-').replaceAll('/','_')
function pairCheck(ok){
  if(!ok) throw new Error('Lien d’association S3 incomplet ou invalide.')
}
function pairParts(fragment,webBase){
  pairCheck(validateContext(webBase)===webBase && typeof fragment==='string' &&
    fragment.startsWith('#pair=s3.') && fragment.length+(webBase?.length??0)<=1800)
  const fields=fragment.slice(9).split('.')
  const [id,seed,payload,tag]=fields
  pairCheck(fields.length===4 && hex64(id) && hex64(seed) && /^[a-f0-9]{32}$/.test(tag) &&
    /^[a-zA-Z0-9_-]+$/.test(payload))
  let values
  try{
    const raw=atob(payload.replaceAll('-','+').replaceAll('_','/'))
    values=JSON.parse(raw)
    pairCheck(Array.isArray(values) && values.length===6 && compact(JSON.stringify(values))===payload)
  }catch{pairCheck(false)}
  const [url,region,accessKey,prefix,issued,signature]=values
  pairCheck(validTarget(url,region,accessKey,prefix,issued,signature))
  return {id,seed,payload,tag,descriptor:{url,region,accessKey,prefix,id,issued,signature}}
}
function validTarget(url,region,accessKey,prefix,issued,signature){
  return (validateOrigin(url)===url && url.split('.').length>=3 &&
    typeof region==='string' && /^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(region) &&
    typeof accessKey==='string' && /^[a-zA-Z0-9._-]{1,256}$/.test(accessKey) &&
    typeof prefix==='string' && /^(?:guuu-portable-v1|guuu\/v2)\/[a-f0-9]{64}\/$/.test(prefix) &&
    Number.isSafeInteger(issued) && issued>0 && issued%1000===0 && hex64(signature))
}

function shareCheck(ok){
  if(!ok) throw new Error('Lien de partage S3 incomplet ou invalide.')
}
function shareParts(fragment,webBase){
  shareCheck(validateContext(webBase)===webBase && typeof fragment==='string' &&
    fragment.startsWith('#link=s3.') && fragment.length+(webBase?.length??0)<=1800)
  const fields=fragment.slice(9).split('.')
  const [id,seed,flag,payload,tag]=fields
  shareCheck(fields.length===5 && hex64(id) && hex64(seed) && ['0','1'].includes(flag) &&
    /^[a-f0-9]{32}$/.test(tag) && /^[a-zA-Z0-9_-]{1,1024}$/.test(payload))
  let values
  try{
    values=JSON.parse(atob(payload.replaceAll('-','+').replaceAll('_','/')))
    shareCheck(Array.isArray(values) && values.length===7 && compact(JSON.stringify(values))===payload)
  }catch{shareCheck(false)}
  const [url,region,accessKey,prefix,issued,ttl,signature]=values
  shareCheck(validTarget(url,region,accessKey,prefix,issued,signature) && Number.isInteger(ttl) && ttl>=1 && ttl<=604800)
  return {id,seed,flag,payload,tag,descriptor:{url,region,accessKey,prefix,id,issued,ttl,signature}}
}
async function shareTag(webBase,id,seed,flag,payload){
  const input=JSON.stringify(['GUUU-share-s3-v1',webBase,id,seed,flag,payload])
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest,0,16),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function directShareUrl(webBase,id,seed,descriptor,flag){
  shareCheck(descriptor.id===id)
  const {url,region,accessKey,prefix,issued,ttl,signature}=descriptor
  const payload=compact(JSON.stringify([url,region,accessKey,prefix,issued,ttl,signature]))
  const fragment='#link=s3.'+[id,seed,flag,payload,await shareTag(webBase,id,seed,flag,payload)].join('.')
  shareParts(fragment,webBase)
  return ticketText(webBase,fragment)
}
export async function parseDirectShare(fragment,webBase){
  const {id,seed,flag,payload,tag,descriptor}=shareParts(fragment,webBase)
  shareCheck(await shareTag(webBase,id,seed,flag,payload)===tag)
  return {id,seed,flag,descriptor}
}

async function pairTag(webBase,id,seed,payload){
  const input=JSON.stringify(['GUUU-pair-s3-v1',webBase,id,seed,payload])
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest,0,16),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function directPairUrl(webBase,id,seed,ticket){
  pairCheck(ticket.id===id)
  const {url,region,accessKey,prefix,issued,signatures}=ticket
  const payload=compact(JSON.stringify([url,region,accessKey,prefix,issued,signatures[0]]))
  const fragment='#pair=s3.'+[id,seed,payload,await pairTag(webBase,id,seed,payload)].join('.')
  pairParts(fragment,webBase)
  return ticketText(webBase,fragment)
}
export async function parseDirectPair(fragment,webBase){
  const {id,seed,payload,tag,descriptor}=pairParts(fragment,webBase)
  pairCheck(await pairTag(webBase,id,seed,payload)===tag)
  return {id,seed,descriptor}
}

// A pasted URL must use the exact public route. Do not normalize paths or
// turn a pasted host into a durable preference.
export function parseLink(input){
  const {ticket:text,native}=unwrap(input,approved())
  const invalid=()=>{throw new Error('Lien GUUU incomplet ou invalide.')}
  if(typeof text!=='string'||text.length>1800) invalid()
  const match=native?/^()()(#(link|access|pair)=([A-Za-z0-9._-]+))$/.exec(text):/^(https:\/\/[a-z0-9.-]+)(\/(?:[A-Za-z0-9_-]+\/)*)(#(link|access|pair)=([A-Za-z0-9._-]+))$/.exec(text)
  if(!match) invalid()
  const [,origin,path,fragment,kind,data]=match
  if(!native) validateOrigin(origin)
  if((kind==='pair' || kind==='link') && data.startsWith('s3.')){
    const webBase=native?null:origin+path
    const {descriptor}=kind==='pair'?pairParts(fragment,webBase):shareParts(fragment,webBase)
    return {fragment,webBase,origin:descriptor.url,direct:true}
  }
  if(text.length>880) invalid()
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
    const webBase=native?null:validateWebBase(origin+path)
    const token=fields[count+2]
    if((!native && webBase!==origin+path) || !/^[A-Za-z0-9_-]{4,338}$/.test(token)) invalid()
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
