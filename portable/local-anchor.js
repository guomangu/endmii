// Encrypted local journal anchor v2 per vault & profile (Audit J1).
// Stores the complete set of verified (eventId, ciphertextSha256) pairs in a
// dedicated store independent of the clearable local-index cache.
// Atomic generation switching keeps the previous generation readable until the
// profile pointer CAS succeeds.
import {seal,unseal,sha256} from './crypto.js'

const SCHEMA_VERSION=2
const DB_NAME='guuu-local-anchors-v2'
const STORE_NAME='anchors'
const MAGIC_TEXT='GUUUAN02'
const MAGIC=new TextEncoder().encode(MAGIC_TEXT)
const utf8=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
const digits=Array.from({length:256},(_,n)=>n.toString(16).padStart(2,'0'))

const validHex64=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)
const validGen=v=>typeof v==='string' && /^[a-f0-9]{16,64}$/.test(v)

function check(ok,message='Repère local v2 invalide ou indisponible.'){
  if(!ok) throw new Error(message)
}

function encodeJson(value){ return utf8.encode(JSON.stringify(value)) }
function decodeJson(bytes){ return JSON.parse(decoder.decode(bytes)) }

function bytesToBase64(bytes){
  let bin=''
  const chunk=32768
  for(let i=0;i<bytes.length;i+=chunk){
    bin+=String.fromCharCode(...bytes.subarray(i,i+chunk))
  }
  return btoa(bin)
}
function base64ToBytes(text){
  const bin=atob(text)
  const out=new Uint8Array(bin.length)
  for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i)
  return out
}

function anchorAad({profileId,prefix,origin,generation}){
  return 'GUUU-local-anchor-v2|'+JSON.stringify([SCHEMA_VERSION,profileId,prefix,origin,String(generation)])
}

export async function anchorScopeKey({profileId,prefix,origin}){
  return 'guuu.anchor.v2.'+await sha256(encodeJson([SCHEMA_VERSION,profileId,prefix,origin]))
}

export function createNativeAnchorBackend(bridge=globalThis.guuuLocalState){
  return {
    async get(key){
      const raw=await bridge('get',key)
      if(!raw) return null
      const parsed=decodeJson(base64ToBytes(raw))
      if(parsed?.cipher) parsed.cipher=base64ToBytes(parsed.cipher)
      if(parsed?.active?.cipher) parsed.active.cipher=base64ToBytes(parsed.active.cipher)
      if(parsed?.previous?.cipher) parsed.previous.cipher=base64ToBytes(parsed.previous.cipher)
      return parsed
    },
    async set(key,record){
      const serialize=entry=>entry ? {...entry,cipher:entry.cipher instanceof Uint8Array ? bytesToBase64(entry.cipher) : entry.cipher} : null
      const copy=record.cipher instanceof Uint8Array
        ? {...record,cipher:bytesToBase64(record.cipher)}
        : {
            schema:record.schema,
            activeGen:record.activeGen ?? null,
            previousGen:record.previousGen ?? null,
            active:serialize(record.active),
            previous:serialize(record.previous)
          }
      await bridge('set',key,bytesToBase64(encodeJson(copy)))
    },
    async del(key){
      await bridge('remove',key)
    }
  }
}

export function createMemoryAnchorBackend(){
  const map=new Map()
  return {
    async get(key){ return map.get(key) ?? null },
    async set(key,value){ map.set(key,value) },
    async del(key){ map.delete(key) },
    async keys(){ return [...map.keys()] },
    _raw:map
  }
}

function openIdb(){
  return new Promise((resolve,reject)=>{
    if(typeof indexedDB==='undefined') return reject(new Error('IndexedDB indisponible.'))
    const req=indexedDB.open(DB_NAME,1)
    req.onupgradeneeded=()=>{
      const db=req.result
      if(!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME)
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error || new Error('Ouverture IndexedDB échouée.'))
  })
}

