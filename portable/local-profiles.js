import {encodeProfile,decodeProfile} from './windows-profiles.js'
import * as wasm from './argon2.js'
import {randomId,seal,unseal} from './crypto.js'
import {legacyId,identityV1,parseReference} from './vault-identity.js'
import {normalize} from './s3.js'
import {isSubsetAnchor} from './local-anchor.js'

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
        const abort=()=>{
          // A completion event may already be queued when the session closes.
          try{tx.abort()}catch{}
        }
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
// Share the strict, manual-only envelope format with the Windows launcher.
export async function exportWebProfile({id,generation,importing}){
  check(!bridge)
  if(importing){
    check(candidate?.id===id && candidate.generation===generation)
    return encodeProfile(candidate)
  }
  return encodeProfile(current(await transact(),id,generation))
}
// A transferred envelope is only a candidate until the owner session has
// authenticated its remote identity and journal. Never persist it on selection.
let candidate
globalThis.addEventListener?.('pagehide',()=>{candidate=undefined})
export async function importWebProfile(text){
  const profile=decodeProfile(text)
  const rows=await transact()
  const existing=rows.find(row=>row.id===profile.id)
  check(existing ? encodeProfile(existing)===text : rows.length<32)
  candidate=existing?undefined:profile
  if(existing) await touchProfile(existing.id,existing.generation)
}
export async function listProfiles(){
  const rows=await transact()
  if(candidate && rows.some(row=>row.id===candidate.id)) candidate=undefined
  return candidate?[{...header(candidate),importing:true},...rows.map(header)]:rows.map(header)
}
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

function anchor(value){
  if(value===undefined) return
  if(value?.version===2){
    const {version,count,clock,digest,storeGen}=value
    check(Object.keys(value).length===5 && valid(digest) &&
      typeof storeGen==='string' && /^[0-9a-f]{16,64}$/.test(storeGen) &&
      [count,clock].every(n=>Number.isSafeInteger(n) && n>=0))
    return {version,count,clock,digest,storeGen}
  }
  const {version,count,clock,digest}=value
  check(version===1 && Object.keys(value).length===4 && valid(digest) &&
    [count,clock].every(n=>Number.isSafeInteger(n) && n>=0))
  return {version,count,clock,digest}
}
const pending=new WeakMap()
const opened=new WeakMap()
function current(rows,id,generation){
  const row=rows.find(r=>r.id===id)
  check(row && row.generation===generation)
  return row
}
async function matchingVault(row,password,identity,fingerprint,location,move,signal){
  signal?.throwIfAborted()
  const key=await derive(password,row.salt)
  signal?.throwIfAborted()
  let data
  try{data=await unseal(key,bytes(row.ciphertext),context(row))}
  catch(error){
    if(error.name==='OperationError') return false
    throw error
  }
  try{
    const old=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    return old.access==='owner' && old.identity.prefix===identity.prefix &&
      old.identity.id===identity.id && old.fingerprint===fingerprint &&
      (move || old.location.url===location.url)
  }finally{data.fill(0)}
}

