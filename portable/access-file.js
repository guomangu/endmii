// GUUU-ACCESS v1 • seven ASCII lines, LF only, no trailing line or nesting.
// marker / version / intent / opaque ID / HTTPS base / bearer key / sealed fragment.
// The key travels with the file. AEAD binds the header, not the sender's identity.
// A recipient can copy or replace a bearer file. Only the original access protocol
// checks the phrase, authority, manifest, scope and effective expiry at opening.
import {encodeTicket,unwrap} from './access-code.js'
import {randomId,seal,unseal} from './crypto.js'
import {parseLink,parseDirectShare,parseDirectPair} from './link-origin.js'
import {pairTransport} from './links.js'

export const maxAccessBytes=4096
const magic='GUUU-ACCESS'
const encoder=new TextEncoder()
const decode=bytes=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
const messages={
  size:'Fichier d’accès vide ou trop volumineux.',
  version:'Version du fichier d’accès non prise en charge.',
  intent:'Ce type d’accès nécessite son parcours dédié.',
  format:'Format de fichier d’accès invalide.',
  integrity:'Le fichier d’accès est altéré ou incomplet.',
  link:'Lien GUUU invalide ou incompatible.'
}
function fail(code){throw Object.assign(new Error(messages[code]),{code})}

// Local validation only. Never fetch the website, consume a single-use ticket,
// read a stored route or expose a bearer value in an error.
export async function inspectAccessLink(url){
  let route
  try { route=parseLink(url) } catch { fail('link') }
  const {fragment,webBase,direct=false,origin}=route
  if(fragment.startsWith('#pair=')) fail('intent')
  const kind=fragment.startsWith('#link=')?'link':'access'
  try{
    let id,expires=null
    if(direct){
      const parsed=await parseDirectShare(fragment,webBase)
      id=parsed.id
      expires=parsed.descriptor.issued+parsed.descriptor.ttl*1000
      if(!Number.isSafeInteger(expires) || expires>8640000000000000) fail('link')
    }else{
      ;[id]=await pairTransport.parseLink(fragment,kind,origin,webBase)
    }
    return {kind,id,origin,webBase,direct,fragment,storage:direct?origin:null,expires}
  }catch{fail('link')}
}

export async function encodeAccessFile(url){
  const {kind,id,fragment}=await inspectAccessLink(url)
  const {ticket,native}=unwrap(url)
  const base=native?'GUUU2':ticket.slice(0,-fragment.length)
  const header=[magic,native?'2':'1',kind,id,base].join('\n')
  const seed=randomId()
  const bytes=encoder.encode(fragment)
  try{
    const box=await seal(await pairTransport.aes(seed),bytes,header)
    const file=new Blob([[header,seed,pairTransport.encode(box)].join('\n')],{type:'application/octet-stream'})
    if(file.size>maxAccessBytes) fail('size')
    return file
  }finally{bytes.fill(0)}
}

export async function decodeAccessFile(file){
  if(!(file instanceof Blob)) fail('format')
  if(!file.size || file.size>maxAccessBytes) fail('size')
  let text
  try{ text=decode(await file.arrayBuffer()) }catch{fail('format')}
  const fields=text.split('\n')
  const [marker,version,kind,id,base,seed,box]=fields
  if(marker!==magic || fields.length!==7 || fields.some(s=>!/^[!-~]+$/.test(s))) fail('format')
  if(version!=='1' && !(version==='2' && base==='GUUU2')) fail('version')
  if(kind!=='link' && kind!=='access') fail('intent')
  if(!pairTransport.hex(id) || !pairTransport.hex(seed) || base.length>300 || /[?#]/.test(base)) fail('format')
  let plain
  try{
    plain=await unseal(await pairTransport.aes(seed),pairTransport.decode(box),fields.slice(0,5).join('\n'))
    const fragment=decode(plain)
    const url=version==='2'?encodeTicket(fragment,true):base+fragment
    const route=await inspectAccessLink(url)
    if(route.id!==id || route.kind!==kind || route.fragment!==fragment) fail('integrity')
    return url
  }catch{fail('integrity')}
  finally{plain?.fill(0)}
}

// QR and text may pair devices. GUUU-ACCESS v1 deliberately cannot.
export async function inspectIncoming(url,now=Date.now()){
  const route=parseLink(url)
  if(!route.fragment.startsWith('#pair=')){
    const link=await inspectAccessLink(url)
    if(link.expires!==null && link.expires<=now) fail('link')
    return link
  }
  const {fragment,webBase,origin,direct}=route
  if(direct){
    const {id,descriptor}=await parseDirectPair(fragment,webBase)
    const expires=descriptor.issued+120000
    if(expires<=now) fail('link')
    return {...route,id,kind:'pair',expires}
  }
  const [id]=await pairTransport.parseLink(fragment,'pair',origin,webBase)
  return {...route,id,kind:'pair'}
}

export async function readQR(file){
  if(!file.size || file.size>4194304) fail('size')
  const bitmap=await createImageBitmap(file)
  try{
    if(bitmap.width>8192 || bitmap.height>8192 || bitmap.width*bitmap.height>16777216) fail('size')
    const codes=await new BarcodeDetector({formats:['qr_code']}).detect(bitmap)
    if(codes.length!==1) fail('format')
    return codes[0].rawValue
  }finally{bitmap.close()}
}
