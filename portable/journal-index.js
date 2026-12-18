// No provider adapter currently proves uniform rights and compatible revocation.
// Only an isolated Node test double on a reserved origin can exercise the codec.
// Browser consent, account flags, LIST/GET and ETags are never policy proofs.
export function indexEligible(store){
  return import.meta.url.startsWith('file:') && typeof window==='undefined' &&
    globalThis.process?.release?.name==='node' && !!globalThis.process.versions?.node &&
    store?.syntheticUniformIndex===true && /^https:\/\/[a-z0-9.-]+\.invalid$/.test(store.origin)
}
// Never store a projected view, a password, or a data block in this namespace.
import {randomId,sha256,seal,unseal} from './crypto.js'

const utf8=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
const encode=value=>utf8.encode(JSON.stringify(value))
const PART=2*1024**2, HEAD=128*1024, MAX=96*1024**2, MAX_EVENTS=100000
const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
function check(ok){
  if(!ok) throw new Error('Index chiffré indisponible.')
}
export function usable(size,tag){
  return Number.isInteger(size) && size>=29 && size<=16384 &&
    typeof tag==='string' && tag.length>0 && tag.length<=256 && !/[\x00-\x1f]/.test(tag)
}

// The outer AEAD is credential-specific. Even another holder of the account
// key cannot open this copy using a different S3 credential. The inner AEAD
// binds each object to the existing account master key and immutable path.
async function context({config,prefix,key}){
  const scope=await sha256(JSON.stringify([prefix,config.accessKey,'journal-index-v1']))
  const root='journal-index-v1/'+scope+'/'
  const raw=utf8.encode(config.secretKey)
  let secret
  try { secret=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']) }
  finally { raw.fill(0) }
  const outer=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:utf8.encode(scope),
    info:utf8.encode('GUUU journal copy v1')},secret,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  return {root,async pack(path,data){
    const bytes=encode(data)
    try { return await seal(outer,await seal(key,bytes,prefix+path),prefix+path) }
    finally { bytes.fill(0) }
  },async unpack(path,bytes){
    const inner=await unseal(outer,bytes,prefix+path)
    const raw=await unseal(key,inner,prefix+path)
    try { return JSON.parse(decoder.decode(raw)) }
    finally { raw.fill(0);inner.fill(0) }
  }}
}

export async function inventory(store){
  const result=new Map()
  const keys=await store.list('journal/',undefined,(_,paths,sizes,tags)=>{
    for(const [i,path] of paths.entries()){
      check(/^journal\/[a-f0-9]{64}$/.test(path) && usable(sizes?.[i],tags?.[i]) && !result.has(path))
      result.set(path,{size:sizes[i],tag:tags[i]})
    }
  })
  check(result.size===keys.length && keys.every(k=>result.has(k)))
  return result
}

export function unchanged(before,after){
  if(before.size!==after.size) return false
  for(const [path,{size,tag}] of before){
    const entry=after.get(path)
    if(!entry || entry.size!==size || entry.tag!==tag) return false
  }
  return true
}

export async function publishIndex(options,records,report,verify){
  const {store,signal}=options
  check(indexEligible(store) && options.config?.url===store.origin)
  check(records.size>0 && records.size<=MAX_EVENTS)
  const {root,pack}=await context(options)
  const generation=randomId(),parts=[]
  const head=root+'heads/'+String(records.size).padStart(6,'0')+'-'+String(Date.now()).padStart(13,'0')+'-'+generation
  let rows=[],total=0,length=2
  async function flush(){
    signal.throwIfAborted()
    const path=root+'parts/'+generation+'/'+parts.length
    const bytes=await pack(path,rows)
    total+=bytes.length
    check(bytes.length<=PART && total<=MAX && parts.length<128)
    const hash=await sha256(bytes)
    signal.throwIfAborted()
    check(indexEligible(store) && options.config?.url===store.origin)
    await store.put(path,bytes)
    const saved=await store.get(path,bytes.length)
    check(saved && await sha256(saved)===hash)
    parts.push({size:bytes.length,hash})
    rows=[];length=2
  }
  for(const [path,{bytes,tag,size}] of records){
    check(/^journal\/[a-f0-9]{64}$/.test(path) && usable(size,tag) && size===bytes.length)
    const row=[path.slice(8),tag,btoa(String.fromCharCode(...bytes))]
    const n=encode(row).length+1
    if(length+n+58>PART) await flush()
    rows.push(row)
    length+=n
  }
  await flush()
  report('Vérification de l’index chiffré…')
  const manifest=await pack(head,{v:1,generation,count:records.size,parts})
  check(manifest.length<=HEAD)
  // Publish only after all parts and a fresh inventory have been verified.
  await verify()
  signal.throwIfAborted()
  check(indexEligible(store) && options.config?.url===store.origin)
  await store.put(head,manifest)
  const saved=await store.get(head,manifest.length)
  check(saved && await sha256(saved)===await sha256(manifest))
  return {events:records.size,parts:parts.length}
}

export async function readIndex(options){
  const {store,signal}=options
  check(indexEligible(store) && options.config?.url===store.origin)
  const {root,unpack}=await context(options)
  const heads=root+'heads/'
  const names=await store.list(heads)
  const candidate=names.filter(name=>name.startsWith(heads) &&
    /^\d{6}-\d{13}-[a-f0-9]{64}$/.test(name.slice(heads.length))).sort().pop()
  if(!candidate) return null
  const [count,,generation]=candidate.slice(heads.length).split('-')
  const manifest=await unpack(candidate,await store.get(candidate,HEAD))
  check(manifest.v===1 && manifest.generation===generation &&
    manifest.count===Number(count) && manifest.count>0 && manifest.count<=MAX_EVENTS &&
    Array.isArray(manifest.parts) && manifest.parts.length>0 && manifest.parts.length<=128)
  const result=new Map()
  let total=0
  for(const [i,{size,hash}] of manifest.parts.entries()){
    signal.throwIfAborted()
    check(Number.isInteger(size) && size>58 && size<=PART && (total+=size)<=MAX && valid(hash))
    const path=root+'parts/'+generation+'/'+i
    const bytes=await store.get(path,size)
    check(bytes?.length===size && await sha256(bytes)===hash)
    const rows=await unpack(path,bytes)
    check(Array.isArray(rows) && rows.length && rows.length+result.size<=manifest.count)
    for(const row of rows){
      check(Array.isArray(row) && row.length===3)
      const [id,tag,encoded]=row
      const path='journal/'+id
      check(valid(id) && !result.has(path) && typeof encoded==='string' && encoded.length<=21848)
      const raw=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
      check(usable(raw.length,tag))
      result.set(path,{bytes:raw,tag,size:raw.length})
    }
  }
  check(result.size===manifest.count)
  return result
}