export function createIdbAnchorBackend(){
  return {
    async get(key){
      const db=await openIdb()
      try{
        return await new Promise((resolve,reject)=>{
          const tx=db.transaction(STORE_NAME,'readonly')
          const req=tx.objectStore(STORE_NAME).get(key)
          req.onsuccess=()=>resolve(req.result ?? null)
          req.onerror=()=>reject(req.error)
        })
      }finally{ db.close() }
    },
    async set(key,value){
      const db=await openIdb()
      try{
        await new Promise((resolve,reject)=>{
          const tx=db.transaction(STORE_NAME,'readwrite')
          tx.objectStore(STORE_NAME).put(value,key)
          tx.oncomplete=()=>resolve()
          tx.onerror=()=>reject(tx.error || new Error('Écriture IndexedDB échouée.'))
        })
      }finally{ db.close() }
    },
    async del(key){
      const db=await openIdb()
      try{
        await new Promise((resolve,reject)=>{
          const tx=db.transaction(STORE_NAME,'readwrite')
          tx.objectStore(STORE_NAME).delete(key)
          tx.oncomplete=()=>resolve()
          tx.onerror=()=>reject(tx.error)
        })
      }finally{ db.close() }
    }
  }
}

let sharedMemoryBackend
export function defaultAnchorBackend(){
  if(globalThis.__guuuLocalAnchorBackend) return globalThis.__guuuLocalAnchorBackend
  if(typeof globalThis.guuuLocalState==='function') return createNativeAnchorBackend()
  if(typeof indexedDB!=='undefined') return createIdbAnchorBackend()
  sharedMemoryBackend ??= createMemoryAnchorBackend()
  return sharedMemoryBackend
}

// Encode sorted (id, digest) pairs compactly: MAGIC(8) | uint32 LE count | count * 64 bytes.
export function encodeAnchorPairs(hashes){
  check(hashes instanceof Map)
  const ids=[...hashes.keys()].sort()
  const raw=new Uint8Array(MAGIC.length+4+64*ids.length)
  raw.set(MAGIC,0)
  new DataView(raw.buffer).setUint32(MAGIC.length,ids.length,true)
  let offset=MAGIC.length+4
  for(const id of ids){
    const digest=hashes.get(id)
    check(validHex64(id) && validHex64(digest))
    for(let i=0;i<64;i+=2) raw[offset++]=parseInt(id.slice(i,i+2),16)
    for(let i=0;i<64;i+=2) raw[offset++]=parseInt(digest.slice(i,i+2),16)
  }
  return raw
}

export function decodeAnchorPairs(raw){
  check(raw instanceof Uint8Array && raw.length>=MAGIC.length+4)
  check(MAGIC.every((b,i)=>raw[i]===b))
  const count=new DataView(raw.buffer,raw.byteOffset,raw.byteLength).getUint32(MAGIC.length,true)
  check(raw.length===MAGIC.length+4+64*count)
  const hashes=new Map()
  const readHex=offset=>{
    let value=''
    for(let i=offset;i<offset+32;i++) value+=digits[raw[i]]
    return value
  }
  for(let offset=MAGIC.length+4;offset<raw.length;offset+=64){
    const id=readHex(offset)
    check(!hashes.has(id))
    hashes.set(id,readHex(offset+32))
  }
  return hashes
}

export async function anchorV2Digest(prefix,raw){
  const bodyHash=await sha256(raw)
  return sha256(encodeJson(['GUUU-journal-anchor-v2',prefix,bodyHash]))
}

// Strict set inclusion check: every (id, hash) in `subset` must match `superset` identically (Audit B3).
export function isSubsetAnchor(subset,superset){
  if(!(subset instanceof Map) || !(superset instanceof Map)) return false
  if(subset.size>superset.size) return false
  for(const [id,digest] of subset){
    if(superset.get(id)!==digest) return false
  }
  return true
}

