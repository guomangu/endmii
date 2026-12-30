import {seal,unseal,sha256} from '../crypto.js'

const namespace='guuu-team-outbox-v1'
const maxPreview=2*1024*1024
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
function check(ok){
  if(!ok) throw Error('File locale invalide ou trop volumineuse.')
}

function connect(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(namespace,1)
    request.onupgradeneeded=()=>request.result.createObjectStore('queues')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}

// Epochs get separate queues so that a later kit can neither publish nor erase
// previous edits. One writer per device across all epochs in this origin.
export async function openBrowserOutbox({org,space,doc,device,epoch,generation=1,keys},signal){
  check([org,space,doc,device].every(v=>typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)))
  check([epoch,generation].every(n=>Number.isSafeInteger(n) && n>0))
  let key=keys.get(epoch)
  check(key?.algorithm?.name==='AES-GCM')
  const owner=await sha256(JSON.stringify([namespace,org,space,doc,device]))
  const address=await sha256(JSON.stringify([owner,generation,epoch]))
  signal.throwIfAborted()
  const ready=Promise.withResolvers(), hold=Promise.withResolvers()
  const lock=navigator.locks.request(namespace+'-'+owner,{ifAvailable:true},async acquired=>{
    if(!acquired) throw Object.assign(Error('Appareil ouvert dans un autre onglet.'),{code:'BUSY'})
    ready.resolve()
    await hold.promise
  })
  lock.catch(ready.reject)
  await ready.promise
  let db,pending,record,tail=Promise.resolve()
  const restored=new Set()
  function close(){
    signal.removeEventListener('abort',close)
    key=null
    record=null
    restored.clear()
    try{pending?.abort()}catch{ /* Transaction already completed */ }
    db?.close()
    hold.resolve()
  }
  function guard(){
    signal.throwIfAborted()
    if(!key) throw new DOMException('File fermée','AbortError')
  }
  // A single structured clone commits the queue and its private preview
  // together. Never persist the input kit, bearer token or unencrypted text.
  function transact(next){
    guard()
    return new Promise((resolve,reject)=>{
      const tx=pending=db.transaction('queues',next?'readwrite':'readonly',{durability:'strict'})
      const table=tx.objectStore('queues')
      let request,failure
      tx.onabort=()=>{
        pending=null
        reject(failure || tx.error || new DOMException('Écriture interrompue','AbortError'))
      }
      tx.oncomplete=()=>{
        pending=null
        resolve(request.result)
      }
      try{
        request=!next ? table.get(address) : next.messages.length ?
          table.put(next,address) : table.delete(address)
      }catch(error){
        failure=error
        tx.abort()
      }
    })
  }
  const scope={org,space,doc,device,epoch,generation,channel:'text'}
  function message(raw){
    check(Object.entries(scope).every(([k,v])=>raw[k]===v))
    const {operation,cipher,signature,v}=raw
    check(v===1 || v===4)
    check(hex(operation) && typeof cipher==='string' && cipher.length<=900000 &&
      typeof signature==='string' && signature.length===88)
    return Object.freeze({...scope,operation,cipher,signature,v})
  }
  function validate(messages){
    check(messages.length<=4096 &&
      messages.reduce((sum,m)=>sum+m.cipher.length,0)<=8*1024*1024)
  }
  const aad=id=>JSON.stringify([namespace,address,id])
  function ordered(run){
    const result=tail.then(async()=>{guard(); return run()})
    tail=result.catch(()=>{})
    return result
  }
  async function commit(next){
    await transact(next)
    guard()
    record=next
  }
  function preview(){
    return ordered(async()=>{
      const last=record.messages.at(-1)
      if(!last) return null
      const bytes=await unseal(key,record.preview,aad(last.operation))
      try{
        guard()
        return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
      }finally{bytes.fill(0)}
    })
  }
  try{
    guard()
    db=await connect()
    guard()
    db.onversionchange=close
    db.onclose=close
    signal.addEventListener('abort',close,{once:true})
    const row=await transact()
    guard()
    record={messages:[]}
    if(row!==undefined){
      check(Array.isArray(row.messages) && row.messages.length>0 && row.messages.length<=4096)
      const messages=row.messages.map(message)
      validate(messages)
      for(const m of messages) restored.add(m.operation)
      check(restored.size===messages.length && row.preview instanceof Uint8Array &&
        row.preview.length<=maxPreview+29)
      record={messages,preview:row.preview}
      await preview()
      guard()
    }
    return {
      browser:true,close,preview,
      get size(){return record?.messages.length ?? 0},
      get restored(){return restored.size>0},
      *[Symbol.iterator](){
        guard()
        for(const m of record.messages){guard(); yield [m.operation,m]}
      },
      set(id,raw,text){
        return ordered(async()=>{
          const m=message(raw)
          check(m.operation===id && !record.messages.some(entry=>entry.operation===id))
          const messages=[...record.messages,m]
          validate(messages)
          check(typeof text==='string' && text.length<=maxPreview && text.isWellFormed())
          const bytes=new TextEncoder().encode(text)
          try{
            check(bytes.length<=maxPreview)
            const preview=await seal(key,bytes,aad(id))
            await commit({messages,preview})
          }finally{bytes.fill(0)}
        })
      },
      delete(id){
        return ordered(async()=>{
          check(record.messages[0]?.operation===id)
          await commit({messages:record.messages.slice(1),preview:record.preview})
          restored.delete(id)
          return true
        })
      }
    }
  }catch(error){
    close()
    throw error
  }
}
