// Encrypted local index per profile (Solution 1 — Cahier consolidé 04).
// Stores authenticated folder pages, event ID index, and continuity metadata.
// Never stores plaintext names, paths, secrets, thumbnails, or history.
// Clearing this index NEVER touches the profile security anchor, pending transfers, or S3.
import {seal,unseal,sha256} from './crypto.js'

const SCHEMA_VERSION=1
const DB_NAME='guuu-local-index-v1'
const STORE_NAME='snapshots'
const utf8=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})

function encode(value){ return utf8.encode(JSON.stringify(value)) }
function decode(bytes){ return JSON.parse(decoder.decode(bytes)) }

function indexAad({profileId, prefix, origin, rightsContext='uniform', generation}){
  return 'GUUU-local-index-v1|'+JSON.stringify([SCHEMA_VERSION,profileId,prefix,origin,rightsContext,String(generation)])
}

async function scopeKey({profileId, prefix, origin}){
  return 'guuu.index.v1.'+await sha256(JSON.stringify([SCHEMA_VERSION,profileId,prefix,origin]))
}

export function bytesToBase64(bytes){
  let bin=''
  const chunk=32768
  for(let i=0;i<bytes.length;i+=chunk){
    bin+=String.fromCharCode(...bytes.subarray(i,i+chunk))
  }
  return btoa(bin)
}
export function base64ToBytes(text){
  const bin=atob(text)
  const out=new Uint8Array(bin.length)
  for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i)
  return out
}

// Persistent native disk backend for ephemeral WebKitGTK (Fedora Drive).
export function createNativeStateBackend(bridge=globalThis.guuuLocalState){
  return {
    async get(key){
      const raw=await bridge('get',key)
      if(!raw) return null
      const parsed=decode(base64ToBytes(raw))
      if(parsed?.active?.cipher) parsed.active.cipher=base64ToBytes(parsed.active.cipher)
      if(parsed?.previous?.cipher) parsed.previous.cipher=base64ToBytes(parsed.previous.cipher)
      return parsed
    },
    async set(key,record){
      const copy={
        schema:record.schema,
        active:record.active ? {...record.active,cipher:bytesToBase64(record.active.cipher)} : null,
        previous:null // Keep native payload compact (one active generation per file)
      }
      await bridge('set',key,bytesToBase64(encode(copy)))
    },
    async del(key){
      await bridge('remove',key)
    }
  }
}

