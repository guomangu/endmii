import * as wasm from './argon2.js'
import {randomId,seal,unseal} from './crypto.js'
import {legacyId,identityV1,parseReference} from './vault-identity.js'
import {normalize} from './s3.js'

const encoder=new TextEncoder()
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
const bytes=value=>Uint8Array.from(value.match(/../g),pair=>parseInt(pair,16))
const valid=id=>typeof id==='string' && /^[0-9a-f]{64}$/.test(id)
function check(ok){
  if(!ok) throw new Error('Profil local invalide ou indisponible.')
}
const header=({id,generation,auto,suspended})=>({id,generation,auto,suspended})
function validate(rows){
  check(Array.isArray(rows) && rows.length<=32 && new Set(rows.map(r=>r.id)).size===rows.length)
  for(const r of rows){
    check(Object.keys(r).length===7 && valid(r.id) && valid(r.generation) && r.version===1 &&
      typeof r.auto==='boolean' && typeof r.suspended==='boolean' &&
      typeof r.salt==='string' && /^[a-f0-9]{32}$/.test(r.salt) &&
      typeof r.ciphertext==='string' && r.ciphertext.length<=16384 &&
      /^(?:[0-9a-f]{2}){30,8192}$/.test(r.ciphertext))
  }
  return rows
}

// A single transaction serializes catalogue and ciphertext updates across tabs.
function web(change,signal){
  check(globalThis.isSecureContext)
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('guuu-local-profiles',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('profiles')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      let tx,rows
      try {
        signal?.throwIfAborted()
        tx=db.transaction('profiles',change?'readwrite':'readonly')
        const abort=()=>tx.abort()
        signal?.addEventListener('abort',abort,{once:true})
        tx.onabort=()=>{signal?.removeEventListener('abort',abort);reject(new Error('Transaction locale annulée.'))}
        tx.oncomplete=()=>{signal?.removeEventListener('abort',abort);resolve(rows)}
        const store=tx.objectStore('profiles')
        const read=store.get('owners')
        read.onsuccess=()=>{
          try {
            rows=validate(read.result??[])
            if(!change) return
            rows=validate(change(rows))
            store.put(rows,'owners')
            const verify=store.get('owners')
            verify.onsuccess=()=>{
              if(JSON.stringify(verify.result)!==JSON.stringify(rows)) tx.abort()
            }
          } catch(error){tx.abort();reject(error)}
        }
      } catch(error){reject(error)}
      finally {db.close()}
    }
  })
}

let bridge,queue=Promise.resolve()
export function setProfileBridge(handler){
  check(typeof handler==='function')
  bridge=handler
}
function transact(change,signal){
  if(!bridge) return web(change,signal)
  const task=queue.then(async()=>{
    signal?.throwIfAborted()
    const rows=validate(await bridge('readProfiles'))
    if(!change) return rows
    const next=validate(change(rows))
    signal?.throwIfAborted()
    check(await bridge('writeProfiles',next)===true)
    const saved=validate(await bridge('readProfiles'))
    check(saved.length===next.length && next.every((r,i)=>Object.keys(r).every(k=>r[k]===saved[i][k])))
    return saved
  })
  queue=task.catch(()=>{})
  return task
}
export async function listProfiles(){return (await transact()).map(header)}
const context=r=>JSON.stringify(['GUUU-local-owner',r.version,r.id,r.generation,r.salt,'argon2id',65536,3,1])
async function derive(password,salt){
  check(typeof password==='string' && password.length<=4096 && Array.from(password).length>=12 &&
    !/[\uD800-\uDFFF]/u.test(password))
  const input=encoder.encode(password)
  let raw
  try {
    raw=await (globalThis.hashwasm||wasm.default).argon2id({password:input,salt:bytes(salt),
      memorySize:65536,iterations:3,parallelism:1,hashLength:32,outputType:'binary'})
    return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  } finally {input.fill(0);raw?.fill(0)}
}

const pending=new WeakMap()
export async function prepareProfile(config,password,{auto=false,id=randomId(),fingerprint,signal,reference=config.reference}={}){
  check(valid(id) && valid(fingerprint) && typeof auto==='boolean' && !config.sessionToken)
  const previous=(await transact(undefined,signal)).find(r=>r.id===id)
  const location=normalize(config)
  const identity=reference!==undefined ? parseReference(reference) : identityV1(await legacyId(location))
  const row={version:1,id,generation:randomId(),salt:randomId().slice(0,32),auto,suspended:false}
  signal?.throwIfAborted()
  const key=await derive(password,row.salt)
  signal?.throwIfAborted()
  const data=encoder.encode(JSON.stringify({identity,reference,location,access:'owner',fingerprint}))
  try {row.ciphertext=hex(await seal(key,data,context(row)))}
  finally {data.fill(0)}
  validate([row])
  pending.set(row,{previous,signal})
  return Object.freeze(row)
}
export async function saveProfile(row,{signal}={}){
  check(pending.has(row))
  const state=pending.get(row)
  pending.delete(row)
  await transact(rows=>{
    state.signal?.throwIfAborted()
    const current=rows.find(r=>r.id===row.id)
    check(current?.generation===state.previous?.generation && current?.suspended===state.previous?.suspended &&
      current?.auto===state.previous?.auto)
    return [row,...rows.filter(r=>r!==current)]
  },signal??state.signal)
  if(!bridge) navigator.storage?.persist?.().catch(()=>{})
  return header(row)
}
export async function unlockProfile(id,password,generation){
  const row=(await transact()).find(r=>r.id===id)
  check(row && (!generation || generation===row.generation))
  const key=await derive(password,row.salt)
  const data=await unseal(key,bytes(row.ciphertext),context(row))
  try {
    const {identity,reference,location,access,fingerprint}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    const config=normalize(location)
    const expected=reference===undefined ? identityV1(await legacyId(config)) : parseReference(reference)
    check(access==='owner' && valid(fingerprint) && identity.version===expected.version &&
      identity.prefix===expected.prefix && identity.id===expected.id)
    check((await listProfiles()).some(r=>r.id===id && r.generation===row.generation))
    return reference===undefined ? {...config,fingerprint} : {...config,fingerprint,reference}
  } finally {data.fill(0)}
}
export async function forgetProfile(id){
  check(valid(id))
  await transact(rows=>rows.filter(r=>r.id!==id))
}
export async function setAuto(id,auto,suspended=false){
  await transact(rows=>{
    const row=rows.find(r=>r.id===id)
    check(row)
    Object.assign(row,{auto,suspended})
    return rows
  })
}
export async function touchProfile(id){
  await transact(rows=>{
    const row=rows.find(r=>r.id===id)
    check(row)
    return [row,...rows.filter(r=>r!==row)]
  })
}
