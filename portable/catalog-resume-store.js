// Device-only queue. Never sync a consent, even with another owner device.
import {sha256,seal,unseal} from './crypto.js'
import {catalogBackend} from './local-index.js'

export async function createResumeStore(session,key,identity,db=catalogBackend(identity)){
  const scope=await sha256(JSON.stringify(['resume-v1',identity.profileId,identity.prefix,identity.origin,session.id,session.access]))
  const address='guuu.index.v1.'+scope
  const aad='GUUU-resume-v1|'+scope
  const invalid=()=>Object.assign(Error('Reprise indisponible.'),{code:'storage'})
  const check=()=>{if(!key||session.signal.aborted||session.locked) throw invalid()}
  const close=()=>{key=null;record=null;session.signal.removeEventListener('abort',close)}
  let record,loaded=false
  session.signal.addEventListener('abort',close,{once:true})
  const maximum=3000000
  async function load(){
    check()
    const previous=await db.get(address)
    check()
    if(previous && previous.active.cipher.byteLength>maximum+1024) throw invalid()
    const raw=previous?await unseal(key,previous.active.cipher,aad):null
    check()
    const rows=raw?JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)):[]
    if(!Array.isArray(rows)||rows.length>20) throw invalid()
    record=previous
    loaded=true
    return rows
  }
  async function save(rows){
    check()
    if(!loaded||!Array.isArray(rows)||rows.length>20) throw invalid()
    const bytes=new TextEncoder().encode(JSON.stringify(rows))
    if(bytes.length>maximum) throw invalid()
    const previous=record
    const next={schema:1,active:{cipher:await seal(key,bytes,aad)}}
    check()
    try{await db.compareSet(address,previous,next)}
    catch{loaded=false;throw invalid()}
    check()
    record=next
  }
  return {load,save,close}
}
