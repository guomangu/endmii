// Explicitly selected provider records only. No raw HTML, arbitrary links,
// source names, or unbounded lists are retained from provider responses.
const text=(value,n=140)=>typeof value==='string'?value.slice(0,n).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim():''
const date=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value:''
export const wikiId=value=>typeof value==='string'&&/^Q[1-9]\d{0,14}$/.test(value)
// Unlabelled Wikidata items cannot attest a title. Keep validating the
// envelope and identifiers before excluding them from both cache and search.
export function wikiSearchRows(rows){
  if(!Array.isArray(rows)||rows.length>20||!rows.every(item=>wikiId(item?.id)&&
    (item.label==null||typeof item.label==='string'&&item.label.length<=240))) return
  return rows.filter(item=>item.label?.trim()).map(({id,label,description,match})=>({
    id,label,...(typeof description==='string'?{description:description.slice(0,600)}:{}),...(typeof match?.text==='string'&&match.text.length<=140?{match:{text:text(match.text)}}:{})
  }))
}
const compact=value=>Object.fromEntries(Object.entries(value).filter(([,v])=>Array.isArray(v)?v.length:v!=null&&v!==''))
export function validPosition(e){
  return Number.isSafeInteger(e?.season)&&e.season>=0&&e.season<10000&&
    Number.isSafeInteger(e.number)&&e.number>=0&&e.number<10000
}
export function seriesDetails(raw){
  if(!Number.isSafeInteger(raw?.id)||raw.id<=0||!text(raw.name)) throw Error('Série invalide')
  const {cast=[],episodes=[]}=raw._embedded||{}
  if(!Array.isArray(cast)||!Array.isArray(episodes)) throw Error('Détails invalides')
  return compact({
    language:text(raw.language),country:text((raw.network||raw.webChannel)?.country?.name),
    genres:Array.isArray(raw.genres)?raw.genres.slice(0,12).map(g=>text(g,50)).filter(Boolean):[],
    dates:[date(raw.premiered),date(raw.ended)].filter(Boolean).join(' – '),
    truncated:cast.length>24||episodes.length>2000||episodes.some(e=>!validPosition(e))||undefined,
    cast:cast.slice(0,24).map(c=>({
      ...(Number.isSafeInteger(c?.person?.id)&&c.person.id>0?{personId:c.person.id}:{}),
      ...(Number.isSafeInteger(c?.character?.id)&&c.character.id>0?{roleId:c.character.id}:{}),
      name:text(c?.person?.name,90),role:text(c?.character?.name,90),
      bio:[date(c?.person?.birthday),text(c?.person?.country?.name,60)].filter(Boolean).join(' · ')})).filter(c=>c.name),
    coverage:cast.length>24||episodes.length>2000||episodes.some(e=>!validPosition(e))?'partial':undefined,
    episodes:episodes.slice(0,20000).filter(validPosition).map(e=>({
        ...(Number.isSafeInteger(e.id)&&e.id>0?{id:e.id,showId:raw.id}:{}),
        ...(e.type==='significant_special'||e.type==='insignificant_special'?{special:true}:{}),
        ...(Number.isSafeInteger(e.id)&&e.id>0&&/^https:\/\/static\.tvmaze\.com\/uploads\/images\/medium_landscape\/\d{1,8}\/\d{1,12}\.jpg$/.test(e.image?.medium)?{image:e.image.medium}:{}),
        season:e.season,number:e.number,title:text(e.name),date:date(e.airdate)}))
  })
}
function translated(values,n){
  return text(values?.fr?.value,n)||text(values?.en?.value,n)||text(values?.mul?.value,n)
}
function values(entity,key){
  const claims=entity?.claims?.[key]
  return Array.isArray(claims)?claims.slice(0,60).filter(c=>c?.rank!=='deprecated')
    .map(c=>c?.mainsnak?.datavalue?.value).filter(Boolean):[]
}
function references(entity,key){
  return values(entity,key).map(v=>v.id).filter(wikiId)
}
// Fetch only the bounded set of public identifiers needed by this card.
const roles={P179:'Saga',P364:'Langue originale',P495:'Pays',P175:'Artiste',P136:'Genre',
  P57:'Réalisation',P161:'Interprétation',P658:'Piste',P1080:'Univers',P272:'Production'}
