const formats = new Map(Object.entries({
  mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', wav:'audio/wav',
  ogg:'audio/ogg', oga:'audio/ogg', opus:'audio/ogg', flac:'audio/flac',
  mp4:'video/mp4', m4v:'video/mp4', mov:'video/quicktime', webm:'video/webm',
  mkv:'video/x-matroska', ogv:'video/ogg', avi:'video/x-msvideo',
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif',
  avif:'image/avif', webp:'image/webp', bmp:'image/bmp', pdf:'application/pdf',
  txt:'text/plain', md:'text/plain', json:'text/plain', csv:'text/plain', log:'text/plain'
}))
export const format = entry => formats.get(/\.([a-z0-9]+)$/i.exec(entry.name)?.[1].toLowerCase())
export const kind = entry => format(entry)?.split('/')[0]
export const media = entry => ['audio','video'].includes(kind(entry))

const labels = new Map([
  ['audio','Musique'], ['video','Vidéos'], ['image','Images'],
  ['text','Documents'], ['application','Documents']
])

export function filterQueue(entries,label='Tous') {
  return entries.filter(entry=>{
    const category = !entry.folder && labels.get(kind(entry))
    return category && (label==='Tous'||label===category)
  })
}

// Resolve selections against the current account snapshot, not stale UI objects.
// Reading children in the order of the snapshot keeps sibling order stable.
export function expandQueue(all,selection) {
  const index = new Map(), children = new Map()
  const visited = new Set(), entries = []
  let skipped = 0
  function requireTree(valid) {
    if (!valid) throw new Error('Sélection ou arborescence invalide.')
  }
  for (const entry of all) {
    requireTree(entry.id && !index.has(entry.id))
    index.set(entry.id,entry)
    if (!children.has(entry.parent)) children.set(entry.parent,[])
    children.get(entry.parent).push(entry)
  }
  function visit(entry,depth) {
    requireTree(depth<=64)
    if (visited.has(entry.id)) return
    visited.add(entry.id)
    if (entry.folder) {
      for (const child of children.get(entry.id)||[]) visit(child,depth+1)
    } else if (format(entry)) entries.push(entry)
    else skipped++
  }
  for (const item of selection) {
    const entry=index.get(item.id)
    requireTree(entry)
    if (visited.has(entry.id)) continue
    let depth=1, parent=entry.parent
    while (parent) {
      const folder=index.get(parent)
      requireTree(++depth<=64 && folder?.folder)
      parent=folder.parent
    }
    visit(entry,depth)
  }
  return {entries,skipped}
}

// Cache only complete authenticated blocks. Stop before asking the transport
// for a thirteenth block. The current item and its successor share the budget.
const part=4*1024**2
export function discardPrefix(blocks){
  for(const bytes of blocks.values()) bytes.fill(0)
  blocks.clear()
}
export function prefetch(session,entry,reserved=0){
  if(!entry || !media(entry) || !session.chunks || session.locked || reserved>=12) return
  const grant=session.fileSignal?.(entry.id)
  if(grant?.aborted)return
  const blocks=new Map(), controller=new AbortController()
  const {signal}=controller
  const count=Math.min(12-reserved,Math.ceil(entry.size/part))
  function cancel(){
    controller.abort()
    grant?.removeEventListener('abort',cancel)
    session.signal?.removeEventListener('abort',cancel)
    discardPrefix(blocks)
  }
  grant?.addEventListener('abort',cancel,{once:true})
  session.signal?.addEventListener('abort',cancel,{once:true})
  const ready=(async()=>{
    if(!count) return
    try{
      for await(const bytes of session.chunks(entry.id,0,{signal})){
        if(signal.aborted || session.locked || !(bytes instanceof Uint8Array) ||
          bytes.length!==Math.min(part,entry.size-blocks.size*part)) break
        blocks.set(blocks.size,bytes)
        if(blocks.size===count) break
      }
    }catch{ /* Playback can fetch any missing block normally. */ }
  })()
  return {id:entry.id,cancel,ready,take(){
    const taken=new Map(blocks)
    blocks.clear()
    cancel()
    return taken
  }}
}
export async function* bufferedChunks(session,id,start,control,blocks,size){
  const grant=session.fileSignal?.(id)
  let index=start
  while(blocks.has(index)){
    if(grant?.aborted || session.locked){
      discardPrefix(blocks)
      grant?.throwIfAborted()
      throw new DOMException('Lecture arrêtée','AbortError')
    }
    control.signal.throwIfAborted()
    const bytes=blocks.get(index)
    blocks.delete(index++)
    yield bytes
  }
  if(index*part>=size) return
  yield* session.chunks(id,index,control)
}
