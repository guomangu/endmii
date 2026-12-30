// Optional local replay cache. No key, transaction or record is shared with
// the outbox. A miss always requires independent verification by the caller.
import {seal,unseal,sha256} from '../../portable/crypto.js'

const name='guuu-team-proof-v1'
const limit=2*1024*1024
const capacity=8
function valid(ids){
  return Array.isArray(ids) && ids.length>0 && ids.length<=4096 &&
    ids.every(id=>typeof id==='string' && id.length>0 && id.length<=512) &&
    new Set(ids).size===ids.length
}

function connect(signal){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(name,1)
    let dropped=false
    function cancel(){
      dropped=true
      signal?.removeEventListener('abort',cancel)
      reject(Error('Cache de vérification indisponible'))
    }
    signal?.addEventListener('abort',cancel,{once:true})
    request.onblocked=request.onerror=cancel
    request.onupgradeneeded=()=>{
      if(dropped) return request.transaction.abort()
      const db=request.result
      db.createObjectStore('keys')
      db.createObjectStore('proofs').createIndex('created','created')
    }
    request.onsuccess=()=>{
      signal?.removeEventListener('abort',cancel)
      const db=request.result
      if(dropped) return db.close()
      db.onversionchange=()=>db.close()
      resolve(db)
    }
  })
}

async function transaction(signal,address,entry){
  signal?.throwIfAborted()
  const db=await connect(signal)
  try{
    signal?.throwIfAborted()
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['keys','proofs'],entry?'readwrite':'readonly')
      const keys=tx.objectStore('keys'), proofs=tx.objectStore('proofs')
      const abort=()=>{try{tx.abort()}catch{ /* Already finished */ }}
      const done=()=>signal?.removeEventListener('abort',abort)
      signal?.addEventListener('abort',abort,{once:true})
      let key,row
      tx.onabort=()=>{done();reject(tx.error || Error('Cache interrompu'))}
      tx.oncomplete=()=>{
        done()
        resolve(entry ? true : {key:key.result,row:row.result})
      }
      try{
        if(!entry){
          key=keys.get(address)
          row=proofs.get(address)
          return
        }
        // Read the timestamps and addresses only. Do not load other ciphertexts.
        const order=proofs.index('created').getAllKeys(null,capacity+1)
        const count=proofs.count()
        const known=keys.getAllKeys(null,capacity+1)
        known.onsuccess=()=>{
          try{
            const addresses=order.result
            if(addresses.length>capacity || count.result!==addresses.length ||
               known.result.length!==addresses.length || !known.result.every(k=>addresses.includes(k))){
              // Inconsistent metadata only invalidates this disposable cache.
              keys.clear()
              proofs.clear()
            }else if(addresses.length===capacity && !addresses.includes(address)){
              keys.delete(addresses[0])
              proofs.delete(addresses[0])
            }
            keys.put(entry.key,address)
            proofs.put({created:Date.now(),cipher:entry.cipher},address)
          }catch{abort()}
        }
      }catch{abort()}
    })
  }finally{db.close()}
}

export function browserProof(signal){
  async function access(binding,ids,writing){
    let plain
    try{
      signal?.throwIfAborted()
      if(typeof binding!=='string' || !binding.length || binding.length>65536 ||
         !binding.isWellFormed()) return writing ? false : null
      const aad=JSON.stringify([name,binding])
      if(writing){
        if(!valid(ids)) return false
        plain=new TextEncoder().encode(JSON.stringify(ids))
        if(plain.length>limit) return false
      }
      const address=await sha256(binding)
      signal?.throwIfAborted()
      if(writing){
        const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
        signal?.throwIfAborted()
        const cipher=await seal(key,plain,aad)
        await transaction(signal,address,{key,cipher})
        signal?.throwIfAborted()
        return true
      }
      const {key,row}=await transaction(signal,address)
      signal?.throwIfAborted()
      if(!(key instanceof CryptoKey) || key.extractable || key.algorithm.name!=='AES-GCM' ||
         key.algorithm.length!==256 || !(row?.cipher instanceof Uint8Array) ||
         row.cipher.length>limit+29) return null
      plain=await unseal(key,row.cipher,aad)
      signal?.throwIfAborted()
      const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))
      return valid(result) ? result : null
    }catch{
      signal?.throwIfAborted()
      return writing ? false : null
    }finally{plain?.fill(0)}
  }
  return {
    read:binding=>access(binding,null,false),
    write:(binding,ids)=>access(binding,ids,true)
  }
}