export async function prepareProfile(config,password,{auto=false,id,generation,journalAnchor,fingerprint,signal,reference=config.reference,move=false}={}){
  const replacing=id!==undefined
  if(!replacing) id=randomId()
  journalAnchor=anchor(journalAnchor)
  check(valid(id) && valid(fingerprint) && typeof auto==='boolean' && !config.sessionToken)
  const catalog=await transact(undefined,signal)
  const previous=catalog.find(r=>r.id===id)
  check(replacing ? previous && previous.generation===generation : !previous && generation===undefined)
  const location=normalize(config)
  const identity=reference!==undefined ? parseReference(reference) : identityV1(await legacyId(location))
  // The catalogue has opaque random IDs. Check one envelope at a time
  // (at most 32) rather than publishing a stable cross-device vault tag.
  for(const candidate of replacing && !move?[previous]:catalog){
    if(replacing && previous===candidate){
      check(await matchingVault(candidate,password,identity,fingerprint,location,move===true,signal))
    }else if(await matchingVault(candidate,password,identity,fingerprint,location,false,signal)){
      throw Object.assign(new Error('Ce coffre possède déjà un profil sur cet appareil.'),{code:'existing_profile'})
    }
  }
  // An unconfirmed native write must never authorize an automatic launch.
  check(!auto || bridge)
  const row={version:1,id,generation:randomId(),salt:randomId().slice(0,32),auto,suspended:auto}
  signal?.throwIfAborted()
  const key=await derive(password,row.salt)
  signal?.throwIfAborted()
  const data=encoder.encode(JSON.stringify({identity,reference,location,access:'owner',fingerprint,journalAnchor}))
  try {
    row.ciphertext=hex(await seal(key,data,context(row)))
    // Verify the exact serialized envelope before publishing the new generation.
    const decoded=await unseal(key,bytes(row.ciphertext),context(row))
    try{check(decoded.length===data.length && decoded.every((value,i)=>value===data[i]))}
    finally{decoded.fill(0)}
    signal?.throwIfAborted()
  } finally {data.fill(0)}
  validate([row])
  const generations=new Map(catalog.map(item=>[item.id,item.generation]))
  pending.set(row,{previous,signal,key,generations})
  return Object.freeze(row)
}
export async function saveProfile(row,{signal}={}){
  check(pending.has(row))
  const state=pending.get(row)
  pending.delete(row)
  await transact(rows=>{
    state.signal?.throwIfAborted()
    check(rows.length===state.generations.size && rows.every(item=>state.generations.get(item.id)===item.generation))
    const current=rows.find(r=>r.id===row.id)
    check(current?.generation===state.previous?.generation && current?.suspended===state.previous?.suspended &&
      current?.auto===state.previous?.auto && current?.ciphertext===state.previous?.ciphertext)
    return [row,...rows.filter(r=>r!==current)]
  },signal??state.signal)
  if(!bridge){
    // Retention is advisory. Denial must not mask a committed transaction.
    try{void navigator.storage?.persist?.().catch(()=>{})}catch{}
  }
  const profile=header(row)
  opened.set(profile,{row,key:state.key})
  return profile
}
export async function unlockProfile(id,password,generation,profile){
  const staged=profile?.importing===true
  const row=staged?candidate:(await transact()).find(r=>r.id===id)
  check(row?.id===id)
  check(row && (generation===undefined || generation===row.generation))
  const key=await derive(password,row.salt)
  const data=await unseal(key,bytes(row.ciphertext),context(row))
  try {
    const {identity,reference,location,access,fingerprint,journalAnchor}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
    const config=normalize(location)
    const expected=reference===undefined ? identityV1(await legacyId(config)) : parseReference(reference)
    check(access==='owner' && valid(fingerprint) && identity.version===expected.version &&
      identity.prefix===expected.prefix && identity.id===expected.id)
    const rows=await transact()
    if(staged) check(candidate===row && !rows.some(r=>r.id===id))
    const latest=staged?candidate:current(rows,id,row.generation)
    check(latest.ciphertext===row.ciphertext && latest.auto===row.auto && latest.suspended===row.suspended)
    if(journalAnchor!==undefined) config.journalAnchor=anchor(journalAnchor)
    if(profile){
      check(profile.id===id && profile.generation===row.generation)
      opened.set(profile,{row,key,fingerprint})
    }
    return reference===undefined ? {...config,fingerprint} : {...config,fingerprint,reference}
  } finally {data.fill(0)}
}
export async function forgetProfile(id,generation){
  if(candidate?.id===id && candidate.generation===generation){
    candidate=undefined
    return
  }
  await transact(rows=>{
    const row=current(rows,id,generation)
    return rows.filter(r=>r!==row)
  })
}
// Opt in on an existing, unlocked owner profile. Keep the native password
// unusable until the caller has confirmed the keyring write for this generation.
export async function authorizeAuto(profile,session){
  const state=opened.get(profile)
  check(bridge && state && session.access==='owner' && !session.locked &&
    !profile.auto && !profile.suspended && profile.id===state.row.id && profile.generation===state.row.generation)
  await flushProfile(session)
  await updateAnchor(profile,session)
  await transact(rows=>{
    const row=current(rows,profile.id,profile.generation)
    check(!session.locked && opened.get(profile)===state && row.ciphertext===state.row.ciphertext &&
      !row.auto && !row.suspended)
    row.auto=row.suspended=true
    return [row,...rows.filter(r=>r!==row)]
  },session.signal)
  profile.auto=profile.suspended=true
}
export async function setAuto(id,auto,suspended=false,generation){
  await transact(rows=>{
    const row=current(rows,id,generation)
    check(!auto || row.auto)
    Object.assign(row,{auto,suspended})
    return rows
  })
}
export async function touchProfile(id,generation,profile,session){
  if(profile?.importing){
    const state=opened.get(profile)
    check(state && session?.access==='owner' && !session.locked &&
      state.fingerprint===await session.localFingerprint())
    await transact(rows=>{
      check(candidate===state.row && candidate.id===id && candidate.generation===generation &&
        !session.locked && !rows.some(r=>r.id===id))
      return [candidate,...rows]
    },session.signal)
    if(candidate===state.row) candidate=undefined
    delete profile.importing
    return
  }
  await transact(rows=>{
    const row=current(rows,id,generation)
    return [row,...rows.filter(r=>r!==row)]
  })
}

