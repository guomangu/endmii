// Device-only, bounded replaceable slots. A stale directory cannot authenticate
// another picture because the provider identity participates in the AAD.
import {sha256,seal,unseal} from './crypto.js'
import {catalogBackend} from './local-index.js'
import {validJpeg,creditUrl} from './catalog-online.js'

// Legacy references are work-only. A changed asset has a distinct authenticated slot.
export function workAsset(item){
  const owner=creditUrl(item)
  if(item?.episodeId!=null){
    if(!owner||item.provider!=='TVmaze'||!Number.isSafeInteger(item.episodeId)||item.episodeId<=0) return
    return JSON.stringify(['episode',2,owner,item.episodeId,item.poster,'medium'])
  }
  return owner && JSON.stringify(['work',2,owner,item.poster||item.image||item.commonsTitle||null,'medium'])
}

const encode=new TextEncoder(), decode=new TextDecoder('utf-8',{fatal:true})
export async function createArtCache(session,key,identity,db=catalogBackend(identity),capacity=globalThis.guuuLocalState?48:192){
  const scope=await sha256(JSON.stringify(['art-v1',identity.profileId,identity.prefix,identity.origin,session.access]))
  const address=async slot=>'guuu.index.v1.'+await sha256(scope+'|'+slot)
  const head=await address('directory')
  const aad=ref=>'GUUU-catalog-art-v1|'+scope+'|'+ref
  // Keep the address space stable across visits, even when free space changes.
  // Reserve at most a tenth of free origin storage for new artwork.
  let budget
  async function imageBudget(){
    if(globalThis.guuuLocalState) return 1536000
    const cap=8192000
    try{
      const {usage,quota}=await globalThis.navigator.storage.estimate()
      if(Number.isFinite(quota)&&Number.isFinite(usage))
        return Math.max(0,Math.min(cap,Math.floor((quota-usage)/10)))
    }catch{ /* Optional browser estimate. Quota errors still fail closed. */ }
    return cap
  }
  let chain=Promise.resolve()
  const check=id=>{
    if(!key||session.signal.aborted||!session.hasEntry(id)) throw new Error('Illustration indisponible.')
  }
  session.signal.addEventListener('abort',()=>{key=null},{once:true})
  const serial=fn=>{
    const run=chain.then(()=>globalThis.navigator?.locks?.request(head,fn)??fn())
    chain=run.catch(()=>{})
    return run
  }
  async function directory(){
    const record=await db.get(head)
    if(!record) return []
    try{
      const data=JSON.parse(decode.decode(await unseal(key,record.active.cipher,aad('directory'))))
      if(Array.isArray(data)&&data.length<=capacity&&data.every(x=>Number.isSafeInteger(x.slot)&&
        x.slot>=0&&x.slot<capacity&&typeof x.ref==='string'&&Number.isSafeInteger(x.size)&&x.size>0)) return data
    }catch{ /* The directory is regenerable. Never recover an unauthenticated picture. */ }
    return []
  }
  async function write(id,slot,ref,bytes){
    const cipher=await seal(key,bytes,aad(ref))
    check(id)
    await db.set(slot,{schema:1,active:{cipher}})
    check(id)
  }
  async function publish(id,items){
    await write(id,head,'directory',encode.encode(JSON.stringify(items)))
  }
  function save(id,item,blob,valid=()=>true){
    return serial(async()=>{
      check(id)
      const ref=workAsset(item)
      if(!ref||blob.type!=='image/jpeg'||blob.size>512000) return false
      const bytes=new Uint8Array(await blob.arrayBuffer())
      if(!validJpeg(bytes)) return false
      const maxBytes=await (budget??=imageBudget())
      if(!valid() || bytes.length>maxBytes) return false
      const items=(await directory()).filter(x=>x.ref!==ref)
      if(!valid()) return false
      let total=items.reduce((sum,x)=>sum+x.size,bytes.length)
      while(items.length>=capacity||total>maxBytes){
        const old=items.shift()
        total-=old.size
        check(id)
        await db.del(await address(old.slot))
      }
      let slot=0
      while(items.some(x=>x.slot===slot)) slot++
      if(!valid()) return false
      const location=await address(slot)
      try{
        await write(id,location,ref,bytes)
        if(!valid()){await db.del(location);return false}
        await publish(id,[...items,{ref,slot,size:bytes.length}])
        return true
      }catch(error){
        if(error.name==='QuotaExceededError'||/quota/i.test(error.message)){
          for(const row of items) await db.del(await address(row.slot))
          await db.del(head)
          await db.del(location)
        }
        throw error
      }
    })
  }
  function read(id,item){
    return serial(async()=>{
      check(id)
      const ref=workAsset(item)
      if(!ref) return
      const items=await directory()
      const entry=items.find(x=>x.ref===ref)||(!item.episodeId&&items.find(x=>x.ref===creditUrl(item)))
      if(!entry) return
      const record=await db.get(await address(entry.slot))
      const cipher=record?.active?.cipher
      if(!cipher||cipher.length>512029) return
      const bytes=await unseal(key,cipher,aad(entry.ref))
      check(id)
      if(bytes.length===entry.size&&validJpeg(bytes)) return new Blob([bytes],{type:'image/jpeg'})
    })
  }
  function purge(){
    return serial(async()=>{
      if(!key||session.signal.aborted) throw Error('Coffre verrouillé.')
      await db.del(head)
      // Also evict any orphaned slot left by an interrupted image publication.
      for(let slot=0;slot<capacity;slot++){
        session.signal.throwIfAborted()
        await db.del(await address(slot))
      }
    })
  }
  return {save,read,purge}
}

