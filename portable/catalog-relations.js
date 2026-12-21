import {projectEditorial} from './catalog-editorial.js'
import {seriesContainer} from './catalog-grammar.js'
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
  if(row.editorial&&(!target.editorial||row.editorial.provider!==target.editorial.provider||row.editorial.id!==target.editorial.id)){
    next.editorialHistory=[...(row.editorialHistory||[]),row.editorial].slice(-5)
    delete next.providerPosition
    delete next.editorial
    next.workConflict=true
  }
  else if(target.editorial) next.editorial=projectEditorial([next],target.editorial)[0].editorial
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
// Automatic associations come from the strict matcher. A candidate returned
// by a search (including a cached search) is never proof by itself.
const normalized=value=>typeof value==='string'?value.trim().normalize('NFC').toLowerCase():''
export function isVerified(row){
  const item=row?.editorial
  if(!item||row.removed||row.excluded||row.review||row.conflicts?.length||
    row.rejectedGroups?.length||row.separated||row.veto||row.personal) return false
  const chosen=row.manual&&Number.isSafeInteger(item.selectedAt)&&item.selectedAt>0
  if(!chosen&&item.automatic!==true) return false
  if(row.year&&item.year&&String(row.year)!==String(item.year)) return false
  if(row.type==='series') return item.provider==='TVmaze'&&Number.isSafeInteger(item.id)&&item.id>0
  if(typeof item.id!=='string') return false
  if(row.type==='music'&&item.provider==='MusicBrainz')
    return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item.id)
  return (row.type==='film'||row.type==='music')&&item.provider==='Wikidata'&&/^Q[1-9]\d{0,14}$/.test(item.id)
}

// RC37 used the nearest folder for explicit season/episode names.
// Recover only links proved by the physical ancestry, never by title alone.
export function seriesComponent(row,folderById){
  const local=row.group
  if(row.type!=='series'||!row.seriesRoot||row.manual||row.pinned||row.review||row.personal||
    row.removed||row.excluded||row.veto||row.separated||row.conflicts?.length||
    row.relations?.length||row.rejectedGroups?.length||row.year||!row.title||
    !Number.isSafeInteger(row.season)||!Number.isSafeInteger(row.episodes?.[0])) return local
  const title=normalized(row.title)
  if(local!==JSON.stringify(['series',title,row.seriesRoot])) return local
  let root=row.seriesRoot
  for(let depth=0;depth<4;depth++){
    const folder=folderById?.(root)
    if(!folder||!folder.folder||folder.excluded||folder.trash||folder.trashed||folder.pending||folder.temporary){
      // A filtered view may receive a previously resolved local alias
      // without permission to display the folder labels.
      return row.workIdentity?.startsWith('["series",')?row.workIdentity:local
    }
    if(!seriesContainer(folder.name,row.title,row.season,row.episodes[0])) break
    if(!folder.parent){root='';break}
    root=folder.parent
  }
  return root===row.seriesRoot?local:JSON.stringify(['series',title,root])
}

// Resolve authorised rows together, never by traversing provider edges.
// group survives storage and rescans. Only the view gets a partition key
// when a local component contains incompatible editions or adaptations.
export function resolveWorks(rows,folderById){
  const result=new Map(),components=new Map(),roots=new Map()
  // A projection may be fed back by a filtered center. Recompute aliases
  // from current evidence only, keeping references for unchanged cards.
  const projected=new Map()
  for(let row of rows){
    if(row.workIdentity!==undefined||row.workConflict!==undefined){
      projected.set(row.id,row)
      const {workIdentity,workConflict,...source}=row
      row=source
    }
    result.set(row.id,row)
    if(!['series','film','music'].includes(row.type)||row.removed||!usable(row.group)||row.group===row.id) continue
    const local=seriesComponent(projected.get(row.id)||row,folderById)
    if(local!==row.group) result.set(row.id,{...row,workIdentity:local})
    if(row.veto||row.separated||rejected(row,local)){
      result.set(row.id,{...row,workIdentity:row.id})
      continue
    }
    if(!components.has(local)) components.set(local,[])
    components.get(local).push(row)
  }
  for(const [local,list] of components){
    if(list.length<2&&!isVerified(list[0])) continue
    const proofs=new Set(),years=new Set(),editions=new Set()
    for(const row of list){
      if(row.year) years.add(String(row.year))
      editions.add(normalized(row.edition))
      if(!isVerified(row)) continue
      proofs.add(JSON.stringify([row.editorial.provider,row.editorial.id]))
      if(row.editorial.year) years.add(String(row.editorial.year))
    }
    const conflict=proofs.size>1||years.size>1||editions.size>1
    if(!conflict&&proofs.size===1&&list[0].type==='series'&&
      list.every(row=>!row.review&&!row.personal&&!row.excluded&&!row.conflicts?.length&&
        !row.relations?.length&&!row.rejectedGroups?.length&&(!row.editorial||isVerified(row)))){
      const external=confirmedKey(list.find(isVerified))
      if(external!==local){
        if(!roots.has(external)) roots.set(external,[])
        roots.get(external).push(list)
      }
    }
    if(!conflict&&(!proofs.size||list.every(isVerified))) continue
    for(const row of list){
      if(!conflict&&displayKey(row)===local) continue
      const item=isVerified(row)?row.editorial:null
      const workIdentity=conflict?JSON.stringify(['partition',local,row.type,item?.provider,item?.id,
        String(row.year||item?.year||''),normalized(row.edition)]):local
      result.set(row.id,{...row,workIdentity,workConflict:conflict})
    }
  }
  // Share one card across separate roots only on direct, compatible proof.
  // Never write this alias back or copy the remote data to local episodes.
  for(const [workIdentity,lists] of roots){
    if(lists.length<2) continue
    for(const list of lists) for(const row of list) result.set(row.id,{...row,workIdentity})
  }
  for(const [id,before] of projected){
    const after=result.get(id)
    if(after.workIdentity===before.workIdentity&&after.workConflict===before.workConflict)
      result.set(id,before)
  }
  return result
}