export function classifyAnchorError(error){
  if(!error) return 'unknown'
  if(error.anchorCode) return error.anchorCode
  if(error.name==='QuotaExceededError') return 'storage_full'
  if(error.name==='AbortError' || error.name==='TimeoutError') return 'timeout'
  if(error.status===401 || error.status===403) return 'permission_denied'
  if(/verrou|busy|lock/i.test(error.message||'')) return 'lock_busy'
  if(/conflit|conflict/i.test(error.message||'')) return 'conflict'
  if(/altér|corrupt|invalide/i.test(error.message||'')) return 'corrupted'
  return 'unknown'
}

// Never retain the password or an unencrypted profile. The AES key lives
// only while the matching owner session is active, outside the catalogue.
export async function updateAnchor(profile,session){
  const state=opened.get(profile)
  check(state && session.access==='owner' && !session.locked)
  const {key}=state
  const computeNext=async()=>{
    const raw=typeof session.saveJournalAnchorV2==='function'
      ? await session.saveJournalAnchorV2(profile.id)
      : await session.journalAnchor()
    const next=anchor(raw)
    check(next)
    return next
  }
  const decryptAndVerify=async(targetRow)=>{
    const data=await unseal(key,bytes(targetRow.ciphertext),context(targetRow))
    let value
    try {value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}
    finally {data.fill(0)}
    check(value.identity.prefix===session.reference && value.location.url===session.coordinates.url &&
      value.fingerprint===await session.localFingerprint())
    return value
  }
  // Audit B3: compare actual (id, hash) sets instead of count alone!
  // Returns 'adopt_prev' | 'publish_next' | 'diverge' | 'unknown'.
  const compareSets=async(prevMeta,nextMeta)=>{
    if(prevMeta?.version!==2 || nextMeta?.version!==2) return 'unknown'
    if(prevMeta.count===nextMeta.count && prevMeta.digest===nextMeta.digest && prevMeta.clock===nextMeta.clock) return 'adopt_prev'
    if(typeof session.loadJournalAnchorV2!=='function' || typeof session.journalHashesSnapshot!=='function') return 'unknown'
    const prevLoaded=await session.loadJournalAnchorV2(profile.id,prevMeta)
    if(!prevLoaded) return 'unknown'
    const curHashes=session.journalHashesSnapshot()
    const curInPrev=isSubsetAnchor(curHashes,prevLoaded.hashes)
    const prevInCur=isSubsetAnchor(prevLoaded.hashes,curHashes)
    if(curInPrev && !prevInCur) return 'adopt_prev'
    if(curInPrev && prevInCur) return 'adopt_prev'
    if(prevInCur) return 'publish_next'
    return 'diverge'
  }
  const attemptUpdate=async(retriesLeft)=>{
    const {row}=state
    const next=await computeNext()
    const value=await decryptAndVerify(row)
    const previous=anchor(value.journalAnchor)
    const relation=await compareSets(previous,next)
    if(relation==='diverge'){
      if(retriesLeft<=0 || typeof session.refresh!=='function'){
        throw Object.assign(new Error('Ensembles de repères divergents.'),{anchorCode:'conflict'})
      }
      await session.refresh(undefined,false,session.signal)
      return attemptUpdate(retriesLeft-1)
    }
    if(relation==='adopt_prev'){
      const rows=await transact(undefined,session.signal)
      const latest=rows.find(r=>r.id===row.id)
      check(latest && latest.generation===row.generation)
      if(latest.ciphertext===row.ciphertext) return
      state.row={...latest}
      return attemptUpdate(retriesLeft-1)
    }
    let ciphertext=row.ciphertext
    const upgraded=previous?.version===1 && next.version===2
    const sameAnchor=previous && previous.version===next.version && previous.count===next.count &&
      previous.digest===next.digest && previous.clock===next.clock && previous.storeGen===next.storeGen
    if(!previous || next.count!==previous.count || upgraded || relation==='publish_next'){
      check(!previous || (next.count>=previous.count && (next.count>previous.count || upgraded || relation==='publish_next') && next.clock>=previous.clock))
      const plain=encoder.encode(JSON.stringify({...value,journalAnchor:next}))
      try {ciphertext=hex(await seal(key,plain,context(row)))}
      finally {plain.fill(0)}
    }else if(!sameAnchor){
      check(previous.digest===next.digest && previous.clock===next.clock)
    }
    session.signal.throwIfAborted()
    const verify=rows=>{
      const latest=current(rows,row.id,row.generation)
      check(latest.ciphertext===row.ciphertext)
      return latest
    }
    try{
      if(ciphertext===row.ciphertext){
        verify(await transact(undefined,session.signal))
        return
      }
      await transact(rows=>{
        verify(rows).ciphertext=ciphertext
        return rows
      },session.signal)
      state.row={...row,ciphertext}
    }catch(error){
      // Audit B2/B3: on CAS conflict with another active instance of the same profile generation,
      // re-read, verify identity, compare ACTUAL sets (never count alone!), adopt if superset,
      // or refresh from S3 to build the validated union and retry.
      if(retriesLeft<=0 || typeof session.refresh!=='function') throw error
      const rows=await transact(undefined,session.signal)
      const latest=rows.find(r=>r.id===row.id)
      // Respect explicit forget or generation rotation.
      if(!latest || latest.generation!==row.generation || latest.ciphertext===row.ciphertext) throw error
      const latestVal=await decryptAndVerify(latest)
      const latestAnchor=anchor(latestVal.journalAnchor)
      state.row={...latest}
      const latestRel=await compareSets(latestAnchor,next)
      if(latestRel==='adopt_prev') return
      await session.refresh(undefined,false,session.signal)
      return attemptUpdate(retriesLeft-1)
    }
  }
  await attemptUpdate(5)
}

