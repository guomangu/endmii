// Only an opaque address, a random CAS token and authenticated ciphertext
// are persisted. A cleared entry is an encrypted marker with a fresh token.
import {randomId,seal,unseal,sha256} from '../crypto.js'

const scope='guuu-sync-drafts-v1'
const limit=2*1024*1024
const hex=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})

function check(ok){
  if(!ok) throw Error('Brouillon documentaire invalide.')
}
function validate(id,parent,name,bytes){
  check(id==='new' ? parent===null : hex(parent))
  check(typeof name==='string' && name.length<=300 && !/[\ud800-\udfff]/u.test(name))
  check(bytes instanceof Uint8Array && bytes.length<=limit)
}
function encode(id,{parent,name,bytes}){
  validate(id,parent,name,bytes)
  const header=encoder.encode(JSON.stringify([parent,name]))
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
  check(Array.isArray(header) && header.length===2)
  const [parent,name]=header, bytes=plain.subarray(offset)
  validate(id,parent,name,bytes)
  return {parent,name,bytes:bytes.slice()}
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
  function ordered(id,fn){
    check(id==='new' || hex(id))
    const result=tail.then(async()=>{
      guard()
      const address=await sha256(JSON.stringify([scope,space,id]))
      guard()
      return fn(address)
    })
    tail=result.catch(()=>{})
    return result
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
  return {read,save,clear,close}
}