// Default storage backend: IndexedDB in browsers, in-memory Map fallback for Node/tests.
export function createMemoryIndexBackend(){
  const map=new Map()
  return {
    async get(key){ return map.get(key) ?? null },
    async compareSet(key,previous,record){
      if(!sameHead(map.get(key),previous)) throw concurrent()
      return this.set(key,record)
    },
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

const concurrent=()=>new Error('Catalogue modifié ailleurs. Rouvrez Médias.')
function sameHead(left,right){
  if(!left || !right) return !left && !right
  const a=left.active?.cipher,b=right.active?.cipher
  return a instanceof Uint8Array && b instanceof Uint8Array && a.length===b.length && a.every((v,i)=>v===b[i])
}
export function createIdbIndexBackend(){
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
    async compareSet(key,previous,record){
      const db=await openIdb()
      try{
        await new Promise((resolve,reject)=>{
          const tx=db.transaction(STORE_NAME,'readwrite')
          const store=tx.objectStore(STORE_NAME)
          const read=store.get(key)
          tx.oncomplete=()=>resolve()
          tx.onabort=()=>reject(tx.error||concurrent())
          read.onsuccess=()=>{
            if(!sameHead(read.result,previous)){tx.abort();return}
            store.put(record,key)
          }
        })
      }finally{db.close()}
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

export function defaultIndexBackend(){
  if(typeof globalThis.guuuLocalState==='function') return createNativeStateBackend()
  return typeof indexedDB!=='undefined' ? createIdbIndexBackend() : createMemoryIndexBackend()
}

// Build folder-paged projection from verified event map.
export function buildPagedProjection(events){
  const pages=new Map() // parentId -> array of entry summaries
  const eventIds=[]
  for(const [id,ev] of events){
    eventIds.push(id)
    const parent=ev.parent ?? ''
    if(!pages.has(parent)) pages.set(parent,[])
    pages.get(parent).push(ev)
  }
  eventIds.sort()
  return {pages:Object.fromEntries(pages),eventIds}
}

// Atomically save an encrypted local index generation.
// Uses the non-extractable masterKey directly with domain-separated AAD (no exportKey).
export async function saveLocalIndex(masterKey, identity, payload, backend=defaultIndexBackend()){
  const {profileId,prefix,origin,rightsContext='uniform',guest=false}=identity
  if(guest) throw new Error('Les sessions invitées sont exclues de l’index local.')
  const key=await scopeKey(identity)
  const generation=String(payload.generation ?? 1)
  const aad=indexAad({profileId,prefix,origin,rightsContext,generation})
  const dataBytes=encode({
    schema:SCHEMA_VERSION,
    identity:{profileId,prefix,origin,rightsContext},
    generation,
    remoteRef:payload.remoteRef ?? null,
    anchor:payload.anchor ?? null,
    projectionHash:payload.projectionHash,
    eventCount:payload.eventCount ?? 0,
    validatedAt:payload.validatedAt ?? Date.now(),
    pages:payload.pages ?? {},
    eventIds:payload.eventIds ?? [],
    records:payload.records ?? [],
    hashes:payload.hashes ?? [],
    versions:payload.versions ?? []
  })
  let cipher
  try{
    cipher=await seal(masterKey,dataBytes,aad)
  }finally{
    dataBytes.fill(0)
  }
  const existing=await backend.get(key)
  const record={
    schema:SCHEMA_VERSION,
    active:{
      generation,
      remoteRef:payload.remoteRef ?? null,
      rightsContext,
      eventCount:payload.eventCount ?? 0,
      validatedAt:payload.validatedAt ?? Date.now(),
      sizeBytes:cipher.length,
      cipher
    },
    previous:existing?.active ?? null
  }
  await backend.set(key,record)
  return {
    generation,
    eventCount:record.active.eventCount,
    validatedAt:record.active.validatedAt,
    sizeBytes:cipher.length
  }
}

// Load and decrypt the active local index generation, verifying identity, rightsContext, and integrity.
export async function loadLocalIndex(masterKey, identity, backend=defaultIndexBackend()){
  const {profileId,prefix,origin,rightsContext='uniform',guest=false}=identity
  if(guest) return null
  const key=await scopeKey(identity)
  const record=await backend.get(key)
  if(!record || record.schema!==SCHEMA_VERSION || !record.active?.cipher) return null
  const {generation,cipher}=record.active
  if(record.active.rightsContext!==rightsContext) return null
  const aad=indexAad({profileId,prefix,origin,rightsContext,generation})
  let plain
  try{
    plain=await unseal(masterKey,cipher,aad)
  }catch{
    // Corrupted or wrong-key local copy: isolate without throwing raw crypto error
    return {corrupted:true,generation}
  }
  try{
    const parsed=decode(plain)
    if(parsed.schema!==SCHEMA_VERSION) return {corrupted:true,generation}
    if(parsed.identity?.profileId!==profileId || parsed.identity?.prefix!==prefix ||
       parsed.identity?.origin!==origin || parsed.identity?.rightsContext!==rightsContext){
      return {corrupted:true,generation}
    }
    return {
      corrupted:false,
      generation:parsed.generation,
      remoteRef:parsed.remoteRef,
      anchor:parsed.anchor,
      projectionHash:parsed.projectionHash,
      eventCount:parsed.eventCount,
      validatedAt:parsed.validatedAt,
      sizeBytes:cipher.length,
      pages:parsed.pages,
      eventIds:parsed.eventIds,
      records:parsed.records,
      hashes:parsed.hashes ?? [],
      versions:parsed.versions ?? []
    }
  }catch{
    return {corrupted:true,generation}
  }finally{
    plain.fill(0)
  }
}

// Read only non-sensitive header metadata (no decryption required, no file names exposed).
export async function inspectLocalIndex(identity, backend=defaultIndexBackend()){
  if(identity?.guest) return null
  const key=await scopeKey(identity)
  const record=await backend.get(key)
  if(!record?.active) return null
  return {
    schema:record.schema,
    generation:record.active.generation,
    remoteRef:record.active.remoteRef,
    eventCount:record.active.eventCount,
    validatedAt:record.active.validatedAt,
    sizeBytes:record.active.sizeBytes
  }
}

// Clear only the local presentation/index cache.
// Never touches profile security anchor, pending uploads, or remote S3 objects.
export async function clearLocalIndex(identity, backend=defaultIndexBackend()){
  const key=await scopeKey(identity)
  await backend.del(key)
}

// GTK's shared state.json must stay small even when a media catalogue grows.
// Segments already carry authenticated ciphertext and never enter WebKit storage.
export function catalogBackend(identity,bridge=globalThis.guuuLocalState,native=globalThis.guuuCatalogSegments){
  if(!native||typeof bridge!=='function') return defaultIndexBackend()
  const profile=identity.nativeProfile||identity.profileId
  if(!/^[a-f0-9]{64}$/.test(profile)) throw Error('Profil média invalide.')
  const legacy=createNativeStateBackend(bridge)
  const address=key=>{
    if(!/^guuu\.index\.v1\.[a-f0-9]{64}$/.test(key)) throw Error('Segment invalide.')
    return 'guuu.catalog.v1.'+profile+'.'+key.slice(-64)
  }
  return {
    async get(key){
      const raw=await bridge('get',address(key))
      if(raw) return {schema:1,active:{cipher:base64ToBytes(raw)}}
      // Only a missing segment can use the revision 28 fallback.
      const previous=await legacy.get(key)
      return previous?{...previous,legacyCatalog:true}:null
    },
    async compareSet(key,previous,record){
      const prior=previous&&!previous.legacyCatalog?bytesToBase64(previous.active.cipher):''
      try{
        await bridge('set',address(key),bytesToBase64(record.active.cipher),await sha256(prior))
      }catch(error){
        const actual=await bridge('get',address(key))
        if((actual||'')!==prior) throw concurrent()
        throw error
      }
    },
    async set(key,record){
      await bridge('set',address(key),bytesToBase64(record.active.cipher))
    },
    async del(key){await bridge('remove',address(key))}
  }
}