// Re-encrypt the active local profile after an owner password rotation (Audit E4).
export async function rotateProfilePassword(profile,session,newPassword,newFingerprint){
  const state=opened.get(profile)
  check(state && session.access==='owner' && !session.locked && valid(newFingerprint))
  const {row,key:oldKey}=state
  const oldData=await unseal(oldKey,bytes(row.ciphertext),context(row))
  let value
  try{ value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(oldData)) }
  finally{ oldData.fill(0) }
  check(value.identity.prefix===session.reference && value.location.url===session.coordinates.url)
  const nextAnchor=typeof session.saveJournalAnchorV2==='function'
    ? await session.saveJournalAnchorV2(profile.id).catch(()=>value.journalAnchor)
    : value.journalAnchor
  const nextRow={
    version:1,
    id:row.id,
    generation:randomId(),
    salt:randomId().slice(0,32),
    auto:row.auto,
    suspended:row.auto // Require fresh keyring confirmation on auto-login
  }
  const newKey=await derive(newPassword,nextRow.salt)
  const plain=encoder.encode(JSON.stringify({...value,fingerprint:newFingerprint,journalAnchor:nextAnchor}))
  try{
    nextRow.ciphertext=hex(await seal(newKey,plain,context(nextRow)))
    const checkPlain=await unseal(newKey,bytes(nextRow.ciphertext),context(nextRow))
    try{ check(checkPlain.length===plain.length && checkPlain.every((b,i)=>b===plain[i])) }
    finally{ checkPlain.fill(0) }
  }finally{ plain.fill(0) }
  validate([nextRow])
  await transact(rows=>{
    const latest=current(rows,row.id,row.generation)
    return [nextRow,...rows.filter(r=>r!==latest)]
  },session.signal)
  profile.generation=nextRow.generation
  profile.suspended=nextRow.suspended
  opened.set(profile,{row:nextRow,key:newKey,fingerprint:newFingerprint})
  return header(nextRow)
}

