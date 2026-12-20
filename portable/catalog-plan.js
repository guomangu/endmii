// Local projections only. No transport, credentials or file handles enter the planner.
const MiB=1024**2
export const profiles={
  economy:{group:2,task:100,providers:1,daily:1000,imageBytes:25*MiB},
  standard:{group:3,task:500,providers:2,daily:1000,imageBytes:25*MiB},
  rich:{group:5,task:5,providers:3,daily:1000,imageBytes:25*MiB}
}
export function settings(input,available=['tvmaze','wikidata','commons','wikipedia']){
  const profile=Object.hasOwn(profiles,input?.profile)?input.profile:'economy'
  const limits={}
  for(const [name,max] of Object.entries(profiles[profile])){
    const limit=input?.limits?.[name]
    limits[name]=Number.isSafeInteger(limit)?Math.max(0,Math.min(limit,max)):max
  }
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
  if(id==='language' || id==='original') return values.some(item=>language(item)===language(term))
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
      id==='language'?(file.languages??file.language??row.languages??row.language??row.knownTags?.language):
      id==='original'?row.editorial?.languages??row.editorial?.language:
      id==='provider'?row.editorial?.provider:
      id==='hint'?row.indications?.map(x=>x.value):
      id==='quality'?file.media?.width>0?(file.media.width>=3840?'4K':file.media.width>=1920?'1080p':file.media.width>=1280?'720p':'SD'):null:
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
  counts.limit=Math.min(counts.eligible*config.limits.group,config.limits.task,config.limits.daily)
  return counts
}