// Only a unique companion in the same authorized folder can illustrate a video.
export function videoPosters(session,index,privateFolder){
  let revision,posters
  const key=(entry,stem)=>JSON.stringify([entry.parent,stem.normalize('NFC').toLowerCase()])
  return row=>{
    if(session.access!=='owner'||!session.chunks||!['film','anime','series'].includes(row.type)) return
    const entries=index(),file=entries?.get(row.id)
    if(!file||!session.hasEntry(row.id)||privateFolder(row)) return
    if(!posters||revision!==session.revision){
      revision=session.revision
      posters=new Map()
      for(const entry of entries.values()){
        const match=!entry.folder&&/^(.+)-poster\.jpe?g$/i.exec(entry.name)
        if(!match) continue
        const id=key(entry,match[1])
        posters.set(id,posters.has(id)?null:entry)
      }
    }
    const poster=posters.get(key(file,file.name.replace(/\.[^.]+$/,'')))
    if(!poster||poster.partial||poster.excluded||poster.trash||poster.trashed||poster.pending||poster.temporary||!session.hasEntry(poster.id)||!(poster.size>0&&poster.size<=2*1024**2)) return
    const version=session.revision
    return async valid=>{
      const active=()=>valid()&&session.revision===version&&session.hasEntry(poster.id)&&!privateFolder(row)
      const {safeCover}=await import('./audio-tags.js')
      if(!active()) return
      for await(const bytes of session.chunks(poster.id,0,{signal:session.signal,mediaRange:true})){
        try{if(active()&&bytes.length===poster.size) return safeCover(bytes)}
        finally{bytes.fill(0)}
        break
      }
    }
  }
}

// Give each title the same fallback colour on the home page and in a detail.
export function coverHue(name){
  let hue=0
  for(const c of name||'') hue=(hue*31+c.codePointAt(0))%360
  return hue
}

