// Encrypted projections of anonymous editorial responses. Only explicit owner
// synchronization may exchange whitelisted projections inside the vault.
import {specialist,specialistProjection,parseSru} from './catalog-specialists.js'
import {seal,unseal,sha256,randomId} from './crypto.js'
import {catalogBackend} from './local-index.js'
import {wikiId,seriesDetails,commonsPreview,validPosition} from './catalog-editorial.js'

const DAY=86400000, MAX=3000000
const encoder=new TextEncoder()
const encode=x=>encoder.encode(JSON.stringify(x))
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const storage=()=>Object.assign(Error('Stockage éditorial indisponible.'),{code:'storage'})
const invalid=()=>Object.assign(Error('Réponse éditoriale invalide.'),{code:'invalid'})
const address=id=>'guuu.index.v1.'+id
const hosts={bnf:'catalogue.bnf.fr',openlibrary:'openlibrary.org',openopus:'api.openopus.org',wikipedia:'fr.wikipedia.org',tvmaze:'api.tvmaze.com',wikidata:'www.wikidata.org',commons:'commons.wikimedia.org',musicbrainz:'musicbrainz.org'}
const allowedKeys={
  wikipedia:'query pages pageid ns pageprops wikibase_item disambiguation title extract',
  tvmaze:'show id name premiered ended summary image medium language network webChannel country genres _embedded episodes cast person character birthday season number airdate type',
  wikidata:'sitelinks frwiki title search id label description entities labels descriptions value fr en mul claims P31 P18 P1080 P272 P179 P364 P495 P175 P136 P57 P161 P658 qualifiers P1545 P577 P569 mainsnak datavalue rank precision time',
  commons:'query pages imageinfo thumbwidth thumbheight thumburl extmetadata LicenseShortName Restrictions value',
}
function projection(provider,data,url){
  if(!data || data.error || data.errors) return
  if(specialist(provider)) return specialistProjection(provider,data)
  if(provider==='tvmaze'){
    if(Array.isArray(data)){
      if(data.length>50 || !data.every(x=>Number.isSafeInteger(x?.show?.id)&&x.show.id>0&&typeof x.show.name==='string'&&x.show.name.trim()&&x.show.name.length<=240)) return
    }else{
      if(url.pathname!=='/shows/'+data.id || typeof data.name!=='string' || data.name.length>240) return
      seriesDetails(data)
    }
  }else if(provider==='wikidata'){
    if(Array.isArray(data.search)){
      if(data.search.length>20 || !data.search.every(x=>wikiId(x?.id)&&typeof x.label==='string'&&x.label.length<=240)) return
    }else if(!data.entities || !Object.keys(data.entities).length ||
      !Object.entries(data.entities).every(([id,item])=>wikiId(id)&&item?.id===id)) return
  }else if(provider==='wikipedia'){
    if(!Array.isArray(data.query?.pages) || !data.query.pages.every(p=>Number.isSafeInteger(p.pageid)&&p.ns===0&&wikiId(p.pageprops?.wikibase_item)&&typeof p.extract==='string')) return
  }else if(provider==='commons'){
    if(!commonsPreview(data)) return
  }else return
  const keys=new Set(allowedKeys[provider].split(' '))
  return JSON.parse(JSON.stringify(data,function(k,v){
    if(k==='' || Array.isArray(this) || keys.has(k) || (provider==='wikidata'&&wikiId(k))) return v
  }))
}
async function bounded(response,check){
  if(!response.body || Number(response.headers.get('content-length'))>MAX) throw invalid()
  const reader=response.body.getReader(), chunks=[]
  let size=0
  try{
    while(true){
      check()
      const {done,value}=await reader.read()
      if(done) break
      size+=value.length
      if(size>MAX) throw invalid()
      chunks.push(value)
    }
    return await new Blob(chunks).text()
  }finally{await reader.cancel().catch(()=>{})}
}
function policy(headers,now){
  const cc=headers.get('cache-control')||''
  const vary=headers.get('vary')||''
  const dimensions=vary.split(',').map(k=>k.trim().toLowerCase()).filter(Boolean)
  const forbidden=/\bno-store\b/i.test(cc) || dimensions.includes('*')
  // A representation varying on credentials or client identity cannot be
  // replayed. Keep neither its body nor validators. Public facts from an
  // anonymous Wikidata query can still populate an explicitly authorized card.
  const unkeyed=dimensions.some(k=>!['origin','accept-encoding'].includes(k))
  const privateOnly=/\bprivate\b/i.test(cc)
  const age=Math.max(0,Number(headers.get('age'))||0)*1000
  const date=Date.parse(headers.get('date'))
  const max=/\bmax-age\s*=\s*"?(\d+)/i.exec(cc)
  const expires=Date.parse(headers.get('expires'))
  const window=max ? Number(max[1])*1000 : Number.isFinite(expires)?expires-(date||now):DAY
  const ttl=/\bno-cache\b/i.test(cc)?0:Math.min(DAY,window)-Math.max(age,now-(date||now))
  return {forbidden,unkeyed,privateOnly,until:now+Math.max(0,ttl)}
}
const response=(body,headers)=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json',...headers}})
// Preserve the original deadline across local replay, including imported
// projections that intentionally carry no HTTP validators.
const projectedResponse=(body,headers,until)=>response(body,{...headers,'x-guuu-valid-until':String(until)})
const projectedHeaders=['etag','last-modified','cache-control','expires','vary']

