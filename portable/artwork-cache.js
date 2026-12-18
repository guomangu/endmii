// One bounded ciphertext per slot, globally capped even across profiles.
// No journal, credentials or pending transfer records share this namespace.
import {seal,unseal,sha256} from './crypto.js'
const prefix='guuu:art:v1:'
const ceiling=1024*1024
// Browser estimates are origin-wide bytes. Allow at most 5% of remaining
// space, counting two bytes per localStorage code unit. Quotas can differ.
async function budget(){
  try{
    const estimate=await globalThis.navigator?.storage?.estimate?.()
    if(Number.isFinite(estimate?.quota) && Number.isFinite(estimate.usage))
      return Math.max(0,Math.min(ceiling,Math.floor((estimate.quota-estimate.usage)/40)))
  }catch{}
  return ceiling
}
const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
const epoch=new Map()
function keys(){
  const result=[]
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i)
    if(key?.startsWith(prefix) && /^[a-f0-9]{64}:[a-f0-9]{64}$/.test(key.slice(prefix.length))) result.push(key)
  }
  return result
}
export function forgetArtwork(id){
  if(!valid(id)) return false
  // Invalidate every in-flight operation before touching storage. If removal
  // fails, even a new binding in this page must ignore leftover ciphertext.
  const next={blocked:true}
  epoch.set(id,next)
  try{
    for(const key of keys()) if(key.startsWith(prefix+id+':')) localStorage.removeItem(key)
    next.blocked=false
    return true
  }catch{return false}
}
export function artworkStore(profile,connection,key,signal){
  if(!valid(profile)) return null
  let generation=epoch.get(profile)
  const current=()=>!signal.aborted && epoch.get(profile)===generation
  const active=()=>current() && !generation?.blocked
  const slot=async revision=>prefix+profile+':'+await sha256(JSON.stringify([connection,revision,256]))
  return {
    purge(){
      if(!current()) return false
      const removed=forgetArtwork(profile)
      // Only the initiator can retry. Forgotten or superseded handles stay stale.
      generation=epoch.get(profile)
      return removed
    },
    async read(revision){
      if(!active()) return
      const started=generation
      try{
        const id=await slot(revision)
        if(!active() || generation!==started) return
        const data=localStorage.getItem(id)
        if(!data || data.length>250000) return
        const plain=await unseal(key,Uint8Array.from(atob(data.split('.')[1]),c=>c.charCodeAt(0)),id)
        try{
          if(active() && generation===started) return JSON.parse(new TextDecoder().decode(plain))
        }finally{plain.fill(0)}
      }catch{}
    },
    async write(revision,value){
      if(!active()) return
      const started=generation
      try{
        const id=await slot(revision)
        if(!active() || generation!==started) return
        const plain=new TextEncoder().encode(JSON.stringify(value))
        if(plain.length>185000) return
        let box
        try{box=await seal(key,plain,id)}finally{plain.fill(0)}
        if(!active() || generation!==started) return
        let text=''
        for(let i=0;i<box.length;i+=8192) text+=String.fromCharCode(...box.subarray(i,i+8192))
        const data=Date.now()+'.'+btoa(text)
        const limit=await budget()
        if(!active() || generation!==started) return
        const fits=data.length<=limit
        let total=fits ? data.length : 0
        const older=[]
        for(const name of keys()){
          if(name===id && fits) continue
          const record=localStorage.getItem(name)||''
          total+=record.length
          const timestamp=Number(record.split('.',1)[0])
          const time=Number.isSafeInteger(timestamp) && timestamp>0 && timestamp<=Date.now()?timestamp:0
          older.push({name,size:record.length,time})
        }
        older.sort((a,b)=>a.time-b.time)
        while(total>limit || older.length>=64){
          const old=older.shift()
          localStorage.removeItem(old.name)
          total-=old.size
        }
        if(!fits) return
        try{localStorage.setItem(id,data)}
        catch(error){
          // A separate localStorage quota may be tighter. Reclaim at most
          // one old thumbnail and retry once, never other application data.
          if(error.name!=='QuotaExceededError' || !older.length) return
          localStorage.removeItem(older[0].name)
          localStorage.setItem(id,data)
        }
      }catch{} // Storage denied, quota or crypto failure: use session memory.
    }
  }
}
