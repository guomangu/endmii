// Only an opaque address, a random CAS token and authenticated ciphertext
// are persisted. A cleared entry is an encrypted marker with a fresh token.
import {decodeRich} from './rich.js'
import {randomId,seal,unseal,sha256} from '../crypto.js'

const scope='guuu-sync-drafts-v1'
const limit=2*1024*1024
const hex=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})

function check(ok){
  if(!ok) throw Error('Brouillon documentaire invalide.')
}
function validate(id,parent,name,bytes,format){
  check(id==='new' ? parent===null : hex(parent))
  check(typeof name==='string' && name.length<=300 && !/[\ud800-\udfff]/u.test(name))
  check(bytes instanceof Uint8Array && bytes.length<=limit)
  check(format===undefined || format==='rich')
  if(format==='rich') decodeRich(bytes)
}
function encode(id,{parent,name,bytes,format}){
  validate(id,parent,name,bytes,format)
  const header=encoder.encode(JSON.stringify(format===undefined?[parent,name]:[parent,name,format]))
  const plain=new Uint8Array(2+header.length+bytes.length)
  new DataView(plain.buffer).setUint16(0,header.length)
  plain.set(header,2)
  plain.set(bytes,2+header.length)
  return plain
}
function decode(id,plain){
  if(plain.length===0) return null
  check(plain.length>=2)
  const offset=2+new DataView(plain.buffer).getUint16(0)
  check(offset<=plain.length && offset<=2048)
  const header=JSON.parse(decoder.decode(plain.subarray(2,offset)))
  check(Array.isArray(header) && (header.length===2 || header.length===3 && header[2]==='rich'))
  const [parent,name,format]=header, bytes=plain.subarray(offset)
  validate(id,parent,name,bytes,format)
  return {parent,name,bytes:bytes.slice(),...(format?{format}:{})}
}

export async function openDrafts({key,space,signal}){
  check(hex(space) && key?.algorithm?.name==='AES-GCM')
  signal?.throwIfAborted()
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open(scope,1)
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
  const versions=new Map()
  let tail=Promise.resolve(), pending
  function guard(){
    if(!key || signal?.aborted) throw new DOMException('Documents verrouillés.','AbortError')
  }
  function close(){
    signal?.removeEventListener('abort',close)
    key=null
    versions.clear()
    try{ pending?.abort() }catch{ /* Transaction already committed. */ }
    db.close()
  }
  db.onversionchange=close
  db.onclose=close
  signal?.addEventListener('abort',close,{once:true})
  if(signal?.aborted){ close(); guard() }

  // Serialize encryption as well as writes so consecutive keystrokes cannot
  // complete in reverse order. Every other tab has its own observed versions.
  const addressOf=id=>sha256(JSON.stringify([scope,space,id]))
  function enqueue(fn){
    const result=tail.then(()=>{ guard(); return fn() })
    tail=result.catch(()=>{})
    return result
  }
  function ordered(id,fn){
    check(id==='new' || hex(id))
    return enqueue(async()=>{
      const address=await addressOf(id)
      guard()
      return fn(address)
    })
  }
  const aad=(id,version)=>JSON.stringify([scope,space,id,version])

  function transact(address,next){
    return new Promise((resolve,reject)=>{
      guard()
      const tx=db.transaction('drafts',next?'readwrite':'readonly')
      pending=tx
      let failure
      tx.onabort=()=>{
        pending=null
        reject(failure || tx.error || new DOMException('Écriture interrompue.','AbortError'))
      }
      tx.oncomplete=()=>{
        pending=null
        resolve(request.result)
      }
      const table=tx.objectStore('drafts')
      const request=table.get(address)
      if(next) request.onsuccess=()=>{
        try{
          guard()
          const current=request.result
          if((current!==undefined && !hex(current?.version)) ||
              current?.version!==versions.get(address)){
            throw Object.assign(Error('Brouillon modifié ailleurs. Rouvrez la note.'),{status:409})
          }
          table.put(next,address)
        }catch(error){
          failure=error
          tx.abort()
        }
      }
    })
  }

  async function read(id){
    return ordered(id,async address=>{
      const row=await transact(address)
      guard()
      if(row===undefined){ versions.delete(address); return null }
      check(hex(row?.version) && row.cipher instanceof Uint8Array && row.cipher.length<=limit+2048+29)
      const plain=await unseal(key,row.cipher,aad(id,row.version))
      try{
        guard()
        const draft=decode(id,plain)
        versions.set(address,row.version)
        return draft
      }finally{ plain.fill(0) }
    })
  }
  async function write(id,plain){
    try{
      await ordered(id,async address=>{
        const version=randomId()
        const cipher=await seal(key,plain,aad(id,version))
        guard()
        await transact(address,{version,cipher})
        guard()
        versions.set(address,version)
      })
    }finally{ plain.fill(0) }
  }
  async function save(id,draft){
    guard()
    return write(id,encode(id,draft))
  }
  async function clear(id){
    guard()
    return write(id,new Uint8Array())
  }
  // Do not call read() here. Inspecting a backup must never grant a stale
  // tab the newer CAS token observed during this independent snapshot.
  async function assertEmpty(ids){
    guard()
    check(Array.isArray(ids))
    const targets=[...new Set(ids)]
    check(targets.every(hex))
    targets.push('new')
    return enqueue(async()=>{
      const addresses=await Promise.all(targets.map(addressOf))
      guard()
      const rows=await new Promise((resolve,reject)=>{
        const tx=db.transaction('drafts','readonly')
        pending=tx
        const table=tx.objectStore('drafts')
        const snapshot=[]
        let i=0
        function collect(){
          const index=i++
          const request=table.getAll(addresses[index],1)
          request.onsuccess=()=>{
            if(request.result.length){
              const row=request.result[0]
              snapshot.push([targets[index],row])
              // Only empty authenticated markers are 29 bytes. Stop at
              // the first other row to avoid buffering many large drafts.
              if(row?.cipher?.length!==29) return
            }
            if(i<addresses.length) collect()
          }
        }
        tx.onabort=()=>{
          pending=null
          reject(tx.error || new DOMException('Lecture interrompue.','AbortError'))
        }
        tx.oncomplete=()=>{ pending=null; resolve(snapshot) }
        collect()
      })
      guard()
      for(const [id,row] of rows){
        check(hex(row?.version) && row.cipher instanceof Uint8Array && row.cipher.length<=limit+2048+29)
        const plain=await unseal(key,row.cipher,aad(id,row.version))
        try{
          guard()
          if(plain.length) throw Object.assign(Error('Enregistrez les brouillons avant la sauvegarde.'),
            {status:409,code:'DRAFTS_PRESENT'})
        }finally{ plain.fill(0) }
      }
    })
  }
  return {read,save,clear,assertEmpty,close}
}
