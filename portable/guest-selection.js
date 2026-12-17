import {compareEntries,matchesSearch,normalizeSearch} from './sort.js'
import {media} from './play-queue.js'

const categories = ['Images','Musique','Vidéos','Documents','Autres']
const types = [
  /\.(png|jpe?g|gif|webp|heic|avif|bmp|tiff?|svg)$/i,
  /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|wma)$/i,
  /\.(webm|mp4|mov|m4v|mkv|avi|ogv)$/i,
  /\.(pdf|txt|md|docx?|pptx?|xlsx?|od[tsp]|json|csv|log|srt|vtt)$/i
]
export function guestCategory(entry) {
  if(entry.folder) return 'Dossiers'
  const index = ['image/','audio/','video/'].findIndex(prefix=>entry.type?.startsWith(prefix))
  return categories[index >= 0 ? index : types.findIndex(re=>re.test(entry.name))] || 'Autres'
}

function check(ok){
  if(!ok) throw new Error('Sélection ou arborescence partagée invalide.')
}

// ZIP paths come only from the verified parent graph. Never trust item.path.
// Preserve extensions and number sibling collisions even on case-insensitive disks.
function archiveEntries(entries){
  const siblings=new Map()
  const key=name=>name.normalize('NFC').toLowerCase()
  const encoder=new TextEncoder()
  return entries.map(item=>{
    if(!siblings.has(item.parent)) siblings.set(item.parent,new Map())
    const used=siblings.get(item.parent),original=key(item.name)
    let name=item.name
    if(used.has(original)){
      const dot=item.folder ? -1 : name.lastIndexOf('.')
      const extension=dot>0 && encoder.encode(name.slice(dot)).length<128 ? name.slice(dot) : ''
      let stem=Array.from(name.slice(0,name.length-extension.length))
      let n=used.get(original)
      do {
        const suffix=' ('+(++n)+')'+extension
        while(stem.length && encoder.encode(stem.join('')+suffix).length>255) stem.pop()
        name=stem.join('')+suffix
      }while(used.has(key(name)))
      used.set(original,n)
    }
    used.set(key(name),1)
    return {...item,name}
  })
}

export function guestSelection(session){
  const entries=session.entries.slice(),byId=new Map(),children=new Map()
  let compare=compareEntries('name-asc',new Map())
  const active=()=>check(!session.locked && !session.signal?.aborted)
  active()
  for(const entry of entries){
    check(entry.id && !byId.has(entry.id) && typeof entry.parent==='string')
    byId.set(entry.id,entry)
    if(!children.has(entry.parent)) children.set(entry.parent,[])
    children.get(entry.parent).push(entry)
  }
  function breadcrumbs(parent=''){
    active()
    const result=[]
    while(parent){
      const entry=byId.get(parent)
      check(entry?.folder && result.length<64)
      result.push(entry)
      parent=entry.parent
    }
    return result.reverse()
  }
  for(const entry of entries) breadcrumbs(entry.parent)
  session.signal?.addEventListener('abort',()=>{
    entries.length=0
    byId.clear()
    children.clear()
  },{once:true})

  function list({section='Dossiers',parent='',query='',sort='name-asc',filter='',global=false}={}){
    active()
    const search=normalizeSearch(query.trim())
    compare=compareEntries(sort,new Map())
    const local=section==='Dossiers' && !search && !global
    const source=local ? children.get(parent)||[] : entries
    return source.filter(entry=>{
      const kind=guestCategory(entry)
      return (!filter || filter===kind) && (section==='Dossiers' || section===kind) &&
        (!search || matchesSearch(entry,search))
    }).sort(compare)
  }
  function selectAll(visible){
    active()
    return new Set(visible.map(item=>{
      check(byId.has(item.id))
      return item.id
    }))
  }
  function roots(ids){
    active()
    const selected=new Set(ids)
    return [...selected].map(id=>{
      check(byId.has(id))
      return byId.get(id)
    }).filter(item=>!breadcrumbs(item.parent).some(parent=>selected.has(parent.id))).sort(compare)
  }
  function expand(ids){
    const stack=roots(ids),result=[]
    while(stack.length){
      const item=stack.pop()
      result.push(item)
      for(const child of children.get(item.id)||[]) stack.push(child)
    }
    return result
  }
  const files=ids=>expand(ids).filter(item=>!item.folder).sort(compare)
  const playlist=ids=>files(ids).filter(media)
  async function zip(ids,control={}){
    const {exportZip}=await import('./zip-export.js')
    const included=new Set(expand(ids))
    for(const entry of included){
      if(entry.parent) included.add(byId.get(entry.parent))
    }
    // The projected tree excludes siblings outside the selection, even when
    // including the ancestors of a single file selected from global search.
    const tree=archiveEntries(entries.filter(entry=>included.has(entry)))
    const source={
      view:()=>({entries:tree}),
      get locked(){return session.locked},
      signal:session.signal,
      chunks:(...args)=>session.chunks(...args)
    }
    return exportZip(source,tree.filter(entry=>!entry.parent),control)
  }
  return {list,breadcrumbs,selectAll,roots,files,playlist,zip}
}
