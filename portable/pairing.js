import {parseReference} from './vault-identity.js'
// The fragment authenticates the offer and answer to one another. Only the
// two ephemeral P-256 private keys and the fragment permit key confirmation.
import {incomingOrigin,creationOrigin,validateWebBase} from './link-origin.js'
import {pairTransport,LinkError} from './links.js'
import {normalize} from './s3.js'
import {randomId,seal,unseal,sha256} from './crypto.js'

const {encode,decode,hex,raw,aes,json,check,fail,supported,request,linkUrl,parseLink}=pairTransport
const utf8=new TextEncoder(),curve={name:'ECDH',namedCurve:'P-256'}
const prefix='GUUU-pair-v1/',duration=120000
const timeout='Appairage expiré. Créez un nouveau lien.'
const mismatch='Appairage invalide. Vérifiez le lien et les deux appareils.'
const bytes=value=>utf8.encode(JSON.stringify(value))

function identity({url,region,username,reference}){
  const clean=normalize({url,region,username,accessKey:'-',secretKey:'-'})
  check(clean.url===url && clean.region===region && clean.username===username &&
    !/^inbox-[a-f0-9]{64}$/.test(username) && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(username))
  supported(url)
  return {url,region,username,...(reference===undefined?{}:{reference:parseReference(reference).prefix})}
}
async function encrypt(key,value,label){
  const plain=bytes(value)
  try{return encode(await seal(key,plain,prefix+label))}finally{plain.fill(0)}
}
async function decrypt(key,box,label){
  check(typeof box==='string' && box.length<=16384)
  const plain=await unseal(key,decode(box),prefix+label)
  try{return json(plain)}finally{plain.fill(0)}
}
async function ephemeral(){
  const {publicKey,privateKey}=await crypto.subtle.generateKey(curve,false,['deriveBits'])
  const point=encode(new Uint8Array(await crypto.subtle.exportKey('raw',publicKey)))
  return {privateKey,point}
}
async function keys(own,peer,seed,id,offer,answer){
  const point=decode(peer)
  check(point.length===65 && point[0]===4 && peer!==own.point)
  const publicKey=await crypto.subtle.importKey('raw',point,curve,false,[])
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:publicKey},own.privateKey,256))
  try{
    const base=await crypto.subtle.importKey('raw',shared,'HKDF',false,['deriveBits'])
    const info=raw(await sha256(bytes([prefix,id,offer,answer])))
    const material=new Uint8Array(await crypto.subtle.deriveBits(
      {name:'HKDF',hash:'SHA-256',salt:raw(seed),info},base,304))
    try{
      const key=await crypto.subtle.importKey('raw',material.subarray(0,32),'AES-GCM',false,['encrypt','decrypt'])
      const code=[32,34,36].map(offset=>String(new DataView(material.buffer).getUint16(offset)%10000).padStart(4,'0')).join(' ')
      return {code,key}
    }finally{material.fill(0)}
  }finally{shared.fill(0)}
}
function channel(origin,id,key,expires,external){
  check(hex(id)&&hex(key)&&Number.isSafeInteger(expires)&&
    expires>Date.now()&&expires<=Date.now()+duration+5000,timeout)
  const controller=new AbortController(),signal=controller.signal
  const timer=setTimeout(()=>cancel(),expires-Date.now())
  timer.unref?.()
  function finish(){
    clearTimeout(timer)
    external?.removeEventListener('abort',cancel)
    controller.abort()
  }
  async function cancel(){
    if(signal.aborted) return
    finish()
    try{await request(origin,'/cancel',{id,key},AbortSignal.timeout(5000))}catch{}
  }
  function active(){
    external?.throwIfAborted()
    check(Date.now()<expires && !signal.aborted,timeout)
  }
  external?.addEventListener('abort',cancel,{once:true})
  active()
  async function post(op,box){
    active()
    const result=await request(origin,op,{id,key,box},signal)
    active()
    if(op!=='/poll') check(result.ok===true)
    return result
  }
  async function poll(field){
    for(;;){
      const result=await post('/poll')
      if(Object.hasOwn(result,field)) return result
      await new Promise(resolve=>setTimeout(resolve,1000))
    }
  }
  async function guard(fn,cancelOnError=true){
    try{return await fn()}catch(error){
      // A repeated scan may lose the race for the first answer. It must
      // not cancel an already established pair on the first device.
      if(cancelOnError) void cancel()
      else finish()
      if(Date.now()>=expires) throw new LinkError(timeout)
      fail(error,external)
    }
  }
  return {cancel,finish,post,poll,guard,active,signal}
}

