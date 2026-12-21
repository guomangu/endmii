// A local encrypted head publishes immutable batches and the resume cursor together.
// Only the owner exchanges batches and selected shared settings.
import {randomId,sha256,seal,unseal} from './crypto.js'
import {catalogBackend} from './local-index.js'

const encoder=new TextEncoder()
const encode=value=>encoder.encode(JSON.stringify(value))
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
const check=ok=>{if(!ok) throw new Error('Catalogue invalide ou incompatible.')}
const prefix='catalog/v1/'
const limit=4*1024*1024
const membershipFields=['tags','exclusions']
const decisions=['sagaOrders','collectionIndex','searchRefused',...membershipFields,'title','group','type','season','episodes','absolute','arc','arcIndex','episodeTitle','providerPosition','album','artist','disc','track','editorial','year','watched','removed','artistEditorial','composerEditorial','saga','edition','collection','relations','rejectedGroups']
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
// A delta is evidence only for siblings sharing the very same parent. Older
// clients omit it, so their differing manual choices stay explicit conflicts.
const provenance=new WeakMap()
// The common case stores one version directly. Only concurrent edits need a Map.
const keys=versions=>versions instanceof Map ? versions.keys() : versions ? [versions.id] : []
const single=versions=>versions instanceof Map ? undefined : versions?.row
function freeze(value){
  if(value && typeof value==='object'){
    check(Array.isArray(value) || Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null)
    Object.freeze(value)
    for(const child of Object.values(value)) freeze(child)
  }
  return value
}
// Timestamps describe the check, not a competing editorial decision.
function sameCard(a,b){
  if(!a?.automatic||!b?.automatic) return equal(a,b)
  const content=({checkedAt,recheckAt,fields,...card})=>[card,
    Object.entries(fields||{}).map(([field,entry])=>{
      const {at,...proof}=entry||{}
      return [field,proof]
    })]
  return equal(content(a),content(b))
}
function protectedFields(previous,row){
  const before=previous.editorial, after=row.editorial
  return Object.entries(before?.fields||{}).some(([field,proof])=>proof?.locked &&
    (!after?.fields?.[field]?.locked || !equal(before[field],after[field]) ||
      before.id!==after.id || before.provider!==after.provider))
}
// Automatic deltas describe fields actually changed by this writer.
// Identifiers are scoped to one verified parent, never shared across works.
const technical=new Set(['checkedAt','recheckAt','fields','coverage','fieldCoverage','history'])
function cardChanges(previous,current){
  return Object.keys(current||{}).filter(k=>!technical.has(k)&&!equal(previous?.[k],current[k]))
}
function memberKey(field,item){
  if(!item||typeof item!=='object') return JSON.stringify(item)
  if(field==='episodes') return JSON.stringify([item.season,item.number])
  if(field==='trackDetails') return JSON.stringify([item.edition,item.disc,item.number])
  if(field==='sagaRelations') return JSON.stringify([item.id])
  if(field==='cast') return JSON.stringify([item.personId||item.id||item.name?.trim().toLowerCase(),item.roleId||item.role?.trim().toLowerCase()])
  return JSON.stringify(item)
}
function combineList(field,a,b){
  const values=new Map()
  for(const entry of [...a,...b]){
    const id=memberKey(field,entry)
    const previous=values.get(id)
    if(!previous||equal(previous,entry)){values.set(id,entry);continue}
    const merged={...previous}
    for(const [k,v] of Object.entries(entry)){
      if(v==null||v==='') continue
      if(merged[k]!=null&&merged[k]!==''&&!equal(v,merged[k])) return
      merged[k]=v
    }
    values.set(id,merged)
  }
  return [...values.values()]
}
function combineCards(a,b,left,right){
  if(!a?.id||a.id!==b?.id||!a.provider||a.provider!==b.provider) return
  const card={...a},fields={...a.fields}
  let conflict=false
  // A locked absence is also a manual decision. Opposing locks must
  // remain reviewable regardless of the ordering of concurrent batches.
  for(const k of ['name','summary','genres','cast','directors','artists','country','language','dates','poster','episodes','tracks']){
    const proof=b.fields?.[k]
    if(!proof?.locked) continue
    if(fields[k]?.locked){
      if(!equal(a[k],b[k])) conflict=true
      continue
    }
    fields[k]=proof
    if(Object.hasOwn(b,k)) card[k]=b[k]
    else delete card[k]
  }
  for(const k of Object.keys(b)){
    if(technical.has(k)||k==='__proto__'||b[k]==null||b[k]==='') continue
    const l=fields[k],r=b.fields?.[k]
    const touched=left.has(k),changed=right.has(k)
    if(l?.locked||(!changed&&touched&&!r?.locked)) continue
    if(!r?.locked&&Array.isArray(a[k])&&Array.isArray(b[k])){
      const merged=combineList(k,a[k],b[k])
      if(!merged){conflict=true;continue}
      card[k]=merged
    }else if(!r?.locked&&changed===touched&&a[k]!=null&&a[k]!==''&&!equal(a[k],b[k])){
      conflict=true
      continue
    }else if(changed||r?.locked||a[k]==null||a[k]==='') card[k]=b[k]
    if(r&&(changed||r.locked||!l)) fields[k]=r
  }
  if(Object.keys(fields).length) card.fields=fields
  if(a.fieldCoverage||b.fieldCoverage){
    card.fieldCoverage={...a.fieldCoverage}
    for(const [k,v] of Object.entries(b.fieldCoverage||{})) card.fieldCoverage[k]=!!(v||card.fieldCoverage[k])
  }
  if(b.coverage==='partial') card.coverage='partial'
  return {card,conflict}
}
function resolve(choices){
  if(!(choices instanceof Map)) return choices.row
  const rank=r=>r.removed?1:r.manual?2:0
  const [[,first],...others]=[...choices].sort(([a,x],[b,y])=>rank(y)-rank(x)||a.localeCompare(b))
  if(!others.length) return first
  const base=provenance.get(first), result={...first}, conflicts=[]
  const touched=new Set(base?.fields), cardTouched=new Set(base?.card??cardChanges(null,first.editorial))
  for(const [,other] of others){
    if(equal(first,other)) continue
    const delta=provenance.get(other)
    const sameSource=['group','type','season','episodes','absolute','album','edition','disc','track',
      'providerPosition','searchRefused','exclusions','relations','rejectedGroups'].every(k=>equal(result[k],other[k]))
    if((!base||!delta||base.parent!==delta.parent)&&sameSource&&!first.removed&&!other.removed&&
      result.editorial?.automatic&&other.editorial?.automatic&&
      decisions.every(k=>k==='editorial'||equal(result[k],other[k]))){
      const combined=combineCards(result.editorial,other.editorial,new Set(),new Set())
      if(combined){
        result.editorial=combined.card
        if(combined.conflict) conflicts.push(other)
        continue
      }
    }
    if(!base || !delta || base.parent!==delta.parent || first.removed || other.removed){
      if((rank(other) && decisions.some(k=>!equal(first[k],other[k]))) ||
         (!first.removed && !other.removed && !sameCard(first.editorial,other.editorial))) conflicts.push(other)
      continue
    }
    const relationFields=['relations','rejectedGroups','group','type']
    const incompatible=delta.fields.some(k=>relationFields.includes(k)) &&
      relationFields.some(k=>touched.has(k)) && relationFields.some(k=>!equal(result[k],other[k]))
    const opposite=delta.fields.some(k=>membershipFields.includes(k)) &&
      membershipFields.some(k=>touched.has(k)) && membershipFields.some(k=>!equal(result[k],other[k]))
    // Never attach a late card to a sibling that changed the verified
    // identity, source position, or consent while the request was in flight.
    const reattached=(touched.has('editorial')||delta.fields.includes('editorial')) &&
      !sameCard(result.editorial,other.editorial) &&
      !sameSource
    const additions=new Set(delta.card??cardChanges(null,other.editorial))
    const both=!reattached&&!sameCard(result.editorial,other.editorial)&&
      result.editorial?.automatic&&other.editorial?.automatic&&
      combineCards(result.editorial,other.editorial,cardTouched,additions)
    const divergent=incompatible || opposite || reattached || delta.fields.some(k=>!(both&&k==='editorial')&&touched.has(k) &&
      !(k==='editorial'?sameCard(result[k],other[k]):equal(result[k],other[k])))
    if(divergent){conflicts.push(other);continue}
    if(both){
      result.editorial=both.card
      if(both.conflict) conflicts.push(other)
      for(const field of additions) cardTouched.add(field)
    }
    for(const k of delta.fields){
      if(both&&k==='editorial'){touched.add(k);continue}
      if(Object.hasOwn(other,k)) result[k]=other[k]
      else delete result[k]
      touched.add(k)
    }
  }
  // A concurrent edit cannot implicitly re-enable online lookups.
  if([...choices.values()].some(row=>row.searchRefused)) result.searchRefused=true
  return conflicts.length ? {...result,review:true,conflicts} : result
}
// The v1 journal is the immutable encrypted snapshot and wire format. A
// local projection can always be discarded independently of newer decisions.
// Intern only identical work versions in a batch, never merely a public ID.
function normalizeBatch(ops){
  const works=[],references=new Map()
  const sources=ops.map(op=>{
    const row=op.row, card=row.editorial
    if(!card || !card.provider || !card.id || row.removed) return {op}
    const {episodes,sourceTrack,...common}=card
    const owner=JSON.stringify([row.type,row.group||row.id,row.separated?row.id:null,card.provider,card.id])
    const version=JSON.stringify([owner,common])
    if(!references.has(version)){
      references.set(version,works.length)
      works.push({owner,common,coverage:common.coverage??'unknown',
        ...(common.poster?{art:{scope:'work',owner,provider:common.provider,ref:common.poster,version:1}}:{})})
    }
    // Positions remain specific to the source. Never infer a track edition
    // or an episode association from a shared work.
    return {op:{...op,row:{...row,editorial:null}},work:references.get(version),
      order:Object.keys(card),episodes,sourceTrack}
  })
  return {version:1,works,sources}
}
function expandBatch(batch){
  check(batch.version===1 && Array.isArray(batch.sources) && batch.sources.length<=256)
  return batch.sources.map(({op,work,order,episodes,sourceTrack})=>{
    if(work===undefined) return op
    const {common}=batch.works[work]
    const editorial=Object.fromEntries(order.map(k=>[k,k==='episodes'?episodes:k==='sourceTrack'?sourceTrack:common[k]]))
    return {...op,row:{...op.row,editorial}}
  })
}
function protectedEdit(previous,row,k){
  const a=previous[k],b=row[k]
  if(k==='editorial' && a?.automatic===true && b?.automatic===true &&
    a.provider && a.provider===b.provider && a.id && a.id===b.id && !previous.searchRefused) return false
  return a!==undefined && !equal(a,b)
}
export async function openCatalog(session){return session.openMediaCatalog()}