// Per-scope serialization inside a tab + cross-tab Web Locks when available (Audit B2).
const scopeQueues=new Map()
async function withScopeLock(scope,task){
  const prev=scopeQueues.get(scope) || Promise.resolve()
  const run=prev.catch(()=>{}).then(async()=>{
    if(globalThis.navigator?.locks){
      return globalThis.navigator.locks.request('guuu-anchor-lock:'+scope,task)
    }
    return task()
  })
  scopeQueues.set(scope,run)
  try{ return await run }
  finally{ if(scopeQueues.get(scope)===run) scopeQueues.delete(scope) }
}

// Atomically save a new v2 anchor generation under its own immutable key (Audit B1 & B2).
// Captures an immutable snapshot of `hashes` before the first await so concurrent mutations
// never mix N encoded entries with an N+1 count.
export async function saveLocalAnchor(masterKey,identity,hashes,{clock,generation,backend=defaultAnchorBackend()}={}){
  const {profileId,prefix,origin}=identity
  check(typeof profileId==='string' && profileId.length>0 && typeof prefix==='string' && prefix.length>0 && typeof origin==='string')
  check(hashes instanceof Map && Number.isSafeInteger(clock) && clock>=0)
  check(validGen(generation))
  // Audit B1: freeze the Map & count BEFORE the very first await!
  const snapshot=new Map(hashes)
  const count=snapshot.size
  const raw=encodeAnchorPairs(snapshot)
  const digest=await anchorV2Digest(prefix,raw)
  const key=await anchorScopeKey(identity)
  return withScopeLock(key,async()=>{
    const existing=await backend.get(key)
    // Avoid churning generations when the exact same verified set is already active.
    if(existing?.schema===SCHEMA_VERSION && existing?.active?.digest===digest &&
        existing?.active?.count===count && existing?.active?.clock===clock &&
        validGen(existing.active.generation)){
      raw.fill(0)
      return Object.freeze({
        version:2,
        count,
        clock,
        digest,
        storeGen:existing.active.generation
      })
    }
    const aad=anchorAad({profileId,prefix,origin,generation})
    const cipher=await seal(masterKey,raw,aad)
    raw.fill(0)
    const genKey=key+'.'+generation
    const genEntry={
      schema:SCHEMA_VERSION,
      generation,
      count,
      clock,
      digest,
      savedAt:Date.now(),
      cipher
    }
    // Audit B2: write ciphertext under an immutable generation-specific key so two
    // concurrent writers never overwrite each other's payload.
    await backend.set(genKey,genEntry)
    // Audit B1: read back, decrypt, and decode the actually persisted generation before publishing pointer!
    const storedGen=await backend.get(genKey)
    check(storedGen?.schema===SCHEMA_VERSION && storedGen?.generation===generation &&
      storedGen?.digest===digest && storedGen?.count===count && storedGen?.cipher instanceof Uint8Array,
      'Vérification après écriture du repère local v2 échouée.')
    const verifiedPlain=await unseal(masterKey,storedGen.cipher,aad)
    try{
      check(await anchorV2Digest(prefix,verifiedPlain)===digest,'Empreinte relue du repère local v2 incohérente.')
      const verifiedMap=decodeAnchorPairs(verifiedPlain)
      check(verifiedMap.size===count,'Cardinalité relue du repère local v2 incohérente.')
    }finally{
      verifiedPlain.fill(0)
    }
    const pointerMeta={generation,count,clock,digest,savedAt:genEntry.savedAt}
    const prevMeta=existing?.active && existing.active.generation!==generation
      ? {generation:existing.active.generation,count:existing.active.count,clock:existing.active.clock,digest:existing.active.digest,savedAt:existing.active.savedAt}
      : existing?.previous
        ? {generation:existing.previous.generation,count:existing.previous.count,clock:existing.previous.clock,digest:existing.previous.digest,savedAt:existing.previous.savedAt}
        : null
    const orphanGen=existing?.previous?.generation &&
      existing.previous.generation!==generation &&
      existing.previous.generation!==prevMeta?.generation
      ? existing.previous.generation : null
    await backend.set(key,{
      schema:SCHEMA_VERSION,
      activeGen:generation,
      previousGen:prevMeta?.generation ?? null,
      active:pointerMeta,
      previous:prevMeta
    })
    if(orphanGen){
      try{ await backend.del(key+'.'+orphanGen) }catch{}
    }
    return Object.freeze({
      version:2,
      count,
      clock,
      digest,
      storeGen:generation
    })
  })
}

