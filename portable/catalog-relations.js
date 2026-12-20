// Confirmed links reference group IDs only. No path, source title or artwork
// from another branch is copied to the source by adding a secondary edition.
const key=row=>row.group || row.id
const usable=group=>typeof group==='string' && group.length>0 && group.length<=8192
const rejected=(row,group)=>row.rejectedGroups?.includes(group)===true
const clean=value=>String(value??'').trim().normalize('NFC').slice(0,200)

export function memberships(row){
  const result=[], seen=new Set()
  function add(group,edition){
    if(!usable(group) || seen.has(group) || rejected(row,group)) return
    seen.add(group)
    result.push({group,edition:clean(edition)})
  }
  add(key(row),row.edition)
  for(const item of row.relations || []) add(item.group,item.edition)
  return result
}

export function canLink(row,target){
  return !!(row && target && row.id!==target.id && !row.removed && !target.removed &&
    !row.conflicts?.length && !target.conflicts?.length && row.type===target.type &&
    row.type!=='unknown' && usable(key(target)) && !rejected(row,key(target)) &&
    !rejected(target,key(row)) && !memberships(row).some(r=>r.group===key(target)))
}

export function setEdition(row,edition){
  return {...row,manual:true,edition:clean(edition)}
}

export function linkWork(row,target,{edition='',additional=false}={}){
  if(!canLink(row,target)) throw new Error('Rattachement incompatible ou déjà décidé.')
  const group=key(target)
  const relations=memberships(row).filter(item=>item.group!==key(row))
  const next={...row,manual:true,relations,reason:'Rattachement confirmé'}
  if(additional){
    if(relations.length>=64) throw new Error('Trop de relations pour cette source.')
    relations.push({group,edition:clean(edition)||clean(target.edition)})
    return next
  }
  next.group=group
  next.edition=clean(edition)||clean(row.edition)
  if(row.type==='music') next.album=target.album || target.title
  else next.title=target.title
  if(target.year!=null) next.year=target.year
  if(target.editorial) next.editorial=target.editorial
  else delete next.editorial
  return next
}

export function unlinkWork(row,group){
  if(!usable(group) || group===key(row)) throw new Error('Relation secondaire requise.')
  return {...row,manual:true,relations:(row.relations||[]).filter(r=>r.group!==group),
    rejectedGroups:[...new Set([...(row.rejectedGroups||[]),group])]}
}

export function separate(row,group=key(row)){
  if(group!==key(row)) return unlinkWork(row,group)
  const isolated={...row,manual:true,group:row.id,reason:'Séparation manuelle'}
  return group===row.id ? isolated : unlinkWork(isolated,group)
}