export function displayKey(row){
  if(row.workIdentity) return row.workIdentity
  // A file verified by TVmaze and its unverified neighbours retain the
  // same physical series identity, including absolute-only episodes.
  if(row.type==='series'&&(row.seriesRoot||row.absolute!=null)) return key(row)
  return confirmedKey(row)
}

function confirmedKey(row){
  const local=key(row), item=row.editorial
  if(!isVerified(row)||row.relations?.length||local===row.id||!usable(local)||
    local.startsWith('["manual",')) return local
  const year=String(row.year||item.year||'')
  if(year&&!/^\d{4}$/.test(year)) return local
  // MusicBrainz identifies a release directly. A Wikidata work alone
  // cannot distinguish different releases, compilations or artists.
  const album=row.type==='music'&&item.provider!=='MusicBrainz'
  const credit=album?normalized(row.albumArtist):''
  if(album&&(!credit||!year||row.compilation)) return local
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

const identity=(row,title)=>JSON.stringify([row.seriesRoot||row.parent||'',normalized(title)])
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
    const base=extra.title?.replace(/(?:\s+-)?\s+(?:bonus|ova|oad|trailer|teaser|extrait|bande annonce)(?: \d+)?$/i,'')
    if(!base||base===extra.title||extra.conflicts?.length||extra.rejectedGroups?.length) continue
    const dest=targets.get(identity(extra,base))
    if(!dest) continue
    if(!bonuses.has(dest)) bonuses.set(dest,[])
    bonuses.get(dest).push(extra)
  }
  return {bonuses,ambiguous}
}

// The detail may show only one file. Resolve its parent from the current
// catalogue. A shared folder is a navigation aid, never an identity.
export function parentMedia(first,groups,source,membershipsForWork=[]){
  const siblings=[], sagas=[]
  function visible(row){
    if(row.removed||row.excluded) return
    const file=source(row)
    if(file&&!file.trashed&&!file.trash&&!file.excluded&&!file.temporary&&!file.pending) return file
  }
  if(!visible(first)) return {siblings,sagas}
  const current=displayKey(first)
  if(['series','music','podcast','audiobook'].includes(first.type)){
    const seen=new Set()
    for(const row of groups.get(current)||[]){
      if(row.type!==first.type||seen.has(row.id)||displayKey(row)!==current||!visible(row)) continue
      seen.add(row.id)
      siblings.push(row.id===first.id?first:row)
    }
    if(!seen.has(first.id)) siblings.length=0
  }
  if(!siblings.length) siblings.push(first)
  for(const group of membershipsForWork){
    const items=[], seen=new Set()
    let belongs=false
    for(const work of group.items){
      if(!work.length) continue
      const id=displayKey(work[0])
      if(seen.has(id)||groups.get(id)!==work) continue
      seen.add(id)
      const rows=work.filter(visible)
      if(id===current&&rows.some(row=>row.id===first.id)) belongs=true
      if(rows.length) items.push(rows)
    }
    if(belongs&&items.length>1) sagas.push({id:group.id,label:group.label,items})
  }
  if(first.type==='film'&&!sagas.length){
    // Read the current Drive parent, not a cached classification from before a move.
    const parent=visible(first)?.parent
    const folder=parent&&visible({id:parent})
    if(folder?.folder&&clean(folder.name)){
      const items=[]
      let belongs=false
      for(const [id,work] of groups){
        const rows=work.filter(row=>row.type==='film'&&visible(row)?.parent===parent&&displayKey(row)===id)
        if(!rows.length) continue
        if(id===current&&rows.some(row=>row.id===first.id)) belongs=true
        items.push(rows)
      }
      if(belongs&&items.length>1){
        const natural=new Intl.Collator('fr',{numeric:true,sensitivity:'base'})
        items.sort(([a],[b])=>natural.compare(a.title||a.name,b.title||b.name)||natural.compare(a.id,b.id))
        sagas.push({folder:true,id:JSON.stringify(['folder',parent]),label:clean(folder.name),items})
      }
    }
  }
  return {siblings,sagas}
}