// Load and authenticate the v2 anchor payload matching expectedGen (immutable generation key
// first, then legacy inline record for backward compatibility with RC24–RC26).
export async function loadLocalAnchor(masterKey,identity,{expectedGen,expectedDigest,expectedCount,allowSuperseded=false,backend=defaultAnchorBackend()}={}){
  const {profileId,prefix,origin}=identity
  const key=await anchorScopeKey(identity)
  const tryDecrypt=async(entry,strict)=>{
    if(!entry || !(entry.cipher instanceof Uint8Array)) return null
    if(strict){
      if(expectedDigest && entry.digest!==expectedDigest) return null
      if(expectedCount!==undefined && entry.count!==expectedCount) return null
    }else if(expectedCount!==undefined && entry.count<expectedCount){
      return null
    }
    const aad=anchorAad({profileId,prefix,origin,generation:entry.generation})
    let raw
    try{ raw=await unseal(masterKey,entry.cipher,aad) }
    catch{ return null }
    try{
      const digest=await anchorV2Digest(prefix,raw)
      if(digest!==entry.digest) return null
      if(strict && expectedDigest && digest!==expectedDigest) return null
      const hashes=decodeAnchorPairs(raw)
      if(hashes.size!==entry.count) return null
      if(strict && expectedCount!==undefined && hashes.size!==expectedCount) return null
      if(!strict && expectedCount!==undefined && hashes.size<expectedCount) return null
      return {
        generation:entry.generation,
        count:hashes.size,
        clock:entry.clock,
        digest,
        hashes,
        superseded:!strict
      }
    }catch{
      return null
    }finally{
      raw.fill(0)
    }
  }
  // 1. Direct lookup by immutable generation key (Audit B2 — immune to concurrent pointer overwrites).
  if(expectedGen){
    const direct=await backend.get(key+'.'+expectedGen)
    if(direct?.schema===SCHEMA_VERSION && direct.generation===expectedGen){
      const decoded=await tryDecrypt(direct,true)
      if(decoded) return decoded
    }
  }
  const record=await backend.get(key)
  if(!record || record.schema!==SCHEMA_VERSION) return null
  const resolveEntry=async meta=>{
    if(!meta) return null
    if(meta.cipher instanceof Uint8Array) return meta
    if(validGen(meta.generation)) return backend.get(key+'.'+meta.generation)
    return null
  }
  const exactMetas=[]
  if(expectedGen){
    if(record.active?.generation===expectedGen) exactMetas.push(record.active)
    if(record.previous?.generation===expectedGen) exactMetas.push(record.previous)
  }else{
    if(record.active) exactMetas.push(record.active)
    if(record.previous) exactMetas.push(record.previous)
  }
  for(const meta of exactMetas){
    const entry=await resolveEntry(meta)
    const decoded=await tryDecrypt(entry,true)
    if(decoded) return decoded
  }
  // Only fall back to a newer authenticated generation when explicitly permitted by caller.
  if(allowSuperseded && expectedGen && record.active && record.active.generation!==expectedGen){
    const entry=await resolveEntry(record.active)
    const newer=await tryDecrypt(entry,false)
    if(newer) return newer
  }
  return null
}

export async function clearLocalAnchor(identity,backend=defaultAnchorBackend()){
  const key=await anchorScopeKey(identity)
  await backend.del(key)
}
