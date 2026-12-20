// A local encrypted head publishes immutable batches and the resume cursor together.
// Remote sync is explicit. Only the owner can exchange batches, never local UI state.
import {randomId,sha256,seal,unseal} from './crypto.js'
import {defaultIndexBackend} from './local-index.js'

const encode=value=>new TextEncoder().encode(JSON.stringify(value))
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
const check=ok=>{if(!ok) throw new Error('Catalogue invalide ou incompatible.')}
const prefix='catalog/v1/'
const limit=4*1024*1024
export async function openCatalog(session){return session.openMediaCatalog()}

export async function createCatalog(session,key,identity,remote,db=defaultIndexBackend()){
  const scope=await sha256(JSON.stringify(['media-v1',identity.profileId,identity.prefix,identity.origin,session.access]))
  const local=id=>'guuu.index.v1.'+id
  const headKey=local(scope), backupKey=local(await sha256(scope+"-previous"))
  const aad=id=>'GUUU-media-v1|'+JSON.stringify([identity.prefix,session.access,id])
  let recovered=false, closed=false, loaded=false, generation, chain=Promise.resolve()
  let pages=[], sent=new Set(), state={}, live=new Map()
  function active(){
    if(closed || session.signal.aborted) throw new Error('Catalogue fermé.')
  }
  function close(){
    closed=true
    key=null
    live.clear()
    state={}
    session.signal.removeEventListener('abort',close)
  }
  active()
  session.signal.addEventListener('abort',close,{once:true})
  function serial(fn){
    const job=chain.then(()=>{active();return fn()}).catch(error=>{
      if(error.name==='QuotaExceededError' || /quota/i.test(error.message)){
        throw Object.assign(new Error('Espace local insuffisant. Libérez de la place puis reprenez au dernier lot enregistré.'),{code:'CATALOG_QUOTA'})
      }
      throw error
    })
    chain=job.catch(()=>{})
    return job
  }
  async function pack(value,id){
    const bytes=encode(value)
    check(bytes.length<limit-30)
    return seal(key,bytes,aad(id))
  }
  async function unpack(cipher,id){
    check(cipher instanceof Uint8Array && cipher.length<=limit)
    const result=decode(await unseal(key,cipher,aad(id)))
    active()
    return result
  }
  async function write(id,cipher){
    active()
    await db.set(local(id),{schema:1,active:{cipher}})
    active()
  }
  // A row supersedes only versions actually seen by its writer. Keep siblings
  // until the user resolves them. Independent imports may arrive out of order.
  function apply(target,id,ops,retired){
    check(Array.isArray(ops) && ops.length<=256)
    for(const {row,parents} of ops){
      check(typeof row?.id==='string' && row.id && Array.isArray(parents) && parents.every(valid))
      const choices=target.get(row.id) || new Map()
      for(const parent of parents){
        choices.delete(parent)
        retired.add(parent+row.id)
      }
      if(!retired.has(id+row.id)) choices.set(id,row)
      target.set(row.id,choices)
    }
  }
  function view(){
    active()
    const rows=[]
    for(const [id,choices] of live){
      if(!session.hasEntry(id) || !choices.size) continue
      const rank=r=>r.manual?2:r.removed?1:0
      const [[,first],...others]=[...choices].sort(([a,x],[b,y])=>rank(y)-rank(x)||a.localeCompare(b))
      const conflicts=others.map(([,r])=>r).filter(r=>rank(r) && JSON.stringify(r)!==JSON.stringify(first))
      rows.push(conflicts.length ? {...first,review:true,conflicts} : first)
    }
    return structuredClone({rows,state,...(recovered?{recovered:true}:{})})
  }
  async function manifest(name=headKey){
    const record=await db.get(name)
    active()
    if(record==null) return null
    check(record.schema===1)
    const value=await unpack(record.active?.cipher,scope)
    check(value.version===1 && valid(value.generation) && Array.isArray(value.pages) &&
      value.pages.every(valid) && Array.isArray(value.sent) && value.sent.every(valid))
    return value
  }
  async function replay(ids){
    const target=new Map(), retired=new Set()
    for(const id of ids){
      const record=await db.get(local(id))
      apply(target,id,await unpack(record?.active?.cipher,id),retired)
    }
    return target
  }
  async function load(){
    let head,target
    try{
      head=await manifest()
      target=await replay(head?.pages || [])
      recovered=false
    }catch(error){
      active()
      head=await manifest(backupKey)
      if(!head) throw error
      target=await replay(head.pages)
      recovered=true
    }
    active()
    live=target
    pages=head?.pages || []
    sent=new Set(head?.sent)
    generation=head?.generation
    state=head?.state || {}
    loaded=true
    return view()
  }
  async function publish(ids,uploaded,cursor,validate=active){
    const commit=async()=>{
      if((await manifest())?.generation!==generation)
        throw new Error('Catalogue modifié ailleurs. Rouvrez Médias.')
      if(generation){
        const previous=await db.get(headKey)
        active()
        await db.set(backupKey,previous)
      }
      const next=randomId()
      const cipher=await pack({version:1,generation:next,pages:ids,sent:[...uploaded],state:cursor},scope)
      validate()
      await write(scope,cipher)
      generation=next
      pages=ids
      sent=uploaded
      state=cursor
    }
    const locks=globalThis.navigator?.locks
    return locks ? locks.request(headKey,commit) : commit()
  }
  async function save(rows,cursor,{automatic=false,revision}={}){
    if(!loaded) await load()
    if(recovered) throw new Error('Catalogue restauré en lecture seule. Vérifiez la sauvegarde.')
    const changed=new Map()
    for(const row of rows){
      check(typeof row?.id==='string' && session.hasEntry(row.id))
      const versions=live.get(row.id)
      if(row.conflicts?.length) throw new Error('Choix en conflit.')
      if(automatic && versions){
        for(const previous of versions.values()){
          if(previous.removed || (previous.manual && (!row.manual || versions.size>1 ||
            ['title','group','type','season','episodes','album','artist','disc','track','editorial'].some(
              field=>previous[field]!==undefined && JSON.stringify(previous[field])!==JSON.stringify(row[field]))))){
            throw new Error('Décision protégée. Rouvrez Médias.')
          }
        }
      }
      if(versions?.size===1 && JSON.stringify(versions.values().next().value)===JSON.stringify(row)) continue
      changed.set(row.id,{row,parents:[...(versions?.keys() || [])]})
    }
    const ops=[...changed.values()], batches=[]
    function validate(){
      active()
      if(automatic && revision!==undefined && session.revision!==revision)
        throw new Error('Index modifié. Reprenez l’analyse.')
      for(const id of changed.keys()) check(session.hasEntry(id))
    }
    validate()
    try{
      for(let i=0;i<ops.length;i+=256){
        const id=randomId(), batch=ops.slice(i,i+256)
        await write(id,await pack(batch,id))
        batches.push([id,batch])
      }
      await publish(pages.concat(batches.map(([id])=>id)),sent,cursor??state,validate)
    }catch(error){
      // Only new private segments may be reclaimed. A lock may have raced a
      // successful head commit, so never delete in that case.
      if(!closed && !session.signal.aborted){
        for(const [id] of batches){
          try{await db.del(local(id))}catch{}
        }
      }
      throw error
    }
    for(const [id,batch] of batches) apply(live,id,batch,new Set())
  }
  async function sync(){
    if(!remote) throw new Error('Synchronisation réservée au propriétaire.')
    if(!loaded) await load()
    if(recovered) throw new Error('Catalogue restauré en lecture seule. Vérifiez la sauvegarde.')
    const known=new Set(pages)
    const listed=await remote.list(prefix)
    active()
    const uploaded=new Set()
    for(const path of listed){
      const id=path.slice(prefix.length)
      check(valid(id) && path===prefix+id)
      uploaded.add(id)
      if(known.has(id)) continue
      const bytes=await remote.get(path,limit)
      await unpack(bytes,id)
      await write(id,bytes)
      known.add(id)
    }
    const target=await replay(known)
    for(const id of pages){
      if(sent.has(id) || uploaded.has(id)) continue
      const bytes=(await db.get(local(id))).active.cipher
      await unpack(bytes,id)
      await remote.put(prefix+id,bytes)
      active()
      uploaded.add(id)
    }
    await publish([...known],new Set([...sent,...uploaded]),state)
    live=target
    return view()
  }
  return {close,load:()=>serial(load),sync:()=>serial(sync),
    save:(rows,cursor,options)=>{
      const copy=structuredClone([rows,cursor,options])
      return serial(()=>save(...copy))
    }}
}
