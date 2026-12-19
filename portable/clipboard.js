// The immutable add events remain readable by RC8. Rebuild the current tree
// from those events first, then replay authenticated moves in journal order.
export class ClipboardError extends Error {}

const invalid = 'La sélection a changé. Actualisez le Drive puis sélectionnez à nouveau les éléments.'
const deep = 'Cette opération dépasserait la limite de 64 niveaux de dossiers et fichiers.'
const cycle = 'Choisissez un dossier en dehors de la sélection.'
const key = name => name.normalize('NFC').toLowerCase()

function check(ok,message=invalid) {
  if (!ok) throw new ClipboardError(message)
}

// Count names rather than assuming legacy siblings are unique. A monotonic
// cursor avoids restarting at (2) for large sets of identical filenames.
function siblings() {
  const counts = new Map(), next = new Map()
  function change(name,delta) {
    const normalized = key(name)
    const n = (counts.get(normalized)||0)+delta
    if (n) counts.set(normalized,n)
    else counts.delete(normalized)
  }
  function reserve(name,folder) {
    let candidate = name
    if (counts.has(key(name))) {
      const dot = folder ? -1 : name.lastIndexOf('.')
      const ext = dot>0 && name.length-dot<=64 ? name.slice(dot) : ''
      const base = name.slice(0,name.length-ext.length)
      const group = key(base)+'\0'+key(ext)
      let n = next.get(group)||2
      do {
        const suffix = ' ('+(n++)+')'+ext
        const stem = base.slice(0,255-suffix.length).replace(/[\uD800-\uDBFF]$/,'')
        candidate = stem+suffix
      } while (counts.has(key(candidate)))
      next.set(group,n)
    }
    change(candidate,1)
    return candidate
  }
  return {change,reserve}
}

function tree(entries) {
  const byId = new Map(), children = new Map()
  for (const entry of entries) {
    check(entry.id && !byId.has(entry.id))
    byId.set(entry.id,entry)
    if (!children.has(entry.parent)) children.set(entry.parent,[])
    children.get(entry.parent).push(entry)
  }
  return {byId,children}
}

function depth(byId,parent,avoid) {
  let levels = 0
  while (parent!=='') {
    const entry = byId.get(parent)
    if (!entry?.folder || avoid.has(parent) || ++levels>64) return Infinity
    parent = entry.parent
  }
  return levels
}

export function planPaste(entries,mode,ids,parent) {
  check(['copy','move'].includes(mode) && Array.isArray(ids) && ids.length)
  const {byId,children} = tree(entries)
  const selected = new Set(ids)
  check(parent==='' || byId.get(parent)?.folder,'La destination doit être un dossier existant.')
  const baseDepth = depth(byId,parent,selected)
  check(Number.isFinite(baseDepth),cycle)
  const names = siblings()
  for (const item of children.get(parent)||[]) names.change(item.name,1)
  const plan = []
  function findExistingFolder(destParent, name, excludeId) {
    const normalized = key(name)
    for (const item of children.get(destParent)||[]) {
      if (item.folder && item.id!==excludeId && key(item.name)===normalized) return item
    }
    return null
  }
  function visit(entry,destination,level,scope,existingDest) {
    check(level<=64,deep)
    if (mode==='copy' && entry.folder && existingDest!==null) {
      const mergeTarget = findExistingFolder(existingDest, entry.name, entry.id)
      if (mergeTarget) {
        const nested = siblings()
        for (const item of children.get(mergeTarget.id)||[]) nested.change(item.name,1)
        for (const child of children.get(entry.id)||[]) visit(child,mergeTarget.id,level+1,nested,mergeTarget.id)
        return
      }
    }
    if (mode==='copy' || level===baseDepth+1) {
      plan.push({entry,parent:destination,name:scope.reserve(entry.name,entry.folder)})
    }
    if (!entry.folder) return
    const nested = siblings()
    for (const child of children.get(entry.id)||[]) visit(child,entry.id,level+1,nested,null)
  }
  for (const id of selected) {
    const entry = byId.get(id)
    check(entry)
    let ancestor = entry.parent, covered = false, levels = 1
    while (ancestor!=='') {
      check(++levels<=64 && byId.get(ancestor)?.folder)
      if (selected.has(ancestor)) covered = true
      ancestor = byId.get(ancestor).parent
    }
    if (covered || (mode==='move' && entry.parent===parent)) continue
    visit(entry,parent,baseDepth+1,names,parent)
  }
  return plan
}

// A folder's height includes the folder itself. Propagate changed heights
// only to ancestors, even if a large subtree moves thousands of times.
function heights(entries,byId) {
  const levels = new Map(), counts = new Map()
  const height = id => levels.get(id)||1
  function change(parent,value,delta) {
    let histogram = counts.get(parent)
    if (!histogram) counts.set(parent,histogram=new Map())
    const n = (histogram.get(value)||0)+delta
    if (n) histogram.set(value,n)
    else histogram.delete(value)
  }
  function adjust(parent,remove,add) {
    while (parent) {
      const old = height(parent)
      if (remove) change(parent,remove,-1)
      if (add) change(parent,add,1)
      const value = 1+Math.max(0,...counts.get(parent).keys())
      if (old===value) break
      levels.set(parent,value)
      parent = byId.get(parent).parent
      remove = old
      add = value
    }
  }
  // Aggregate children bottom-up once, before applying move events.
  for (let i=entries.length-1;i>=0;i--) {
    const {id,parent}=entries[i]
    if (counts.has(id)) levels.set(id,1+Math.max(...counts.get(id).keys()))
    if (parent) change(parent,height(id),1)
  }
  return {height,adjust}
}

export function projectMoves(entries,moves,resolve) {
  if (!moves.length) return entries
  const byId=new Map(entries.map(item=>[item.id,item]))
  const {height,adjust}=heights(entries,byId)
  const names=new Map()
  function scope(parent) {
    if (!names.has(parent)) names.set(parent,siblings())
    return names.get(parent)
  }
  for (const entry of entries) scope(entry.parent).change(entry.name,1)
  for (const event of moves) {
    const move=resolve ? resolve(event,byId) : event
    if (!move) continue
    const {id,parent,name}=move
    const entry=byId.get(id)
    // An older device may have added descendants after a move. Never make
    // a later conflict or a cycle prevent opening the original account.
    if (!entry || depth(byId,parent,new Set([id]))+height(id)>64) continue
    scope(entry.parent).change(entry.name,-1)
    const resolved=scope(parent).reserve(name,entry.folder)
    if (entry.parent!==parent) {
      adjust(entry.parent,height(id),0)
      adjust(parent,0,height(id))
    }
    byId.set(id,{...entry,parent,name:resolved})
  }
  const result=[], emitted=new Set()
  function emit(entry) {
    if (emitted.has(entry.id)) return
    if (entry.parent) emit(byId.get(entry.parent))
    emitted.add(entry.id)
    result.push(entry)
  }
  for (const entry of byId.values()) emit(entry)
  return result
}