// Explicit rebaseline of a profile's journal anchor (Audit J2).
// Requires re-authentication with password and matching profile generation.
export async function replaceProfileAnchor(id,password,generation,nextAnchor,profile){
  const validated=anchor(nextAnchor)
  check(validated)
  const rows=await transact()
  const staged=profile?.importing===true
  const row=staged?candidate:current(rows,id,generation)
  if(staged) check(row && row.id===id && row.generation===generation &&
    opened.get(profile)?.row===row && !rows.some(item=>item.id===id))
  const key=await derive(password,row.salt)
  const data=await unseal(key,bytes(row.ciphertext),context(row))
  let value
  try{ value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)) }
  finally{ data.fill(0) }
  const plain=encoder.encode(JSON.stringify({...value,journalAnchor:validated}))
  let ciphertext
  try{ ciphertext=hex(await seal(key,plain,context(row))) }
  finally{ plain.fill(0) }
  // Keep the new reference volatile until the next successful owner login.
  if(staged){
    const latest=await transact()
    check(candidate===row && !latest.some(item=>item.id===id))
    candidate={...row,ciphertext}
    opened.delete(profile)
    return validated
  }
  await transact(all=>{
    const latest=current(all,id,generation)
    check(latest.ciphertext===row.ciphertext)
    latest.ciphertext=ciphertext
    return all
  })
  return validated
}

const flushers=new WeakMap()
const activeFlushers=new Set()
export async function flushProfiles(){
  const results=await Promise.allSettled([...activeFlushers].map(flush=>flush()))
  await queue
  return results.every(result=>result.status==='fulfilled')
}
export async function flushProfile(session){
  await flushers.get(session)?.()
}
export function watchProfile(profile,session,onError=()=>{},onRecovered=()=>{}){
  session.signal.throwIfAborted()
  session.bindUploadProfile?.(profile.id)
  let timer, retryTimer, retryCount=0, hadError=false
  let work=updateAnchor(profile,session)
  const runUpdate=()=>{
    work=work.catch(()=>{}).then(async()=>{
      if(session.locked) return
      await updateAnchor(profile,session)
      retryCount=0
      if(hadError){
        hadError=false
        if(!session.locked) onRecovered(profile.generation)
      }
    })
    return work
  }
  function schedule(delayMs=2000){
    if(session.locked || timer!==undefined) return
    timer=setTimeout(()=>{
      timer=undefined
      runUpdate().catch(err=>{
        if(session.locked) return
        const code=classifyAnchorError(err)
        hadError=true
        onError(err,code)
        // Audit B5: bounded jittered retry on transient lock/conflict even without another journal change.
        if((code==='conflict' || code==='lock_busy') && retryCount<3){
          retryCount++
          const backoff=1500*retryCount+Math.floor(Math.random()*500)
          clearTimeout(retryTimer)
          retryTimer=setTimeout(()=>{ retryTimer=undefined; schedule(0) },backoff)
        }
      })
    },delayMs)
  }
  function flush(){
    clearTimeout(retryTimer)
    retryTimer=undefined
    if(timer!==undefined){
      clearTimeout(timer)
      timer=undefined
      return runUpdate()
    }
    return work
  }
  flushers.set(session,flush)
  activeFlushers.add(flush)
  const unsubscribe=session.onJournalChange(()=>schedule(2000))
  session.signal.addEventListener('abort',()=>{
    clearTimeout(timer)
    clearTimeout(retryTimer)
    flushers.delete(session)
    activeFlushers.delete(flush)
    opened.delete(profile)
    unsubscribe()
  },{once:true})
  return work
}