export async function createKnowledge(session,key,identity,db=catalogBackend(identity),remote=null){
  const scope=await sha256(JSON.stringify(['knowledge-v1',identity.profileId,identity.prefix,identity.origin,session.access]))
  const head=address(scope)
  const counts={negative:0,hits:0,misses:0,revalidations:0,notModified:0,noStore:0,writes:0,failures:0,bytes:0}
  const close=()=>{key=null;session.signal.removeEventListener('abort',close)}
  session.signal.addEventListener('abort',close,{once:true})
  function check(spec){
    spec.signal?.throwIfAborted()
    if(!key || session.signal.aborted || spec.allowed?.()!==true) throw new DOMException('Autorisation retirée.','AbortError')
  }
  async function encrypt(value,id){
    return {schema:1,active:{cipher:await seal(key,encode(value),scope+'|'+id)}}
  }
  async function decrypt(record,id){
    return decode(await unseal(key,record.active.cipher,scope+'|'+id))
  }
  async function directory(){
    const record=await db.get(head)
    const index=record ? await decrypt(record,scope) : []
    const {rows,purges}=Array.isArray(index)?{rows:index,purges:{}}:index
    if(!Array.isArray(rows) || rows.length>256) throw storage()
    return {record,rows,purges}
  }
  async function read(match){
    const {rows}=await directory()
    const item=rows.find(match)
    if(!item) return
    const record=await db.get(address(item.id))
    if(!record) return
    const result=await decrypt(record,item.id)
    if(result.digest===item.digest) return result
  }
  async function update(spec,digest,entry,purge,at=Date.now()){
    const id=randomId()
    const encrypted=entry && await encrypt(entry,id)
    const commit=async()=>{
      for(let attempt=0;attempt<3;attempt++){
        const {record,rows,purges}=await directory()
        if(purge) purges[purge]=Math.max(purges[purge]||0,at)
        if(entry && (purges[entry.provider]||0)>=entry.observedAt) return
        if(spec.importing && rows.some(r=>r.digest===digest && r.observedAt>=entry.observedAt)) return
        const next=rows.filter(x=>purge ? x.provider!==purge || x.observedAt>at : x.digest!==digest)
        if(encrypted){
          const bytes=encrypted.active.cipher.length
          next.unshift({id,digest,bytes,show:entry.show,provider:entry.provider,observedAt:entry.observedAt})
          let size=0
          for(let i=0;i<next.length;i++){
            size+=next[i].bytes
            if(i>=256 || size>16*1024*1024){next.length=i;break}
          }
          check(spec)
          await db.set(address(id),encrypted)
        }
        try{
          const manifest=await encrypt({rows:next,purges},scope)
          check(spec)
          if(db.compareSet) await db.compareSet(head,record,manifest)
          else await db.set(head,manifest)
        }catch(error){
          if(encrypted) await db.del(address(id)).catch(()=>{})
          if(attempt===2) throw error
          check(spec)
          continue
        }
        const retained=new Set(next.map(x=>x.id))
        for(const x of rows) if(!retained.has(x.id)) await db.del(address(x.id)).catch(()=>{})
        if(encrypted){counts.writes++;counts.bytes+=encrypted.active.cipher.length}
        return
      }
    }
    const locks=globalThis.navigator?.locks
    return locks ? locks.request(head,commit) : commit()
  }
  async function local(spec,fn){
    try{
      check(spec)
      const result=await fn()
      check(spec)
      return result
    }catch{
      check(spec)
      counts.failures++
      throw storage()
    }
  }
  const privacy=spec=>sha256(JSON.stringify([scope,spec.scope]))
  async function resolve(spec,send){
    check(spec)
    const url=new URL(spec.url)
    if(url.protocol!=='https:' || url.host!==hosts[spec.provider] || url.username || url.password) throw invalid()
    if(spec.image) return send({})
    url.searchParams.sort()
    const partition=await privacy(spec)
    const portable=session.access==='owner' && spec.scope===identity.profileId
    const digest=await sha256(JSON.stringify([portable?identity.prefix:partition,spec.provider,url.href]))
    // Previous device-only digests have no portable provenance. Reuse them
    // locally until expiry but never infer permission to export them.
    const legacy=portable ? await sha256(JSON.stringify([partition,spec.provider,url.href])) : null
    const cached=await local(spec,async()=>await read(x=>x.digest===digest) ||
      (legacy && await read(x=>x.digest===legacy)))
    if(cached?.until>Date.now()){
      counts.hits++
      if(cached.body?.length===0 || cached.body.search?.length===0) counts.negative++
      return projectedResponse(cached.body,cached.headers,cached.until)
    }
    if(spec.cacheOnly) return null
    counts.misses++
    const headers={}
    if(cached?.headers.etag) headers['If-None-Match']=cached.headers.etag
    else if(cached?.headers['last-modified']) headers['If-Modified-Since']=cached.headers['last-modified']
    if(Object.keys(headers).length) counts.revalidations++
    check(spec)
    let res=await send(headers)
    check(spec)
    if(res.status===304){
      counts.notModified++
      if(!cached){res=await send({});check(spec);if(res.status===304) throw invalid()}
    }
    if(res.status!==200 && res.status!==304) return res
    const merged=new Headers(res.status===304?cached.headers:{})
    res.headers.forEach((value,k)=>merged.set(k,value))
    const now=Date.now(), {forbidden,unkeyed,privateOnly,until}=policy(merged,now)
    const kept=Object.fromEntries(projectedHeaders.filter(k=>merged.has(k)).map(k=>[k,merged.get(k)]))
    if(forbidden || (unkeyed && !['wikidata','bnf'].includes(spec.provider))){
      counts.noStore++
      if(cached) await local(spec,()=>update(spec,cached.digest,null))
      if(res.status===304) return response(cached.body,{'cache-control':'no-store'})
      const marked=new Headers(res.headers)
      marked.set('cache-control','no-store')
      return new Response(res.body,{status:res.status,headers:marked})
    }
    let body=cached?.body
    if(res.status===200){
      const xml=spec.provider==='bnf'
      const type=xml?/^(?:text|application)\/xml\b/i:/^application\/json\b/i
      if(!type.test(res.headers.get('content-type')||'')) throw invalid()
      const text=await bounded(res,()=>check(spec))
      check(spec)
      try{
        const data=xml?parseSru(text):JSON.parse(text)
        if(spec.provider!=='tvmaze' && (data?.error || data?.errors || data?.warnings)){
          counts.noStore++
          return response(data,{'cache-control':'no-store'})
        }
        body=projection(spec.provider,data,url)
      }catch{throw invalid()}
      if(!body) throw invalid()
    }
    if(unkeyed || until<=now && privateOnly){
      if(cached) await local(spec,()=>update(spec,cached.digest,null))
      return projectedResponse(body,kept,until)
    }
    const show=spec.provider==='tvmaze' && body._embedded?.episodes ? await sha256(partition+'|'+body.id) : undefined
    await local(spec,()=>update(spec,digest,{digest,body,headers:kept,until,observedAt:now,provider:spec.provider,show,portable:portable&&!privateOnly}))
    return projectedResponse(body,kept,until)
  }
  async function readEpisodes(showId,scope,allowed){
    const spec={scope,allowed}
    const show=await sha256(await privacy(spec)+'|'+showId)
    const entry=await local(spec,()=>read(x=>x.show===show))
    if(!entry || entry.until<=Date.now()) return []
    const unique=new Map()
    for(const e of entry.body._embedded.episodes){
      if(!validPosition(e)) continue
      const position=e.season+':'+e.number
      unique.set(position,unique.has(position)?null:e)
    }
    return [...unique.values()].filter(Boolean)
      .map(e=>({season:e.season,number:e.number,id:e.id,name:String(e.name||'').slice(0,140),airdate:/^\d{4}-\d{2}-\d{2}$/.test(e.airdate)?e.airdate:'',
        source:'https://www.tvmaze.com/shows/'+entry.body.id,provider:'TVmaze',observedAt:entry.observedAt}))
  }
  async function purge(provider){
    if(!Object.hasOwn(hosts,provider)) throw invalid()
    const spec={allowed:()=>true}
    return local(spec,()=>update(spec,null,null,provider))
  }
  // No raw URL, validator, credential, consent, user selection or queue state
  // crosses devices. The profile's endpoint can differ between clients.
  const shareable=new Set(['tvmaze','wikidata','wikipedia','openopus','bnf','openlibrary','musicbrainz'])
  function transferable(entry,now){
    if(!entry || !shareable.has(entry.provider) || !/^[a-f0-9]{64}$/.test(entry.digest) ||
      !Number.isSafeInteger(entry.observedAt) || !Number.isSafeInteger(entry.until) ||
      entry.observedAt>now || entry.until<=now || entry.until>entry.observedAt+DAY) return
    const {provider,digest,observedAt,until}=entry
    const body=projection(provider,entry.body,{pathname:'/shows/'+entry.body?.id})
    if(!body) return
    return {provider,digest,observedAt,until,body}
  }
  // The export phase reuses only timestamps from the last successful import.
  // Never retain decrypted payloads or treat an interrupted read as complete.
  let cursor
  async function sync({mode='both',allowed=()=>true,providers}={}){
    const permits=id=>shareable.has(id)&&(!providers||providers.includes(id))
    if(!remote || session.access!=='owner') throw Object.assign(Error('Synchronisation réservée au propriétaire.'),{code:'denied'})
    const spec={allowed,importing:true}
    check(spec)
    const now=Date.now(), day=Math.floor(now/DAY)
    const root='catalog/knowledge-v1/'
    const context=path=>JSON.stringify(['editorial-v1',identity.prefix,'owner',path])
    const result={imported:0,exported:0,purged:0}
    const prior=mode==='export'&&cursor?.day===day&&cursor.policy===JSON.stringify(providers)?cursor:null
    const received=new Map(), tombstones={...prior?.tombstones}
    const knownRemote=new Map(prior?.known)
    const cap=4*1024*1024
    let bytes=0, objects=0
    // Freshness never exceeds one day. Old immutable S3 objects are ignored.
    for(const date of prior?[]:[day-1,day]){
      const folder=root+date+'/'
      check(spec)
      for(const path of await remote.list(folder)){
        check(spec)
        if(!path.startsWith(folder)||!/^[a-f0-9]{64}$/.test(path.slice(folder.length)) || ++objects>512) throw invalid()
        const cipher=await remote.get(path,cap)
        check(spec)
        if(!(cipher instanceof Uint8Array)||cipher.length>cap||(bytes+=cipher.length)>32*1024*1024) throw invalid()
        const batch=decode(await unseal(key,cipher,context(path)))
        if(batch.version!==1 || !Array.isArray(batch.entries) || batch.entries.length>256) throw invalid()
        for(const [provider,at] of Object.entries(batch.purges||{})){
          if(permits(provider)&&Number.isSafeInteger(at)&&at<=now)
            tombstones[provider]=Math.max(tombstones[provider]||0,at)
        }
        for(const candidate of batch.entries){
          const value=transferable(candidate,now)
          if(value && permits(value.provider) && value.observedAt>(received.get(value.digest)?.observedAt||0)) received.set(value.digest,value)
        }
      }
    }
    const before=await directory()
    for(const [digest,entry] of received) knownRemote.set(digest,entry.observedAt)
    for(const [provider,at] of Object.entries(tombstones)){
      if(at>(before.purges[provider]||0)){
        await local(spec,()=>update(spec,null,null,provider,at))
        result.purged+=before.rows.filter(r=>r.provider===provider && r.observedAt<=at).length
      }
    }
    const {rows,purges}=await directory()
    const outgoing={}
    for(const [provider,at] of Object.entries(purges)){
      if(permits(provider) && at>now-DAY && at>(tombstones[provider]||0)) outgoing[provider]=at
    }
    let entries=[], size=0
    async function flush(){
      const path=root+day+'/'+randomId()
      const payload=encode({version:1,purges:outgoing,entries})
      if(payload.length>cap-30) throw invalid()
      check(spec)
      const cipher=await seal(key,payload,context(path))
      check(spec)
      await remote.put(path,cipher)
      check(spec)
      for(const entry of entries) knownRemote.set(entry.digest,entry.observedAt)
      Object.assign(tombstones,outgoing)
      result.exported+=entries.length
      entries=[]
      size=0
    }
    for(const row of rows){
      check(spec)
      if(mode==='import'||!permits(row.provider) || row.observedAt<now-DAY) continue
      const record=await db.get(address(row.id))
      if(!record) continue
      const localValue=await decrypt(record,row.id)
      if(!localValue.portable || /\b(private|no-store|no-cache)\b/i.test(localValue.headers?.['cache-control']||'') ||
         (localValue.headers?.vary && !/^accept-encoding$/i.test(localValue.headers.vary.trim()))) continue
      const value=transferable(localValue,now)
      if(!value || value.observedAt<=(knownRemote.get(value.digest)||0)) continue
      const length=encode(value).length+1
      if(length>cap-2048) throw invalid()
      if(entries.length>=256||size+length>cap-2048) await flush()
      size+=length
      entries.push(value)
    }
    if(mode!=='import'&&(entries.length || (Object.keys(outgoing).length && !result.exported))) await flush()
    const partition=await privacy({scope:identity.profileId})
    const known=new Map(rows.map(row=>[row.digest,row.observedAt]))
    for(const entry of [...received.values()].sort((a,b)=>a.observedAt-b.observedAt).slice(-256)){
      if(entry.observedAt<=(purges[entry.provider]||0)||entry.observedAt<=(known.get(entry.digest)||0)||entry.until<=Date.now()) continue
      const show=entry.provider==='tvmaze' && entry.body._embedded?.episodes ? await sha256(partition+'|'+entry.body.id) : undefined
      await local(spec,()=>update(spec,entry.digest,{...entry,show,portable:true,headers:{}}))
      result.imported++
    }
    check(spec)
    cursor={day,policy:JSON.stringify(providers),known:knownRemote,tombstones}
    return result
  }
  return {resolve,readEpisodes,purge,sync,close,stats:()=>({...counts})}
}
