import {sign,shareRequest,shareSignature,shareRemoval,sharePath,normalize,bounded,pairBytes,pairRequest,pairSignature,pairRemoval} from './s3.js'
import {sha256} from './crypto.js'
import {validateOrigin} from './link-origin.js'
import {parseReference} from './vault-identity.js'

const slots=['offer','answer','accept','deliver']
const recipient=['GET','PUT','PUT','GET']
const owner=['PUT','GET','GET','PUT']
const policy={mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'}
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
function check(ok){
  if(!ok) throw new Error('Échange S3 invalide.')
}
function active(expires){
  if(Date.now()>=expires) throw Object.assign(new Error('Échange S3 expiré.'),{code:'expired'})
}
function validate(ticket){
  check(ticket && Object.keys(ticket).length===7)
  const {url,region,accessKey,prefix,id,issued,signatures}=ticket
  check(validateOrigin(url)===url && parseReference(prefix).prefix===prefix && hex(id))
  const clean=normalize({url,region,accessKey,username:'pair',secretKey:'-'})
  check(clean.region===region && clean.accessKey===accessKey &&
    Number.isSafeInteger(issued) && issued>0 && issued%1000===0 && issued<=Date.now()+5000 &&
    Array.isArray(signatures) && [1,4].includes(signatures.length) && Array.from(signatures).every(hex))
  active(issued+120000)
  return Object.freeze({url,region,accessKey,prefix,id,issued,signatures:Object.freeze([...signatures])})
}

// Fixed wire length allows SigV4 to bind the upload size. The browser
// sets Content-Length from the Blob, never from a caller-supplied header.
function frame(bytes){
  check(bytes instanceof Uint8Array && bytes.length>0 && bytes.length<=pairBytes-4)
  const data=new Uint8Array(pairBytes)
  new DataView(data.buffer).setUint32(0,bytes.length)
  data.set(bytes,4)
  return new Blob([data])
}
function unwrap(data){
  check(data.length===pairBytes)
  const length=new DataView(data.buffer,data.byteOffset).getUint32(0)
  check(length>0 && length<=pairBytes-4 && !data.subarray(length+4).some(Boolean))
  return data.slice(4,length+4)
}
function transport(ticket,signatures,config){
  const expires=ticket.issued+120000
  const sender=!!config,written=new Map()
  async function request(slot,method,bytes,signal){
    const index=slots.indexOf(slot)
    check(index>=0 && index<signatures.length && (sender?owner:recipient)[index]===method)
    signal?.throwIfAborted()
    active(expires)
    const endpoint=pairRequest(ticket,slot,method).url+signatures[index]
    const upload=method==='PUT'?{headers:{'if-none-match':'*'},body:frame(bytes)}:{}
    const timeout=AbortSignal.timeout(Math.max(1,expires-Date.now()))
    const control=signal?AbortSignal.any([signal,timeout]):timeout
    let response
    try{
      response=await fetch(endpoint,{...policy,...upload,method,signal:control})
      active(expires)
      check(!response.redirected)
      if(method==='GET' && response.status===200){
        const result=unwrap(await bounded(response,pairBytes))
        active(expires)
        return result
      }
      if(method==='GET' && (response.status===404 || (response.status===403 && slot!=='offer'))) return null
      if(method==='PUT' && [200,204].includes(response.status)){
        const etag=response.headers.get('etag')
        // Keep only a signature bound to this object and ETag in the
        // deferred cleanup timer. A missing ETag never permits deletion.
        if(config && etag){
          try{
            const removal=await pairRemoval(config,ticket.prefix,ticket.id,slot,etag)
            if(config) written.set(slot,removal)
          }catch{ /* Unusable ETag: leave lifecycle management to S3. */ }
        }
        if(slot==='deliver') config=null
        return
      }
    }catch{
      signal?.throwIfAborted()
      active(expires)
      throw Object.assign(new Error('Échange S3 indisponible.'),{status:0})
    }finally{
      if(response?.body && !response.body.locked) response.body.cancel().catch(()=>{})
    }
    const status=response.status
    throw Object.assign(new Error('Requête S3 refusée.'),{status,code:status===412?'exists':'s3'})
  }
  async function cleanup(){
    config=null
    let removed=0
    for(const [slot,{url,headers}] of [...written]){
      try{
        const result=await fetch(url,{...policy,method:'DELETE',headers,signal:AbortSignal.timeout(5000)})
        result.body?.cancel().catch(()=>{})
        if(!result.redirected && result.status===204){written.delete(slot);removed++}
      }catch{ /* Missing CORS or unsupported conditional DELETE: rely on bucket lifecycle. */ }
    }
    return removed
  }
  return Object.freeze({ticket,expires,get:(slot,signal)=>request(slot,'GET',null,signal),
    put:(slot,bytes,signal)=>request(slot,'PUT',bytes,signal),...(sender?{cleanup}:{})})
}

export async function createPairTransport(config,prefix,id){
  const clean=normalize(config)
  const {url,region,accessKey}=clean
  const common={url,region,accessKey,prefix,id,issued:Math.floor(Date.now()/1000)*1000}
  check(validateOrigin(url)===url && parseReference(prefix).prefix===prefix && hex(id) && !config.sessionToken)
  const sign=methods=>Promise.all(slots.map((slot,i)=>pairSignature(clean,common,slot,methods[i])))
  const [signatures,privateSignatures]=await Promise.all([sign(recipient),sign(owner)])
  return transport(validate({...common,signatures}),privateSignatures,clean)
}

export function openPairTransport(descriptor){
  const ticket=validate(descriptor)
  return transport(ticket,ticket.signatures)
}

const maxManifest=4194304
function shareDescriptor(input,expired=false){
  check(input && Object.keys(input).length===8)
  const {url,region,accessKey,prefix,id,issued,ttl,signature}=input
  check(validateOrigin(url)===url && parseReference(prefix).prefix===prefix && hex(id) && hex(signature))
  const clean=normalize({url,region,accessKey,username:'share',secretKey:'-'})
  check(clean.region===region && clean.accessKey===accessKey &&
    Number.isSafeInteger(issued) && issued>0 && issued%1000===0 && issued<=Date.now()+60000 &&
    Number.isInteger(ttl) && ttl>=1 && ttl<=604800)
  if(!expired) active(issued+ttl*1000)
  return Object.freeze({url,region,accessKey,prefix,id,issued,ttl,signature})
}

export async function createShareTicket(config,prefix,id,issued,ttl){
  const clean=normalize(config)
  const {url,region,accessKey}=clean
  check(!config.sessionToken)
  const common={url,region,accessKey,prefix,id,issued,ttl}
  shareDescriptor({...common,signature:'0'.repeat(64)})
  return shareDescriptor({...common,signature:await shareSignature(clean,common)})
}

async function shareFetch(destination,method,signal,options={},expires){
  signal?.throwIfAborted()
  if(expires) active(expires)
  const timeout=AbortSignal.timeout(Math.max(1,Math.min(60000,expires?expires-Date.now():60000)))
  const control=signal?AbortSignal.any([signal,timeout]):timeout
  let response
  try{
    response=await fetch(destination,{...policy,...options,method,signal:control})
    check(!response.redirected)
    if(method==='GET' && response.status===200){
      const bytes=await bounded(response,maxManifest)
      active(expires)
      check(bytes.length>0)
      return bytes
    }
    if(method==='PUT' && [200,204].includes(response.status)){
      const etag=response.headers.get('etag')
      return etag && /^"[a-zA-Z0-9._-]{1,128}"$/.test(etag)?etag:null
    }
    if(method==='DELETE' && response.status===204) return true
  }catch{
    signal?.throwIfAborted()
    if(expires) active(expires)
    throw Object.assign(new Error('Manifeste S3 indisponible.'),{status:0})
  }finally{
    if(response?.body && !response.body.locked) response.body.cancel().catch(()=>{})
  }
  const status=response.status
  throw Object.assign(new Error('Accès au manifeste S3 refusé.'),{status,code:status===412?'conflict':'s3'})
}

export async function getShare(descriptor,signal){
  const ticket=shareDescriptor(descriptor)
  return shareFetch(shareRequest(ticket).url+ticket.signature,'GET',signal,{},ticket.issued+ticket.ttl*1000)
}

export async function putShare(config,descriptor,bytes,signal){
  const ticket=shareDescriptor(descriptor)
  const clean=normalize(config)
  check(!config.sessionToken && clean.url===ticket.url && clean.region===ticket.region && clean.accessKey===ticket.accessKey)
  check(bytes instanceof Uint8Array && bytes.length>0 && bytes.length<=maxManifest)
  const body=new Uint8Array(bytes)
  const path=sharePath(ticket.prefix,ticket.id)
  check(await shareSignature(clean,ticket)===ticket.signature)
  const headers=await sign(clean,'PUT',path,{},body,new Date(),true)
  return shareFetch(clean.url+path,'PUT',signal,{body,headers},ticket.issued+ticket.ttl*1000)
}

export async function deleteShare(config,descriptor,etag,signal){
  const ticket=shareDescriptor(descriptor,true)
  const clean=normalize(config)
  check(!config.sessionToken && clean.url===ticket.url && clean.region===ticket.region)
  const {url,headers}=await shareRemoval(clean,ticket.prefix,ticket.id,etag)
  return shareFetch(url,'DELETE',signal,{headers})
}

// An authenticated owner GET is independent of the guest URL and its TTL.
// A missing header or a 403 never counts as proof of absence.
export async function inspectShare(config,descriptor,signal){
  const ticket=shareDescriptor(descriptor,true),clean=normalize(config)
  check(!config.sessionToken && clean.url===ticket.url && clean.region===ticket.region)
  const path=sharePath(ticket.prefix,ticket.id)
  const headers=await sign(clean,'GET',path,{},new Uint8Array())
  const timeout=AbortSignal.timeout(60000)
  const control=signal?AbortSignal.any([signal,timeout]):timeout
  const response=await fetch(clean.url+path,{...policy,method:'GET',headers,signal:control})
  try{
    check(!response.redirected)
    if(response.status===404) return null
    check(response.status===200)
    const bytes=await bounded(response,maxManifest)
    check(bytes.length>0)
    const etag=response.headers.get('etag')
    return {digest:await sha256(bytes),etag:etag && /^"[a-zA-Z0-9._-]{1,128}"$/.test(etag)?etag:null}
  }finally{if(response.body && !response.body.locked) response.body.cancel().catch(()=>{})}
}
