// A deletion marks one entry; no object is overwritten or moved. Older readers
// see an inert profile removal targeting the event's own random identifier.
const valid=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
function check(ok){
  if(!ok) throw new Error('Sélection ou événement de corbeille invalide.')
}
export function validateTrash(event){
  const trash=event?.trash
  check(event?.v===1 && valid(event.id) && Number.isSafeInteger(event.clock) &&
    event.clock>0 && event.clock<2**48 && event.op==='profile' &&
    event.target===event.id && event.value===null && Object.keys(event).length===7 &&
    !Object.hasOwn(event,'move') && valid(trash?.id) && trash.id!==event.id)
  if(Object.hasOwn(trash,'restore')){
    check(Object.keys(trash).length===2 && valid(trash.restore) &&
      trash.restore!==trash.id && trash.restore!==event.id)
  }else check(Object.keys(trash).length===1)
}

function summary(ids){
  return {ids,count:0,files:0,folders:0,bytes:0}
}
function include(total,item){
  total.count++
  if(item.folder) total.folders++
  else {
    total.files++
    total.bytes+=item.size
  }
}

// projectMoves guarantees parents before children, even if a folder was
// moved beneath a newer folder. A single forward pass avoids recursive walks.
function walk(entries,visit){
  check(Array.isArray(entries) && entries.length<=2000000)
  const folders=new Map(),seen=new Set()
  for(const item of entries){
    check(valid(item?.id) && !seen.has(item.id) && typeof item.folder==='boolean' &&
      Number.isSafeInteger(item.size) && item.size>=0 && (!item.folder || item.size===0))
    seen.add(item.id)
    const parent=item.parent===''?null:folders.get(item.parent)
    check(parent!==undefined)
    const root=visit(item,parent)
    if(item.folder) folders.set(item.id,root)
  }
  return seen
}

export function trashSelection(entries,ids){
  check(Array.isArray(ids) || ids instanceof Set)
  const selected=new Set(ids)
  check(selected.size>0 && selected.size<=entries.length)
  const result=summary([])
  walk(entries,(item,parent)=>{
    const chosen=selected.delete(item.id)
    if(chosen && !parent) result.ids.push(item.id)
    if(chosen || parent) include(result,item)
    return chosen || parent
  })
  check(!selected.size && Number.isSafeInteger(result.bytes))
  return result
}

// Consume validated events in journal order. Inspect the effective tree at
// each move, including previous cycle/depth rejections (at most 64 levels).
// Old clients cannot move a hidden descendant out of a deleted folder.
export function moveResolver(){
  const pending=new Map()
  return (event,entries)=>{
    if(event.trash){
      const {id,restore}=event.trash
      if(restore) pending.get(id)?.delete(restore)
      else {
        if(!pending.has(id)) pending.set(id,new Set())
        pending.get(id).add(event.id)
      }
      return null
    }
    if(pending.size){
      for(let id=event.move.id;id;id=entries.get(id).parent){
        if(pending.get(id)?.size) return null
      }
    }
    return event.move
  }
}

export function projectTrash(entries,events){
  check(Array.isArray(events) && events.length<=2000000)
  if(!events.length) return {entries,trash:[]}
  const index=new Map(),pending=new Map()
  for(const event of events){
    validateTrash(event)
    check(!index.has(event.id))
    index.set(event.id,event)
    const {id,restore}=event.trash
    if(!restore){
      if(!pending.has(id)) pending.set(id,new Set())
      pending.get(id).add(event.id)
    }
  }
  // Two devices may restore the same observed deletion. Neither action
  // cancels a different deletion, even when both concern the same item.
  for(const event of events){
    const {id,restore}=event.trash
    if(!restore) continue
    const original=index.get(restore)
    check(original && original.trash.id===id && !original.trash.restore && original.clock<event.clock)
    pending.get(id).delete(restore)
  }
  const visible=[],trash=[]
  const seen=walk(entries,(item,parent)=>{
    if(parent===null && !pending.get(item.id)?.size){
      visible.push(item)
      return null
    }
    // A nested, separately deleted subtree stays hidden when its ancestor
    // returns. Count only items the displayed restore operation can release.
    if(parent===false || (parent && pending.get(item.id)?.size)) return false
    let root=parent
    if(!root){
      const {count,files,folders,bytes}=summary([])
      root={...item,deletionIds:[...pending.get(item.id)].sort(),count,files,folders,bytes}
      trash.push(root)
    }
    include(root,item)
    return root
  })
  for(const id of pending.keys()) check(seen.has(id))
  for(const id of index.keys()) check(!seen.has(id))
  return {entries:visible,trash}
}