// Read the local cache before asking the authorized loader. No URL from the network
// or a file name can become an image source.
export function artworkView(session,load,local,onDecoded,posterFor){
  let pending, generation=0
  const shared=new Map(), urls=new Set(), targets=new WeakMap(), queue=new Set()
  let observer,running=0
  function pump(){
    while(running<4&&queue.size){
      const job=queue.values().next().value
      queue.delete(job)
      running++
      job().catch(()=>{}).finally(()=>{running--;pump()})
    }
  }
  function release(root){
    for(const node of [root,...root.querySelectorAll('b')]){
      observer?.unobserve(node)
      targets.get(node)?.(false)
      targets.delete(node)
    }
  }
  const cache=()=>pending??=session.openCatalogArt()
  function clear(){
    generation++
    observer?.disconnect()
    observer=undefined
    queue.clear()
    for(const url of urls) URL.revokeObjectURL(url)
    urls.clear()
    shared.clear()
  }
  session.signal.addEventListener('abort',clear,{once:true})
  const allowed=row=>!session.signal.aborted&&session.hasEntry(row.id)
  function show(node,row,scope,report=()=>{},episode){
    let item=row.editorial
    if(scope==='episode'){
      if(!episode?.image||!episode.id||item?.provider!=='TVmaze'||item.id!==episode.showId||
        !item.episodes?.includes(episode)||item.positionConflicts?.length) return
      item={provider:'TVmaze',id:item.id,episodeId:episode.id,poster:episode.image}
    }
    const remote=(scope==='work'||scope==='episode') && workAsset(item)
    report(remote&&(item.poster||item.image||item.commonsTitle)?'référencée':'absente')
    if(!allowed(row)) return
    const token=generation
    let near=false,image,epoch=0
    const valid=()=>near&&generation===token&&node.isConnected&&allowed(row)
    const companion=scope==='work'&&posterFor?.(row)
    const preview=scope==='source' && local?.(row,valid)
    const ref=companion?'poster:'+row.id:remote || (preview && 'local:'+row.id)
    if(!ref) return
    async function draw(retry=true){
      if(!valid()) return
      const attempt=epoch
      if(!shared.has(ref)){
        const request=(async()=>{
          if(companion){
            const blob=await companion(valid).catch(()=>undefined)
            if(!valid()) return
            if(blob){
              const url=URL.createObjectURL(blob)
              urls.add(url)
              return url
            }
            if(!remote) return
          }
          if(!remote){
            const blob=await preview()
            if(!blob||!valid()) return
            const url=URL.createObjectURL(blob)
            urls.add(url)
            return url
          }
          const db=await cache()
          let blob=await db.read(row.id,item)
          // A missing Wikidata P18 is not a reason to fetch the entity again
          // on every visit. Legacy covers remain readable from encrypted storage.
          if(!blob && item.provider==='Wikidata' && !item.commonsTitle) return
          if(!blob && load && valid()){
            const result=await load(row,valid,item)
            if(!result?.active()) return
            blob=result.blob
            if(result.save) await db.save(row.id,item,blob,result.active).catch(()=>false)
            if(!result.active()) return
          }
          if(!blob || token!==generation || !allowed(row)) return
          const url=URL.createObjectURL(blob)
          urls.add(url)
          return url
        })()
        request.current=valid
        shared.set(ref,request)
        const release=()=>{if(shared.get(ref)===request) shared.delete(ref)}
        request.then(url=>{
          if(!url) return release()
          // Decoded elements retain their image when its object URL is revoked.
          if(urls.size>96){
            const oldest=urls.values().next().value
            urls.delete(oldest)
            URL.revokeObjectURL(oldest)
            for(const [key,entry] of shared) if(entry.url===oldest) shared.delete(key)
          }
          request.url=url
          delete request.current
        },release)
      }
      const request=shared.get(ref)
      const url=await request
      // Another instance may have scrolled away during the shared read.
      if(!url&&retry&&valid()&&attempt===epoch&&!request.current()) return draw(false)
      if(!url || !valid() || attempt!==epoch) return
      report('disponible')
      const img=new Image()
      img.src=url
      img.alt=''
      img.width=180
      // Saga covers are placed inside a landscape collection tile by the stylesheet.
      if(!node.parentElement?.classList.contains('mc-saga-card')) img.style.cssText=node.tagName==='B'?
        'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-1;mask-image:linear-gradient(black 50%,transparent)':
        'max-width:100%;height:auto;border-radius:12px'
      await img.decode()
      if(valid()&&attempt===epoch){image=img;node.prepend(img);onDecoded?.();report('affichée')}
    }
    const activate=visible=>{
      if(near===visible||generation!==token) return
      near=visible
      epoch++
      if(!near){
        queue.delete(draw)
        image?.remove()
        image=undefined
        return
      }
      queue.add(draw)
      pump()
    }
    targets.set(node,activate)
    if(!globalThis.IntersectionObserver){queueMicrotask(()=>activate(true));return}
    observer??=new IntersectionObserver(events=>{
      for(const entry of events) targets.get(entry.target)?.(entry.isIntersecting)
    },{rootMargin:'540px 320px',scrollMargin:'0px 320px'})
    observer.observe(node)
  }
  return {clear,release,show,posterFor,forRow(row){
    const token=generation
    return {allowed:()=>allowed(row)&&generation===token,save:async(item,blob,live)=>{
      const valid=()=>allowed(row)&&generation===token&&live()
      if(!valid()) return false
      return (await cache()).save(row.id,item,blob,valid)
    }}
  }}
}
