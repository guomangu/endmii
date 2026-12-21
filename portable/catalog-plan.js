import {technicalLabels} from './catalog-technical.js'
// Local projections only. No transport, credentials or file handles enter the planner.
const MiB=1024**2
// A rolling device budget, independent of provider pacing and task limits.
const dailyDefault='auto'
// desktop/src/local_state.rs reads at most 6 MiB per device record. Allocate
// one quarter to 24h of metadata starts (512 bytes per JSON entry including
// base64 overhead), leaving room for image starts, task groups and leases.
export const dailyMax=Math.floor(6*MiB/4/512)
export const dailyLimit=value=>Number.isSafeInteger(value)?Math.max(0,Math.min(value,dailyMax)):dailyDefault
export const profiles={
  economy:{group:2,task:100,providers:1,daily:dailyDefault,imageBytes:25*MiB},
  standard:{group:3,task:500,providers:2,daily:dailyDefault,imageBytes:25*MiB},
  rich:{group:5,task:5,providers:3,daily:dailyDefault,imageBytes:25*MiB}
}
export function settings(input,available=['tvmaze','wikidata','commons','wikipedia']){
  const profile=Object.hasOwn(profiles,input?.profile)?input.profile:'economy'
  const limits={}
  for(const [name,max] of Object.entries(profiles[profile])){
    const limit=input?.limits?.[name]
    limits[name]=name==='daily'?dailyLimit(limit):Number.isSafeInteger(limit)?Math.max(0,Math.min(limit,max)):max
  }
  // RC47 persisted the previous default even when no ceiling was chosen.
  if(limits.daily===1000&&input?.limits?.dailyCustom!==true) limits.daily=dailyDefault
  if(limits.daily!==dailyDefault&&input?.limits?.dailyCustom===true) limits.dailyCustom=true
  const enabled=input?.enabled===true
  const providers=Array.isArray(input?.providers)?available.filter(id=>input.providers.includes(id)):[]
  return {profile,enabled,limits,providers:enabled?providers:[],...(enabled&&input.automatic===true?{automatic:true}:{})}
}
const normalize=value=>String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
const languages={fr:'fr',fra:'fr',fre:'fr',french:'fr',francais:'fr',francaise:'fr',en:'en',eng:'en',english:'en',anglais:'en'}
function language(value){
  const token=normalize(value).split('-')[0]
  return Object.hasOwn(languages,token)?languages[token]:token
}
function test(id,value,term){
  const values=(Array.isArray(value)?value:[value]).map(normalize).filter(Boolean)
  if(term==='?' || term==='inconnu') return values.length===0
  if(id==='language' || id==='original') return values.some(item=>language(term.includes('·')?item:item.split('·').pop())===language(term))
  return values.some(item=>item.includes(term))
}
function membership(row,axis,folder){
  const e=row.editorial, genre=axis==='genre'
  const canonical=x=>String(x??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()
  const denied=new Set([row.exclusions?.[axis]].flat().map(canonical))
  const facts=e?.facts?.filter(f=>f?.property===(genre?'P136':'P495')).map(f=>f.value)
  const inferred=genre&&row.type==='music'&&/^rap$/i.test(row.folderName||folder)?'Rap':null
  return [row[axis],row.tags?.[axis],facts,inferred,...(genre?[row.genres,e?.genres]:[e?.countries,e?.country])]
    .flat().filter(x=>x!=null&&!denied.has(canonical(x)))
}
export function matchesFacets(row,file,terms,folder){
  for(const [id,alternatives] of terms){
    const value=id==='folder'?folder:
      id==='genre'||id==='country'?membership(row,id,folder):
      id==='language'?(row.technical?technicalLabels(row,file).languages:file.languages??file.language??row.languages??row.language??row.knownTags?.language):
      id==='original'?row.editorial?.languages??row.editorial?.language:
      id==='provider'?row.editorial?.provider:
      id==='hint'?row.indications?.map(x=>x.value):
      id==='quality'?technicalLabels(row,file).quality:
      id==='year'?row.year:row.edition
    if(!alternatives.some(term=>test(id,value,normalize(term)))) return false
  }
  return true
}

export function ambiguousSource(row){
  return !!(row.review || row.conflicts?.length || row.type==='unknown')
}
export function eligibleSource(row){
  return !ambiguousSource(row) && !row.removed && !row.pinned && !row.rejectedGroups?.length
}

export function* requestPlan(groups,config,allowed,goal='essential'){
  const counts={groups:0,files:0,isolated:0,local:0,excluded:0,review:0,eligible:0,limit:0,types:new Map(),providers:new Map()}
  let work=0
  for(const list of groups){
    if(!list.length) continue
    let first, sufficient=true, ambiguous=false
    for(const row of list){
      if(++work%500===0) yield
      if(!eligibleSource(row) || !allowed(row)){
        counts.isolated++
        ambiguous ||= ambiguousSource(row)
        continue
      }
      first ??= row
      const item=row.editorial
      if(!(goal==='summary'?item?.summary:goal==='image'?item?.image:goal==='refresh'?false:item?.id)) sufficient=false
    }
    counts.groups++
    counts.files+=list.length
    if(!first){
      if(ambiguous) counts.review++
      else counts.excluded++
      continue
    }
    counts.types.set(first.type,(counts.types.get(first.type)||0)+1)
    if(sufficient){counts.local++;continue}
    const provider=first.type==='series'?'tvmaze':['music','film'].includes(first.type)?'wikidata':null
    if(!provider || !config.enabled || !config.providers.includes(provider) || !config.limits.providers ||
      !(first.type==='music'?first.album:first.title)){counts.excluded++;continue}
    counts.eligible++
    counts.providers.set(provider,(counts.providers.get(provider)||0)+1)
  }
  counts.limit=Math.min(counts.eligible*config.limits.group,config.limits.task,
    config.limits.daily===dailyDefault?Infinity:config.limits.daily)
  return counts
}

// No transport here. Only the batch dispatcher supplies actual request/cache totals.
export function diagnosis(list,config,allowed,identity){
  const linked=new Set(), blockers=new Set()
  let manual=false,automatic=false,identified=false,record=false,image=false
  for(const row of list){
    identified||=!ambiguousSource(row)
    record||=!!row.editorial?.id
    image||=!!(row.editorial?.poster||row.editorial?.image)
    for(const ep of row.editorial?.episodes||[]){
      if(ep.id==null||ep.showId!=null&&ep.showId!==row.editorial.id) continue
      const proof=row.providerPosition
      if(row.season===ep.season&&row.episodes?.includes(ep.number)||
         proof?.mapping==='verified'&&proof.provider===row.editorial.provider&&proof.showId===row.editorial.id&&
         proof.episodeId===ep.id&&proof.absolute===row.absolute&&Number.isSafeInteger(row.absolute))
        linked.add(JSON.stringify([row.editorial.provider,row.editorial.id,ep.id]))
    }
    const provider=row.type==='series'?'tvmaze':['film','music'].includes(row.type)?'wikidata':null
    if(row.searchRefused) blockers.add('Recherche refusée pour cette œuvre')
    else if(!allowed(row)||row.personal) blockers.add('Confidentialité ou périmètre')
    else if(row.workConflict||row.conflicts?.length) blockers.add('Identités contradictoires')
    else if(row.veto||row.separated||row.rejectedGroups?.length||row.pinned) blockers.add('Décision protégée')
    else if(!provider||!config.enabled||!config.providers.includes(provider)) blockers.add('Service indisponible ou désactivé')
    else if(!config.limits.providers||!config.limits.daily||!config.limits.group||!config.limits.task) blockers.add('Limite de recherche')
    else if(!eligibleSource(row)||!(row.type==='music'?row.album:row.title)) blockers.add('Identification à confirmer')
    else{
      manual=true
      if(!config.automatic) blockers.add('Mode automatique désactivé')
      else if(identity(row)) automatic=true
      else blockers.add(row.editorial?'Fiche conservée':'Preuves insuffisantes pour une recherche automatique')
    }
  }
  return {identified,manual,automatic,record,image,linked:linked.size,blockers:[...blockers]}
}