export function related(entity,legacy=false){
  const keys=Object.keys(roles)
  if(legacy) keys.splice(8)
  const lists=keys.map(k=>references(entity,k).slice(0,k==='P658'?30:12))
  // Preserve RC29 cache keys when possible, and share the budget fairly for large records.
  const ids=[...new Set(lists.flat())]
  if(legacy || ids.length<=48) return ids.slice(0,48)
  return [...new Set(Array.from({length:30},(_,i)=>lists.map(list=>list[i])).flat().filter(Boolean))].slice(0,48)
}
// Ignore statement order. Prefer dates of preferred rank, then the earliest
// precise release within that rank, even if a later reissue appears first.
function statementYear(entity,property){
  const statements=entity.claims?.[property]
  if(!Array.isArray(statements)) return
  let preferred,normal
  for(const claim of statements.slice(0,60)){
    if(claim?.rank==='deprecated') continue
    const time=claim?.mainsnak?.datavalue?.value
    if(!Number.isInteger(time?.precision)||time.precision<9||time.precision>14) continue
    const year=/^\+(\d{4})-/.exec(time.time)?.[1]
    if(!year) continue
    if(claim.rank==='preferred'){
      if(!preferred||year<preferred) preferred=year
    }else if(!normal||year<normal) normal=year
  }
  return preferred||normal
}
// Only explicit instance-of statements can attest a type. Leave
// unrecognized subclasses undecided instead of guessing from a description.
const kinds=new Map([['Q11424','film'],['Q482994','music'],['Q208569','music'],
  ['Q5398426','series'],['Q5','other'],['Q16521','other'],['Q188451','other']])
export function entityDetails(entity,people={}){
  if(!wikiId(entity?.id)||!translated(entity.labels)) throw Error('Entité invalide')
  const instanceOf=[...new Set(references(entity,'P31'))]
  const types=new Set(instanceOf.map(id=>kinds.get(id)).filter(Boolean))
  const verifiedType=types.size>1?'conflict':types.values().next().value
  const label=id=>translated(people[id]?.labels,90)
  function names(key){
    const labels=references(entity,key).slice(0,key==='P658'?30:12).map(label).filter(Boolean)
    return key==='P658'?labels:[...new Set(labels)]
  }
  const facts=[]
  for(const [property,role] of Object.entries(roles)){
    for(const id of new Set(references(entity,property).slice(0,property==='P658'?30:12))){
      const labels=people[id]?.labels
      if(label(id)) facts.push({id,property,role,value:label(id),language:text(labels?.fr?.value)?'fr':text(labels?.en?.value)?'en':'mul'})
    }
  }
  // Keep untranslated relations. Statement order cannot determine rank.
  // Preserve competing qualifiers without selecting one arbitrarily.
  const relations=new Map()
  for(const claim of Array.isArray(entity.claims?.P179)?entity.claims.P179.slice(0,60):[]){
    const id=claim?.mainsnak?.datavalue?.value?.id
    if(!wikiId(id)||claim.rank==='deprecated') continue
    const qualifiers=claim.qualifiers?.P1545
    if(!relations.has(id)) relations.set(id,[])
    if(Array.isArray(qualifiers)) for(const q of qualifiers.slice(0,12))
      relations.get(id).push(text(q?.datavalue?.value,48))
  }
  const sagaRelations=[...relations].map(([id,ranks])=>{
    const rank=ranks.length===1&&/^0*[1-9]\d{0,6}$/.test(ranks[0])?Number(ranks[0]):undefined
    const fact=facts.find(f=>f.id===id&&f.property==='P179')
    return compact({id,label:label(id),summary:translated(people[id]?.descriptions,600),language:fact?.language,rank,rawRanks:rank?undefined:ranks})
  })
  const cast=[]
  for(const [key,role] of [['P57','Réalisation'],['P161','Interprétation'],['P175','Artiste']]){
    for(const id of references(entity,key).slice(0,12)){
      if(label(id)) cast.push({personId:id,roleId:key,name:label(id),role,bio:translated(people[id]?.descriptions,160)})
    }
  }
  // P658 ordering in the response is arbitrary. Only one explicit P1545
  // qualifier can support a local disc / track association.
  const trackDetails=[]
  const claims=entity.claims?.P658
  for(const claim of Array.isArray(claims)?claims.slice(0,30):[]){
    const id=claim?.mainsnak?.datavalue?.value?.id, order=claim?.qualifiers?.P1545
    if(claim?.rank==='deprecated'||!wikiId(id)||!Array.isArray(order)||order.length!==1) continue
    const position=/^(?:([1-9]\d?)[.-])?([1-9]\d{0,2})$/.exec(order[0]?.datavalue?.value)
    if(position&&label(id)) trackDetails.push({id,parent:entity.id,disc:Number(position[1]||1),
      number:Number(position[2]),title:label(id)})
  }
  // A birth date may describe an artist but cannot establish a release.
  const year=statementYear(entity,'P577')
  const dates=year||(instanceOf.includes('Q5')?statementYear(entity,'P569'):undefined)
  return compact({id:entity.id,commonsTitle:commonsFile(entity),instanceOf,verifiedType,name:translated(entity.labels),
    englishTitle:verifiedType==='film'&&entity.labels.en?.value!==translated(entity.labels)?text(entity.labels.en?.value):undefined,summary:translated(entity.descriptions,600),
    year,dates,cast,sagaRelations,genres:names('P136'),saga:names('P179')[0],
    facts,universes:names('P1080'),studios:names('P272'),directors:names('P57'),artists:names('P175'),sagas:names('P179'),
    countries:names('P495'),languages:names('P364'),
    artist:names('P175').join(', '),country:names('P495')[0],language:names('P364')[0],tracks:names('P658'),trackDetails})
}