export async function createCatalog(session,key,identity,remote,db=catalogBackend(identity)){
  const scope=await sha256(JSON.stringify(['media-v1',identity.profileId,identity.prefix,identity.origin,session.access]))
  const local=id=>'guuu.index.v1.'+id
  // Older caches used the remote object ID directly. Never reclaim these
  // shared keys. New local copies belong to exactly one encrypted manifest.
  const pageKey=id=>sha256(scope+':'+id)
  const projectionKey=id=>sha256(scope+':works-v1:'+id)
  const readPage=async id=>await db.get(local(await pageKey(id))) ?? await db.get(local(id))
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
  function apply(target,id,ops,retired,seen){
    check(Array.isArray(ops) && ops.length<=256)
    for(const {row,parents,fields,membership=[],policy=[],cardDelta,positionChanged,sagaChanged} of ops){
      check(typeof row?.id==='string' && row.id && Array.isArray(parents) && parents.every(valid))
      if(fields!==undefined){
        check(parents.length===1 && Array.isArray(fields) && fields.every(k=>decisions.includes(k)))
        check(Array.isArray(membership) && membership.every(k=>membershipFields.includes(k)))
        check(Array.isArray(policy) && policy.every(k=>k==='searchRefused'))
        const previous=single(target.get(row.id))
        const delta=cardDelta?.version===1&&Array.isArray(cardDelta.fields)?cardDelta.fields:
          target.get(row.id)?.id===parents[0]?cardChanges(previous?.editorial,row.editorial):undefined
        provenance.set(row,{parent:parents[0],fields:fields.concat(membership,policy,positionChanged===true?['collectionIndex']:[],sagaChanged===true?['sagaOrders']:[]),card:delta})
      }
      let choices=target.get(row.id)
      for(const parent of parents){
        if(choices instanceof Map) choices.delete(parent)
        else if(choices?.id===parent) choices=undefined
        if(seen && !seen.has(parent)) retired.add(parent+row.id)
      }
      if(!retired?.size || !retired.delete(id+row.id)){
        if(!choices) choices={id,row}
        else {
          if(!(choices instanceof Map)) choices=new Map([[choices.id,choices.row]])
          choices.set(id,row)
        }
      }
      if(choices instanceof Map && choices.size<=1){
        const only=choices.entries().next().value
        choices=only && {id:only[0],row:only[1]}
      }
      if(choices) target.set(row.id,choices)
      else target.delete(row.id)
    }
  }
  function lookup(ids,{immutable=false}={}){
    active()
    const rows=[]
    for(const id of ids){
      if(!session.hasEntry(id)) continue
      const versions=live.get(id)
      if(!versions) continue
      const row=resolve(versions)
      rows.push(immutable ? freeze(row) : structuredClone(row))
    }
    return rows
  }
  async function view(options){
    const result={rows:[],state:structuredClone(state),...(recovered?{recovered:true}:{})}
    if(!options?.onPage){
      result.rows=lookup(live.keys(),options)
      return result
    }
    // Never present provisional rows from a corrupted generation. Each
    // callback gets a fresh rights check, including after an asynchronous UI yield.
    let ids=[]
    const deliver=async()=>{
      const rows=lookup(ids,options)
      if(rows.length) await options.onPage(rows)
      active()
      ids=[]
    }
    for(const id of live.keys()){
      ids.push(id)
      if(ids.length===256) await deliver()
    }
    if(ids.length) await deliver()
    return result
  }
  async function manifest(name=headKey){
    return decodeHead(await db.get(name))
  }
  async function decodeHead(record){
    active()
    if(record==null) return null
    check(record.schema===1)
    const value=await unpack(record.active?.cipher,scope)
    check(value.version===1 && valid(value.generation) && Array.isArray(value.pages) &&
      value.pages.every(valid) && Array.isArray(value.sent) && value.sent.every(valid))
    return value
  }
  async function readBatch(id){
    const cipher=(await readPage(id))?.active?.cipher
    check(cipher instanceof Uint8Array && cipher.length<=limit)
    const address=await projectionKey(id)
    let context
    try{
      const cached=await db.get(local(address))
      if(cached){
        // Bind to the exact snapshot, including its authentication tag.
        context=address+':'+await sha256(cipher)
        return expandBatch(await unpack(cached.active?.cipher,context))
      }
    }catch{active()}
    const ops=await unpack(cipher,id)
    check(Array.isArray(ops) && ops.length<=256)
    if(!ops.some(op=>op?.row?.editorial?.provider) || !ops.every(op=>session.hasEntry(op.row.id))) return ops
    const batch=normalizeBatch(ops)
    if(!batch.works.length) return ops
    try{
      context??=address+':'+await sha256(cipher)
      const bytes=await pack(batch,context)
      const restored=expandBatch(await unpack(bytes,context))
      check(equal(restored,ops))
      if(!ops.every(op=>session.hasEntry(op.row.id))) return ops
      await write(address,bytes)
      return restored
    }catch{
      // Quota, interruption or an incompatible projection never invalidates
      // the source snapshot. Retry independently on a subsequent replay.
      active()
      return ops
    }
  }
  async function replay(ids,children){
    const target=new Map(), retired=new Set(), seen=new Set()
    for(const id of ids){
      const ops=await readBatch(id)
      apply(target,id,ops,retired,seen)
      seen.add(id)
      if(children) for(const {parents} of ops) for(const parent of parents){
        if(!children.has(parent)) children.set(parent,new Set())
        children.get(parent).add(id)
      }
    }
    return target
  }
  async function load(options,display=true){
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
    if(display) return view(options)
  }
  async function publish(ids,uploaded,cursor,validate=active){
    const commit=async()=>{
      const previous=await db.get(headKey)
      if((await decodeHead(previous))?.generation!==generation)
        throw new Error('Catalogue modifié ailleurs. Rouvrez Médias.')
      // Even an idempotent retry must detect a stale tab before returning.
      if(uploaded===sent && ids.length===pages.length && ids.every((id,i)=>pages[i]===id) && equal(cursor,state)){
        validate()
        return
      }
      let expired=[]
      if(generation){
        // Keep both the current and fallback generations readable. Only
        // reclaim after another atomic commit has displaced the fallback.
        const old=await manifest(backupKey).catch(()=>null)
        const needed=new Set([...pages,...ids])
        expired=(old?.pages || []).filter(id=>!needed.has(id))
        active()
        await db.set(backupKey,previous)
      }
      const next=randomId()
      const cipher=await pack({version:1,generation:next,pages:ids,sent:[...uploaded],state:cursor},scope)
      validate()
      if(db.compareSet){
        await db.compareSet(headKey,previous,{schema:1,active:{cipher}})
        active()
      }else await write(scope,cipher)
      generation=next
      pages=ids
      sent=uploaded
      state=cursor
      for(const id of expired){
        try{await db.del(local(await projectionKey(id)))}catch{}
        try{await db.del(local(await pageKey(id)))}catch{}
      }
    }
    const locks=globalThis.navigator?.locks
    return locks ? locks.request(headKey,commit) : commit()
  }
  async function save(rows,cursor,{automatic=false,revision}={}){
    if(!loaded) await load(undefined,false)
    if(recovered) throw new Error('Catalogue restauré en lecture seule. Vérifiez la sauvegarde.')
    const changed=new Map()
    for(const row of rows){
      check(typeof row?.id==='string' && session.hasEntry(row.id))
      const versions=live.get(row.id)
      if(row.conflicts?.length) throw new Error('Choix en conflit.')
      if(automatic && versions){
        for(const previous of [resolve(versions)]){
          if((previous.removed && !previous.rollback) || previous.conflicts?.length || protectedFields(previous,row) ||
            !equal(previous.searchRefused,row.searchRefused) ||
            (previous.searchRefused && !equal(previous.editorial,row.editorial)) ||
            membershipFields.some(k=>!equal(previous[k],row[k])) ||
            !equal(previous.relations,row.relations) || !equal(previous.rejectedGroups,row.rejectedGroups) ||
            (previous.manual && (!row.manual ||
            ['tags','exclusions','title','year','group','type','season','episodes','absolute','arc','arcIndex','episodeTitle','providerPosition','album','artist','disc','track','editorial','artistEditorial','composerEditorial','saga','edition','collection','relations','rejectedGroups'].some(
              field=>protectedEdit(previous,row,field))))){
            throw new Error('Décision protégée. Rouvrez Médias.')
          }
        }
      }
      if(single(versions) && equal(single(versions),row)) continue
      const op={row,parents:[...keys(versions)]}
      if(single(versions)){
        const previous=single(versions)
        // RC29 validates fields against a closed list. Keep V2 deltas in
        // a sibling property it can ignore while still reading the full row.
        // Include automatic card changes so a simultaneous user edit can
        // retain them and conflicting provider versions remain reviewable.
        const delta=automatic ? (equal(previous.editorial,row.editorial)?[]:['editorial'])
          : decisions.filter(k=>!equal(previous[k],row[k]))
        if(!automatic&&!equal(previous.sagaOrders,row.sagaOrders)) op.sagaChanged=true
        if(!automatic&&!equal(previous.collectionIndex,row.collectionIndex)) op.positionChanged=true
        if(delta.includes('editorial')) op.cardDelta={version:1,fields:cardChanges(previous.editorial,row.editorial)}
        op.fields=delta.filter(k=>k!=='sagaOrders'&&k!=='collectionIndex' && !membershipFields.includes(k) && k!=='searchRefused')
        if(delta.includes('searchRefused')) op.policy=['searchRefused']
        const membership=delta.filter(k=>membershipFields.includes(k))
        if(membership.length) op.membership=membership
      }
      changed.set(row.id,op)
    }
    const batches=[]
    function validate(){
      active()
      if(automatic && revision!==undefined && session.revision!==revision)
        throw new Error('Index modifié. Reprenez l’analyse.')
      for(const id of changed.keys()) check(session.hasEntry(id))
    }
    validate()
    try{
      let batch=[], size=2
      const flush=async()=>{
        const id=randomId()
        await write(await pageKey(id),await pack(batch,id))
        batches.push([id,batch])
        batch=[]
        size=2
      }
      for(const op of changed.values()){
        // UTF-8 bytes include escaped characters. Count commas and array
        // delimiters before allocating the full encrypted segment.
        const cost=encode(op).length+1
        if(cost+2>=limit-30) throw Object.assign(
          new Error('Une fiche dépasse la capacité du catalogue. Le dernier lot validé est conservé.'),
          {code:'CATALOG_ROW_TOO_LARGE'})
        if(batch.length===256 || size+cost>=limit-30) await flush()
        batch.push(op)
        size+=cost
      }
      if(batch.length) await flush()
      await publish(pages.concat(batches.map(([id])=>id)),sent,cursor??state,validate)
    }catch(error){
      // Only new private segments may be reclaimed. A lock may have raced a
      // successful head commit, so never delete in that case.
      if(!closed && !session.signal.aborted){
        for(const [id] of batches){
          try{await db.del(local(await pageKey(id)))}catch{}
        }
      }
      throw error
    }
    for(const [id,batch] of batches) apply(live,id,batch)
  }
  // The settings log has its own authenticated namespace. It never contains
  // a grant to contact a third party, local history, UI state or API tokens.
  const settingsPrefix='catalog/settings-v1/'
  const policies=new Map()
  async function preferences(options){
    const paths=await remote.list(settingsPrefix)
    active()
    const superseded=new Set()
    for(const path of paths){
      if(!path.startsWith(settingsPrefix)||policies.has(path)) continue
      check(valid(path.slice(settingsPrefix.length)))
      const record=await unpack(await remote.get(path,limit),path)
      check(record.version===1&&typeof record.shared==='boolean'&&Array.isArray(record.parents)&&
        record.parents.every(id=>valid(id)))
      policies.set(path,record)
    }
    for(const record of policies.values()) for(const id of record.parents) superseded.add(settingsPrefix+id)
    const heads=[...policies.keys()].filter(k=>!superseded.has(k)).sort()
    const previous=heads.length?heads.every(k=>policies.get(k).shared):undefined
    const writing=!options.receiveOnly&&typeof options.shared==='boolean'
    const shared=writing&&(previous!==false||options.forcePolicy)?options.shared:previous
    if(!shared&&!writing) return {state,shared}
    const next={...state}
    const config={shared}
    if(shared){
      for(const field of ['excludedFolders','folderRules','savedViews']){
        const allowed=item=>field==='savedViews'?item?.shared===true:
          session.hasEntry(field==='folderRules'?item?.parent:item)
        const local=state[field]||[]
        // A retained head acts as the base for removals and offline edits.
        // Never send a private view, including one shadowing a shared title.
        const id=item=>field==='savedViews'?item.title:field==='folderRules'?item.parent:item
        const index=items=>new Map(items.map(item=>[id(item),item]))
        const records=paths=>index(paths.flatMap(path=>policies.get(path)?.[field]||[]).filter(allowed))
        const base=records((state.settingsHeads||[]).map(k=>settingsPrefix+k))
        const incoming=records(heads),ours=index(local.filter(allowed))
        const merged=new Map(incoming)
        for(const [k,item] of ours){
          if(!base.has(k)||!equal(item,base.get(k))) merged.set(k,item)
        }
        for(const [k,item] of base){
          if(!ours.has(k)&&equal(incoming.get(k),item)) merged.delete(k)
        }
        const privateItems=local.filter(item=>!allowed(item))
        const hidden=index(privateItems)
        // Keep wire order deterministic across profiles.
        config[field]=[...merged.keys()].sort().map(k=>merged.get(k))
        if(local.length||config[field].length)
          next[field]=privateItems.concat(config[field].filter(item=>!hidden.has(id(item))))
      }
    }
    if(shared) next.settingsHeads=heads.map(k=>k.slice(settingsPrefix.length))
    if(writing){
      const last=policies.get(heads[0])
      const record={version:1,parents:heads.map(k=>k.slice(settingsPrefix.length)),...config}
      if(heads.length!==1||!equal({...last,parents:record.parents},record)){
        const path=settingsPrefix+randomId(),bytes=await pack(record,path)
        active()
        if(config.folderRules?.some(r=>!session.hasEntry(r.parent))||
           config.excludedFolders?.some(id=>!session.hasEntry(id))) throw new Error('Droits modifiés.')
        await remote.put(path,bytes)
        active()
        policies.set(path,record)
        if(shared) next.settingsHeads=[path.slice(settingsPrefix.length)]
      }
    }
    return {shared,state:next}
  }

  // Split mixed unpublished pages locally first. Rebase *all* affected
  // descendants before publishing any page, including after a crash.
  async function partition(uploaded){
    const mapping=new Map(),next=[],blocked=new Set()
    for(const id of pages){
      if(sent.has(id)||uploaded.has(id)){next.push(id);continue}
      const ops=await readBatch(id)
      const good=[],held=[]
      let rewrite=false
      for(const op of ops){
        const parents=op.parents.map(parent=>mapping.get(parent)?.get(op.row.id)||parent)
        if(!equal(parents,op.parents)) rewrite=true
        const batch=session.hasEntry(op.row.id)&&!parents.some(p=>blocked.has(p))?good:held
        batch.push({...op,parents})
      }
      if(!rewrite&&(!held.length||!good.length)){
        next.push(id)
        if(held.length) blocked.add(id)
        continue
      }
      const replacements=new Map()
      mapping.set(id,replacements)
      for(const batch of [good,held]){
        if(!batch.length) continue
        const replacement=randomId()
        await write(await pageKey(replacement),await pack(batch,replacement))
        next.push(replacement)
        if(batch===held) blocked.add(replacement)
        for(const op of batch) replacements.set(op.row.id,replacement)
      }
    }
    if(mapping.size){
      const target=await replay(next)
      const cursor=state.previousCatalog?{...state,previousCatalog:[...new Set(state.previousCatalog.flatMap(id=>
        mapping.has(id)?[...mapping.get(id).values()]:[id]))]}:state
      await publish(next,sent,cursor)
      live=target
    }
    return blocked
  }
  async function sync(options){
    if(!remote) throw new Error('Synchronisation réservée au propriétaire.')
    if(!loaded) await load(undefined,false)
    if(recovered) throw new Error('Catalogue restauré en lecture seule. Vérifiez la sauvegarde.')
    const managed=options?.receiveOnly===true||typeof options?.shared==='boolean'
    const initial=generation
    if(managed&&(await manifest())?.generation!==generation) await load(undefined,false)
    if(recovered) throw new Error('Catalogue restauré en lecture seule.')
    const settings=managed?await preferences(options):{shared:true,state}
    const settingsChanged=['excludedFolders','folderRules','savedViews'].some(field=>!equal(settings.state[field],state[field]))
    const info={shared:settings.shared,received:0,published:0,blocked:0,settingsChanged,localChanged:generation!==initial}
    const result=async()=>{
      if(!managed) return view(options)
      info.revision=await sha256([...sent].sort().join(''))
      info.unchanged=generation===initial&&!info.received
      if(info.unchanged&&options.onPage&&options.skipUnchanged) return {rows:[],state:structuredClone(state),sync:info}
      const data=await view(options)
      return {...data,sync:info}
    }
    if(!settings.shared) return result()
    const listed=await remote.list(prefix)
    active()
    const uploaded=new Set()
    for(const path of listed){
      if(path.startsWith(settingsPrefix)) continue
      const id=path.slice(prefix.length)
      check(valid(id) && path===prefix+id)
      uploaded.add(id)
    }
    // A partial listing can contain a newer page without its ancestors.
    // Follow authenticated dependency IDs strictly inside the catalogue.
    // Set iteration visits appended IDs as well, including multi-hop gaps.
    const pending=!options?.receiveOnly&&pages.some(id=>!sent.has(id)&&!uploaded.has(id))
    const blocked=pending?await partition(uploaded):new Set()
    info.blocked=blocked.size
    const known=new Set(pages)
    const cursor={...settings.state}
    if(state.previousCatalog) cursor.previousCatalog=state.previousCatalog
    if(managed&&!pending&&equal(state,cursor)&&[...uploaded].every(id=>sent.has(id))) return result()
    const listedCount=uploaded.size
    for(const id of uploaded){
      if(known.has(id) || sent.has(id)) continue
      active()
      const bytes=await remote.get(prefix+id,limit)
      if(!bytes) throw new Error('Catalogue distant incomplet. Réessayez la synchronisation.')
      const ops=await unpack(bytes,id)
      check(Array.isArray(ops) && ops.length<=256)
      for(const {parents} of ops){
        check(Array.isArray(parents) && parents.every(valid))
        for(const parent of parents){
          if(!known.has(parent) && !sent.has(parent)) uploaded.add(parent)
          check(uploaded.size<=listedCount+4096)
        }
      }
      await write(await pageKey(id),bytes)
      known.add(id)
      info.received++
    }
    const children=new Map(), target=await replay(known,children)
    for(const id of pages){
      if(options?.receiveOnly||sent.has(id)||uploaded.has(id)||blocked.has(id)) continue
      const bytes=(await readPage(id)).active.cipher
      const ops=await unpack(bytes,id)
      if(ops.some(({row,parents})=>!session.hasEntry(row.id)||parents.some(p=>!sent.has(p)&&!uploaded.has(p)))){
        info.blocked++
        continue
      }
      await remote.put(prefix+id,bytes)
      info.published++
      active()
      uploaded.add(id)
    }
    // Keep every page with a live version and every descendant needed to
    // retire a row on those pages. S3 remains append-only. Sent IDs prevent
    // replay of compacted segments even when listings are out of order.
    // During a reversible reclassification the original immutable segments
    // and their descendants must survive local sync compaction.
    const retain=new Set(state.previousCatalog||[])
    for(const versions of target.values()) for(const id of keys(versions)) retain.add(id)
    // A provider can expose a child before its parent. Retain the child's
    // dependency until its parent is seen, or an older choice might reappear.
    for(const [parent,descendants] of children){
      if(!known.has(parent) && !sent.has(parent)) for(const id of descendants) retain.add(id)
    }
    for(const id of retain) for(const child of children.get(id) || []) retain.add(child)
    for(const id of pages) if(!sent.has(id)&&!uploaded.has(id)) retain.add(id)
    await publish([...known].filter(id=>retain.has(id)),new Set([...sent,...uploaded]),managed?cursor:state)
    live=target
    // Materialize a compatible join once, citing every visible sibling. The
    // normal save path checkpoints it before transport so retries reuse its ID.
    if(managed&&!options.receiveOnly&&!info.blocked&&!options.joined){
      const merged=[]
      for(const [id,versions] of target){
        if(!(versions instanceof Map)||!session.hasEntry(id)) continue
        const row=resolve(versions)
        if(!row.conflicts?.length&&!row.removed) merged.push(row)
      }
      if(merged.length){
        await save(merged,state)
        const joined=await sync({...options,joined:true})
        joined.sync.received+=info.received
        joined.sync.published+=info.published
        joined.sync.unchanged=false
        return joined
      }
    }
    if(info.blocked&&!managed) throw Object.assign(new Error('Synchronisation en attente. Accès à certaines sources non confirmé.'),{code:'CATALOG_ACCESS'})
    return result()
  }
  function previousRows(){
    return serial(async()=>{
      active()
      const ids=state.previousCatalog
      check(Array.isArray(ids) && ids.every(valid))
      const previous=await replay(ids)
      active()
      const rows=[]
      for(const [id,versions] of previous){
        if(!session.hasEntry(id)) continue
        const row=resolve(versions)
        if(!row.manual && !row.removed && !row.conflicts?.length) rows.push(row)
      }
      return rows
    })
  }
  function unavailableCount(){
    active()
    let count=0
    for(const [id,versions] of live) if(!session.hasEntry(id)&&!resolve(versions).removed) count++
    return count
  }
  return {remoteAvailable:!!remote,close,lookup,unavailableCount,previousRows,snapshot:()=>{active();return pages.slice()},load:options=>serial(()=>load(options)),sync:options=>serial(()=>sync(options)),
    save:(rows,cursor,options)=>{
      const copy=options?.immutable ? [rows.map(freeze),structuredClone(cursor),{...options}] : structuredClone([rows,cursor,options])
      return serial(()=>save(...copy))
    }}
}