// The owner must first see the comparison code. The receiver's acceptance
// is a proof of possession of the session key, not a relay status flag.
export async function sendPairing(config,signal,approvedOrigin,webBase){
  try{
    signal?.throwIfAborted()
    const origin=creationOrigin(approvedOrigin)
    if(webBase!==undefined) webBase=validateWebBase(webBase)
    config={...config}
    const meta=identity(config)
    let own=await ephemeral(),session=null,reading=false,sending=false
    const seed=randomId(),expires=Date.now()+duration
    const offer=await encrypt(await aes(seed),{...meta,point:own.point,expires},'offer')
    const {id,sender,receiver}=await request(origin,'',{offer},signal)
    check([id,sender,receiver].every(hex)&&new Set([id,sender,receiver]).size===3)
    const link=channel(origin,id,sender,expires,signal)
    link.signal.addEventListener('abort',()=>{own=session=config=null},{once:true})
    const url=await linkUrl(origin,'pair',id,receiver,seed,undefined,webBase)
    link.active()
    return Object.freeze({
      url,origin,expires,cancel:link.cancel,
      async waitCode(){
        link.active()
        check(!reading,mismatch)
        reading=true
        return link.guard(async()=>{
          const {answer}=await link.poll('answer')
          const {point}=await decrypt(await aes(seed),answer,'answer/'+id+'/'+await sha256(offer))
          const result=await keys(own,point,seed,id,offer,answer)
          link.active()
          own=null
          session={...result,answer}
          return session.code
        })
      },
      async deliver(confirm){
        link.active()
        check(confirm===true && session && !sending,mismatch)
        sending=true
        return link.guard(async()=>{
          const {answer,accept}=await link.poll('accept')
          check(answer===session.answer && await decrypt(session.key,accept,'accept')===true,mismatch)
          link.active()
          const {accessKey,secretKey}=config
          const box=await encrypt(session.key,{...meta,accessKey,secretKey},'deliver')
          await link.post('/deliver',box)
          link.finish()
        })
      }
    })
  }catch(error){fail(error,signal)}
}

export async function receivePairing(fragment,signal,incoming){
  try{
    signal?.throwIfAborted()
    const origin=incomingOrigin(incoming)
    const [id,receiver,seed]=await parseLink(fragment,'pair',origin,incoming?.webBase)
    const {offer}=await request(origin,'/poll',{id,key:receiver},signal)
    const initial=await aes(seed)
    const value=await decrypt(initial,offer,'offer')
    const meta=identity(value)
    const {expires}=value
    const link=channel(origin,id,receiver,expires,signal)
    return await link.guard(async()=>{
      const own=await ephemeral()
      const answer=await encrypt(initial,{point:own.point},'answer/'+id+'/'+await sha256(offer))
      let session=await keys(own,value.point,seed,id,offer,answer),accepted=false
      link.signal.addEventListener('abort',()=>{session=null},{once:true})
      await link.post('/answer',answer)
      return Object.freeze({
        ...meta,origin,code:session.code,expires,cancel:link.cancel,
        async accept(confirm){
          link.active()
          check(confirm===true && !accepted,mismatch)
          accepted=true
          return link.guard(async()=>{
            await link.post('/accept',await encrypt(session.key,true,'accept'))
            const {box}=await link.poll('box')
            const raw=await decrypt(session.key,box,'deliver')
            const config=normalize(raw)
            check(raw.reference===meta.reference,mismatch)
            if(meta.reference) config.reference=meta.reference
            check(config.url===meta.url && config.region===meta.region && config.username===meta.username,mismatch)
            link.active()
            link.finish()
            return config
          })
        }
      })
    },false)
  }catch(error){fail(error,signal)}
}