// Wikimedia filenames can only be obtained from a public item's statements.
export function commonsFile(entity){
  return values(entity,'P18').find(v=>typeof v==='string' && v.length<=200 &&
    /^[\p{L}\p{M}\p{N} ()_',.\-]+\.jpe?g$/iu.test(v))
}
export function commonsPreview(data){
  const info=data?.query?.pages?.[0]?.imageinfo?.[0]
  if(!['CC0','Public domain','CC0 1.0'].includes(info?.extmetadata?.LicenseShortName?.value)||
    info.extmetadata.Restrictions?.value||!(info.thumbwidth>0&&info.thumbwidth<=800&&info.thumbheight>0&&info.thumbheight<=1200))
    return
  const url=new URL(info.thumburl)
  if(url.origin!=='https://upload.wikimedia.org'||url.username||url.password||
    !/^\/wikipedia\/commons\/(?:thumb\/)?[a-f0-9]\/[a-f0-9]{2}\/[^/]+(?:\/[^/]+)?\.jpe?g$/i.test(url.pathname)||
    /%(?:2f|5c|00)/i.test(url.pathname)) return
  return url.origin+url.pathname
}


const present=v=>v!=null&&v!==''&&(!Array.isArray(v)||v.length>0)
const same=(a,b)=>a?.id!=null&&a.id===b?.id&&a.provider===b.provider
const normalized=value=>String(value??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()
function mergeList(key,old,update){
  const retained=new Map()
  const labels=new Map()
  const creditLabel=v=>JSON.stringify([normalized(v.name),normalized(v.role)])
  if(key==='cast') for(const v of [...old,...update]){
    if(v.personId==null) continue
    const label=creditLabel(v), identity=JSON.stringify([v.personId,v.roleId??normalized(v.role)])
    if(!labels.has(label)) labels.set(label,identity)
    else if(labels.get(label)!==identity) labels.set(label,null)
  }
  for(const v of [...old,...update]){
    let id=JSON.stringify(v)
    if(key==='cast') id=v.personId!=null?JSON.stringify([v.personId,v.roleId??normalized(v.role)]):
      labels.get(creditLabel(v))||creditLabel(v)
    if(key==='sagaRelations') id=v.id
    if(key==='facts') id=JSON.stringify([v.id,v.property,v.language])
    if(key==='trackDetails') id=JSON.stringify([v.parent,v.disc,v.number,v.id])
    const prev=retained.get(id)
    if(prev&&typeof v==='object'){
      const merged={...prev,...compact(v)}
      if(key==='sagaRelations'&&v.rawRanks) delete merged.rank
      if(key==='sagaRelations'&&v.rank) delete merged.rawRanks
      retained.set(id,merged)
    }else retained.set(id,v)
  }
  return [...retained.values()]
}
export function mergeFields(previous,update){
  const merged={...previous}
  for(const [key,value] of Object.entries(update)){
    if(!present(value)) continue
    const old=previous?.[key]
    // A partial response may omit either endpoint of the series run.
    if(key==='dates'&&typeof old==='string'&&old.includes(' – ')&&!String(value).includes(' – ')) continue
    if(Array.isArray(value)&&(Array.isArray(old)||key==='cast')&&!['episodes','dates'].includes(key)){
      const retained=mergeList(key,Array.isArray(old)?old:[],value)
      if(retained.length>256){merged.truncated=true;merged.coverage='partial'}
      merged[key]=retained.slice(0,256)
    }else merged[key]=value
  }
  return merged
}

function episodeIndex(item){
  const ids=new Map(),positions=new Map()
  const add=(map,key,value)=>map.set(key,map.has(key)?null:value)
  for(const ep of item.episodes||[]){
    if(!validPosition(ep)||ep.showId!=null&&ep.showId!==item.id) continue
    if(Number.isSafeInteger(ep.id)&&ep.id>0) add(ids,ep.id,ep)
    add(positions,ep.season+':'+ep.number,ep)
  }
  return (row)=>{
    const proof=row.providerPosition
    const mapped=proof?.mapping==='verified'&&proof.provider===item.provider&&
      proof.showId===item.id&&Number.isSafeInteger(row.absolute)&&proof.absolute===row.absolute&&ids.get(proof.episodeId)
    return mapped?[mapped]:row.absolute!=null?[]:[...new Set(row.episodes||[])].map(n=>positions.get(row.season+':'+n))
      .filter(ep=>ep&&(!ep.id||ids.get(ep.id)===ep))
  }
}

// A check with no new business value is tracked by the scheduler, separately
// from this per-field evidence for the last accepted value.
function evidenceFor(old,card,row){
  const fields={...old?.fields}
  for(const key of ['name','summary','genres','cast','directors','artists','country','language','dates','poster','episodes','tracks']){
    if(key==='episodes'&&row.type!=='series'||key==='tracks'&&row.type!=='music') continue
    const locked=!!old?.fields?.[key]?.locked
    if(locked){
      if(key in old) card[key]=old[key]
      else delete card[key]
      continue
    }
    if(fields[key]&&JSON.stringify(old[key])===JSON.stringify(card[key])) continue
    fields[key]={provider:card.provider,id:card.id,at:card.checkedAt,version:card.projectionVersion,
      state:present(card[key])?'present':'notProvided',locked:false}
  }
  return fields
}

// Recompute from the actual retained values after a projection or a merge.
// Combining the two clients’ flags can resurrect a locked absence or miss
// an episode pair assembled from two individually incomplete responses.
export function updateCoverage(card,row){
  const count=row.absolute!=null?1:new Set(row.episodes||[]).size
  const selected=row.type==='series'&&count?episodeIndex(card)(row):[]
  const complete=count>0&&selected.length===count&&selected.every(ep=>ep.title)&&!card.positionConflicts?.length
  card.fieldCoverage={...card.fieldCoverage,identity:true,summary:!!card.summary,genres:!!card.genres?.length,
    credits:!!(card.cast?.length||card.directors?.length||card.artists?.length),
    illustration:!!(card.poster||card.image),episodes:complete}
  if(count&&row.type==='series'){
    if(!complete||card.truncated) card.coverage='partial'
    else delete card.coverage
    if(complete&&selected.length===card.episodes.length&&!card.fields?.episodes?.locked) card.episodes=selected
  }
}

export function projectEditorial(list,item){
  const select=episodeIndex(item)
  return list.map(row=>{
    const old=same(row.editorial,item)?row.editorial:undefined
    const editorial=mergeFields(old,item)
    if(item.episodes||old?.episodes||row.type==='series'){
      const retained=old?episodeIndex(old)(row):[]
      const episodes=new Map(retained.map(ep=>[ep.season+':'+ep.number,ep]))
      for(const ep of select(row)){
        const key=ep.season+':'+ep.number, previous=episodes.get(key)
        const byId=ep.id&&retained.find(old=>old.id===ep.id)
        // A verified absolute mapping follows the ID even after renumbering.
        // For a double episode, a move between its two slots is ambiguous.
        if(byId&&byId!==previous&&row.absolute!=null){
          episodes.delete(byId.season+':'+byId.number)
          episodes.set(key,mergeFields(byId,ep))
          continue
        }
        if(byId&&byId!==previous||previous?.id&&ep.id&&previous.id!==ep.id){
          const conflicts=(editorial.positionConflicts||[]).filter(entry=>entry.id!==ep.id)
          editorial.positionConflicts=[...conflicts,ep].slice(-20)
          continue
        }
        episodes.set(key,mergeFields(previous,ep))
      }
      editorial.episodes=[...episodes.values()]
    }
    if(row.type==='music'&&item.provider==='Wikidata'){
      const normalized=value=>String(value||'').trim().normalize('NFC').toLowerCase()
      const edition=row.edition||'',disc=row.disc||1
      const matches=(editorial.trackDetails||[]).filter(t=>t.parent===item.id&&t.number===row.track&&t.disc===disc)
      const title=normalized(row.knownTags?.title)
      const prior=old?.sourceTrack
      if(prior&&(prior.edition!==edition||prior.disc!==disc||prior.number!==row.track||
        title&&normalized(prior.title)!==title)) delete editorial.sourceTrack
      if(matches.length===1&&title&&normalized(matches[0].title)===title&&
        (!editorial.sourceTrack||editorial.sourceTrack.id===matches[0].id))
        editorial.sourceTrack={...matches[0],edition}
    }
    if(item.automatic&&item.fieldCoverage){
      editorial.fields=evidenceFor(old,editorial,row)
      updateCoverage(editorial,row)
      if(old){
        const changed=['name','year','summary','language','country','poster','dates'].filter(k=>old[k]&&old[k]!==editorial[k])
        if(changed.length) editorial.history=[...(old.history||[]),Object.fromEntries(changed.map(k=>[k,old[k]]))].slice(-5)
        const content=({checkedAt,recheckAt,...fields})=>JSON.stringify(fields)
        if(content(old)===content(editorial)) return row
      }
    }
    return {...row,editorial}
  })
}
