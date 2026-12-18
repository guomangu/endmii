import {audioTags,safeCover} from './audio-tags.js'
import {thumbnailBytes} from './thumbs.js'
export {forgetArtwork} from './artwork-cache.js'

const part=4*1024**2
const names=['cover.jpg','folder.jpg','cover.jpeg','folder.jpeg','cover.png','folder.png','cover.webp','folder.webp']
const sessions=new WeakMap()
let running=0

function neighbor(session,entry){
  // Guest manifests flatten independent roots. Do not infer a shared parent
  // from that synthetic root or search another account for a missing image.
  if(session.access!=='owner' && !entry.parent) return
  const entries=session.artworkNeighbors?.(entry.parent) ?? session.entries ?? []
  let best=names.length,chosen
  for(const item of entries){
    if(item.folder || item.parent!==entry.parent || item.size<=0 || item.size>part/2) continue
    const rank=names.indexOf(item.name?.toLowerCase())
    if(rank>=0 && rank<best){chosen=item;best=rank}
  }
  return chosen
}
async function first(session,entry,signal,file){
  signal.throwIfAborted()
  if(file instanceof Blob) return new Uint8Array(await file.slice(0,part).arrayBuffer())
  for await(const bytes of session.chunks(entry.id,0,{signal,mediaRange:true})){
    if(bytes instanceof Uint8Array && bytes.length<=part) return bytes
    break
  }
  return new Uint8Array()
}
function base64(bytes){
  let raw=''
  for(let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(raw)
}

export async function artwork(session,entry,{signal,cacheOnly=false,onTags,file}={}){
  if(!session || !entry || entry.folder || session.access==='inbox') return null
  const revision=session.artworkRevision ?? session.revision
  const active=()=>!session.locked && !signal?.aborted && !session.signal?.aborted &&
    (session.artworkRevision ?? session.revision)===revision && session.hasEntry?.(entry.id)!==false
  let tags={},claimed=false
  try{
    if(!active()) return null
    if(!sessions.has(session)){
      sessions.set(session,new Map())
      session.signal?.addEventListener('abort',()=>sessions.delete(session),{once:true})
    }
    const memory=sessions.get(session)
    const key=JSON.stringify([entry.id,entry.modified,entry.size,entry.parent,revision])
    const cached=memory.get(key)
    if(cached){tags=cached.tags;return cached.image}
    if(!session.artworkCache && cacheOnly) return null
    const other=neighbor(session,entry)
    const slot=[key,other?.id,other?.modified,other?.size]
    const stored=await session.artworkCache?.read(slot)
    if(!active()) return null
    let image=null
    if(stored){
      tags=stored.tags
      if(stored.jpeg) image=safeCover(Uint8Array.from(atob(stored.jpeg),c=>c.charCodeAt(0))) || null
    }else{
      if(cacheOnly || running>=2 || (!file && !session.chunks)) return null
      running++
      claimed=true
      const timeout=AbortSignal.timeout(6000)
      const stop=AbortSignal.any([signal,session.signal,timeout].filter(Boolean))
      const {cover,...parsed}=audioTags(await first(session,entry,stop,file))
      tags=parsed
      if(!active() || stop.aborted) return null
      let bytes=cover && await thumbnailBytes(cover)
      if(!bytes && other && active() && !stop.aborted){
        const picture=safeCover(await first(session,other,stop))
        if(picture) bytes=await thumbnailBytes(picture)
      }
      if(!active() || stop.aborted) return null
      if(bytes) image=new Blob([bytes],{type:'image/jpeg'})
      if(session.artworkCache) void session.artworkCache.write(slot,{tags,jpeg:bytes?base64(bytes):null})
    }
    if(!active()) return null
    memory.set(key,{tags,image})
    if(memory.size>32) memory.delete(memory.keys().next().value)
    return image
  }catch{return null}
  finally{
    if(claimed) running--
    if(active()) onTags?.(tags)
  }
}
