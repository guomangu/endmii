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
      if(parsed?.active?.cipher) parsed.active.cipher=base64ToBytes(parsed.active.cipher)
      if(parsed?.previous?.cipher) parsed.previous.cipher=base64ToBytes(parsed.previous.cipher)
      return parsed
    },
    async set(key,record){
      const serialize=entry=>entry ? {...entry,cipher:bytesToBase64(entry.cipher)} : null
      const copy={
        schema:record.schema,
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

// Atomically save a new v2 anchor generation, preserving the previous generation
// until the caller commits the profile pointer.
export async function saveLocalAnchor(masterKey,identity,hashes,{clock,generation,backend=defaultAnchorBackend()}={}){
  const {profileId,prefix,origin}=identity
  check(typeof profileId==='string' && profileId.length>0 && typeof prefix==='string' && prefix.length>0 && typeof origin==='string')
  check(hashes instanceof Map && Number.isSafeInteger(clock) && clock>=0)
  check(validGen(generation))
  const raw=encodeAnchorPairs(hashes)
  const digest=await anchorV2Digest(prefix,raw)
  const key=await anchorScopeKey(identity)
  const existing=await backend.get(key)
  // Avoid churning generations when the exact same verified set is already active.
  if(existing?.schema===SCHEMA_VERSION && existing?.active?.digest===digest &&
      existing?.active?.count===hashes.size && existing?.active?.clock===clock &&
      validGen(existing.active.generation)){
    raw.fill(0)
    return Object.freeze({
      version:2,
      count:hashes.size,
      clock,
      digest,
      storeGen:existing.active.generation
    })
  }
  const aad=anchorAad({profileId,prefix,origin,generation})
  const cipher=await seal(masterKey,raw,aad)
  // Verify decryption round-trip before persisting.
  const verifyPlain=await unseal(masterKey,cipher,aad)
  try{
    check(verifyPlain.length===raw.length && await anchorV2Digest(prefix,verifyPlain)===digest)
  }finally{
    verifyPlain.fill(0)
    raw.fill(0)
  }
  const nextEntry={
    generation,
    count:hashes.size,
    clock,
    digest,
    savedAt:Date.now(),
    cipher
  }
  // Keep previous generation if it differs from the new one.
  const previous=existing?.active && existing.active.generation!==generation ? existing.active : existing?.previous ?? null
  await backend.set(key,{schema:SCHEMA_VERSION,active:nextEntry,previous})
  // Read-back verification before returning metadata for the profile CAS pointer.
  const stored=await backend.get(key)
  check(stored?.schema===SCHEMA_VERSION && stored?.active?.generation===generation &&
    stored?.active?.digest===digest && stored?.active?.count===hashes.size,
    'Vérification après écriture du repère local v2 échouée.')
  return Object.freeze({
    version:2,
    count:hashes.size,
    clock,
    digest,
    storeGen:generation
  })
}

// Load and authenticate the v2 anchor payload matching expectedGen (or a strictly
// newer authenticated active generation written by another active instance on the same device).
export async function loadLocalAnchor(masterKey,identity,{expectedGen,expectedDigest,expectedCount,backend=defaultAnchorBackend()}={}){
  const {profileId,prefix,origin}=identity
  const key=await anchorScopeKey(identity)
  const record=await backend.get(key)
  if(!record || record.schema!==SCHEMA_VERSION) return null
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
  const exactCandidates=[]
  if(expectedGen){
    if(record.active?.generation===expectedGen) exactCandidates.push(record.active)
    if(record.previous?.generation===expectedGen) exactCandidates.push(record.previous)
  }else{
    if(record.active) exactCandidates.push(record.active)
    if(record.previous) exactCandidates.push(record.previous)
  }
  for(const entry of exactCandidates){
    const decoded=await tryDecrypt(entry,true)
    if(decoded) return decoded
  }
  // If another instance of the same account on this device rotated generations rapidly
  // during an active parallel upload, accept the strictly newer authenticated active anchor.
  if(expectedGen && record.active && record.active.generation!==expectedGen){
    const newer=await tryDecrypt(record.active,false)
    if(newer) return newer
  }
  return null
}

export async function clearLocalAnchor(identity,backend=defaultAnchorBackend()){
  const key=await anchorScopeKey(identity)
  await backend.del(key)
}
