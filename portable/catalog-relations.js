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
    row.type!=='unknown' && displayKey(row)!==displayKey(target) && usable(key(target)) && !rejected(row,key(target)) &&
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

// A display identity never replaces the local key in persistent decisions.
// Only selections from the explicit editorial confirmation dialog qualify.
// Any veto isolates the whole record, including after a later refresh.
const normalized=value=>typeof value==='string'?value.trim().normalize('NFC').toLowerCase():''
export function displayKey(row){
  const local=key(row), item=row.editorial
  if(!item||!row.manual||!Number.isSafeInteger(item.selectedAt)||item.selectedAt<=0||
    row.removed||row.review||row.conflicts?.length||row.rejectedGroups?.length||
    row.relations?.length||row.separated||row.veto||local===row.id||
    typeof local!=='string'||local.startsWith('["manual",')) return local
  if(row.type==='series'){
    if(item.provider!=='TVmaze'||!Number.isSafeInteger(item.id)||item.id<1) return local
  }else if(['film','music'].includes(row.type)){
    if(item.provider!=='Wikidata'||typeof item.id!=='string'||!/^Q[1-9]\d{0,14}$/.test(item.id)) return local
  }else return local
  const year=String(row.year||item.year||'')
  if(year&&(!/^\d{4}$/.test(year)||item.year&&year!==String(item.year))) return local
  // A work ID alone does not distinguish an album release or a compilation.
  const credit=row.type==='music'?normalized(row.albumArtist):''
  if(row.type==='music'&&(!credit||!year||row.compilation)) return local
  return JSON.stringify(['confirmed',row.type,item.provider,item.id,year,normalized(row.edition),credit])
}

export function groupStats(list){
  const seen=new Set(), seasons=new Set(), episodes=new Set(), discs=new Set(), tracks=new Set()
  let bytes=0,duration=0,sizesKnown=0,durationsKnown=0
  for(const row of list){
    if(row.removed||seen.has(row.id)) continue
    seen.add(row.id)
    if(Number.isSafeInteger(row.size)&&row.size>=0){ bytes+=row.size; sizesKnown++ }
    if(Number.isFinite(row.media?.duration)&&row.media.duration>0){ duration+=row.media.duration; durationsKnown++ }
    if(row.type==='series'){
      if(row.season!=null) seasons.add(row.season)
      for(const number of row.episodes||[]) episodes.add(JSON.stringify([row.season,number]))
      if(!row.episodes?.length&&row.absolute!=null) episodes.add(JSON.stringify(['absolute',row.arc,row.absolute]))
    }else if(row.type==='music'||row.type==='audiobook'){
      if(row.disc!=null) discs.add(row.disc)
      if(row.track!=null) tracks.add(JSON.stringify([row.disc,row.track]))
    }
  }
  return {sources:seen.size,bytes,sizesKnown,duration,durationsKnown,
    episodes:episodes.size,seasons:seasons.size,discs:discs.size,tracks:tracks.size}
}

const identity=(row,title)=>JSON.stringify([row.parent||'',normalized(title)])
// Compute from the currently authorised slice only. A matching name is a
// navigation hint, never permission to load the bonus or the sidecar.
export function relatedSources(rows){
  const owners=new Map(), ambiguous=new Set(), targets=new Map(), bonuses=new Map(), extras=[]
  for(const row of rows){
    if(row.removed) continue
    if(row.sidecarOverflow) ambiguous.add(row.id)
    for(const id of row.sidecarCandidates||[]){
      if(owners.has(id)&&owners.get(id)!==row.id){
        ambiguous.add(owners.get(id))
        ambiguous.add(row.id)
      }else owners.set(id,row.id)
    }
    if(row.type==='bonus'){ extras.push(row); continue }
    if(!['series','film'].includes(row.type)||row.conflicts?.length) continue
    for(const name of [row.title,row.year&&row.title+' '+row.year]){
      if(!name) continue
      const k=identity(row,name), dest=displayKey(row)
      targets.set(k,targets.has(k)&&targets.get(k)!==dest?null:dest)
    }
  }
  for(const extra of extras){
    const base=extra.title?.replace(/(?:\s+-)?\s+(?:bonus|trailer|teaser|extrait|bande annonce)(?: \d+)?$/i,'')
    if(!base||base===extra.title||extra.conflicts?.length||extra.rejectedGroups?.length) continue
    const dest=targets.get(identity(extra,base))
    if(!dest) continue
    if(!bonuses.has(dest)) bonuses.set(dest,[])
    bonuses.get(dest).push(extra)
  }
  return {bonuses,ambiguous}
}
