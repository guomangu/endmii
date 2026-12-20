// Pure data boundary. Only values known to the authorised index cross it.
const string=(s,n=512)=>typeof s==='string' && s.length<=n ? s : ''
const key=s=>s.normalize('NFC').toLowerCase()
const clean=s=>s.normalize('NFC').replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/[._\s]+/g,' ').trim()
const generic=/^(?:films?|videos?|vidéos?|downloads?|téléchargements?|series|séries|divers|archives|vrac|anime|music|musique|audio|backup|4k|à trier)$/i
const seasonName=/^(?:season|saison|staffel|temporada|s) ?(\d{1,3})$/i
const discName=/^(?:disc|disk|cd|disque) ?(\d{1,3})$/i
const episodePattern=/(?:^| )(?:s(?:aison|eason)?|staffel|temporada) ?(\d{1,3}) ?(?:épisode|episode|ep|e) ?(\d+)|(?:^| )(\d{1,2})x(\d{1,3})\b|(?:^| )ep? ?(\d+)\b/i
const audio=/^(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|aiff|wma|m4b)$/
const video=/^(?:mp4|m4v|mov|webm|mkv|ogv|avi|wmv|mpg|mpeg|m2ts|flv)$/
const aux=/^(?:srt|vtt|ass|ssa|sub|nfo|jpg|jpeg|png|webp|m3u8?|cue)$/
const technical=/\b(?:2160p|1080[pi]|720p|480p|\d{3,4}x\d{3,4}|WEB[- .]?DL|Blu[- ]?Ray|HEVC|[hx]26[45]|AV1|HDR10\+?|VOSTFR|MULTi|DTS|FLAC|\d{2,3}kbps)\b/gi

export function project(e){
  const row={id:string(e?.id),parent:e?.parent==null?'':string(e.parent),folder:e?.folder===true,name:string(e?.name,1024)}
  if(e?.invalid || !row.id || (e.parent && !row.parent)) row.invalid=true
  if(e?.trash||e?.trashed||e?.pending||e?.temporary||e?.excluded) row.excluded=true
  if(e?.partial) row.partial=true
  if(Number.isSafeInteger(e?.size)&&e.size>=0) row.size=e.size
  for(const field of ['modified','revision','importedAt']){
    if(Number.isFinite(e?.[field])||string(e?.[field])) row[field]=e[field]
  }
  if(string(e?.mime||e?.type,128)) row.mime=e.mime||e.type
  if(e?.media){
    const {duration,width,height}=e.media
    if([duration,width,height].every(x=>Number.isFinite(x)&&x>=0)) row.media={duration,width,height}
  }
  if(e?.knownTags){
    row.knownTags={}
    for(const k of ['album','albumArtist','artist','author','narrator','composer','edition','title','year','track','disc']){
      const value=e.knownTags[k]
      if(['track','disc','year'].includes(k)){
        const n=typeof value==='number'?value:string(value,12)
        const candidate=/^(\d{1,4})(?:\/\d{1,4})?$/.exec(n)
        if(candidate && +candidate[1]>0) row.knownTags[k]=candidate[1]
      }else if(string(value)) row.knownTags[k]=value
    }
  }
  return row
}

// Explicit context only. A long track or a bare date alone is not a podcast.
function spoken(row,folders,label,tags){
  const names=folders.map(f=>clean(string(f.name,1024)))
  const section=names.findIndex(n=>/^(?:podcasts?|livres? audio|audiobooks?)$/i.test(n))
  if(section<0&&!/\.m4b$/i.test(row.name)) return false
  const podcast=/^podcast/i.test(names[section]||'')
  const part=/^(?:partie|part|tome|vol(?:ume)?) (\d{1,3})$/i.exec(names[0])
  const chapter=/^(?:(?:chapitre|chapter|ch|ep|épisode) ?)?(\d{1,3})(?: - | |$)(.*)$/i.exec(label)
  const date=/^((?:19|20)\d\d)[ -](\d\d)[ -](\d\d)(?: - | |$)(.*)$/.exec(label)
  const offset=part?1:0
  const album=tags.album||(section>offset?names[offset]:'')
  Object.assign(row,{type:podcast?'podcast':'audiobook',album,title:tags.title||date?.[4]||chapter?.[2]||label})
  if(date){
    const value=date.slice(1,4).join('-'), ms=Date.parse(value)
    if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value){
      row.reason='Date incohérente'
      return true
    }
    row.date=value
  }
  if(part) row.disc=+part[1]
  if(tags.track||chapter) row.track=Number(tags.track||chapter[1])
  if(!album||generic.test(album)||(!row.date&&!row.track&&!tags.title)) return true
  row.group=JSON.stringify([row.type,folders[offset]?.id||row.id,key(album),key(tags.author||'')])
  row.review=false
  row.reason='Dossier et numérotation explicites'
  return true
}

function classify(e,folders,stem,isAudio){
  const row={...e,type:'unknown',title:clean(stem)||'Nom trop complexe',group:'source:'+e.id,review:true,reason:'Indices insuffisants'}
  const [parent='',above='',third='']=folders.map(f=>clean(string(f.name,1024)))
  if(!stem || e.size===0 || /\.(exe|bat|cmd|js|scr|zip|pdf)$/i.test(stem)){
    row.reason=!stem?'Nom trop complexe':e.size===0?'Fichier vide':'Double extension suspecte'
    return row
  }
  const indications=Array.from(stem.matchAll(technical),m=>({value:m[0],offset:m.index}))
  if(indications.length) row.indications=indications
  const label=clean(stem.replace(technical,' ')).replace(/\(\s*\)|\[\s*\]/g,'').trim()
  if(!(isAudio&&e.knownTags?.title)&&(!label||/^(?:img \d+|download|track ?\d+|video|vidéo|[\da-f-]{24,})$/i.test(label))) return row
  function group(type,title,...parts){
    return Object.assign(row,{type,title,group:JSON.stringify([type,key(title),...parts]),review:false,reason:'Classement local probable'})
  }
  if(isAudio){
    const tags=e.knownTags||{}, disc=discName.exec(parent)
    for(const field of ['author','narrator','composer','artist']) if(tags[field]) row[field]=tags[field]
    if(spoken(row,folders,label,tags)) return row
    const folder=disc?above:parent, performer=disc?third:above
    const full=/^(.+?) - (.+?) - (\d{1,3}) - (.+)$/.exec(label)
    const number=/^(?:(\d)-)?(\d{1,3})(?: sur \d+)?(?: (?:- )?(.+))?$/.exec(label)
    const parts=number?.[3]?.split(' - ')||[]
    const album=tags.album||full?.[2]||(!generic.test(folder)?folder:'')
    const albumArtist=tags.albumArtist||full?.[1]||(!generic.test(performer)?performer:'')
    const edition=tags.edition||/\b(?:deluxe|remaster(?:ed)?|édition limitée|réédition|anniversary edition)\b/i.exec(album)?.[0]
    if(edition) row.edition=edition
    if(/^(?:various artists|artistes divers|compilation|divers artistes)$/i.test(albumArtist)) row.compilation=true
    const credit=parts.length>1?parts.shift():''
    const artist=tags.artist||credit||albumArtist||(!tags.album?album:'')
    const title=tags.title||full?.[4]||parts.join(' - ')||label
    row.type='music'
    row.disc=Number(tags.disc||disc?.[1]||number?.[1]||1)
    const track=tags.track||full?.[3]||number?.[2]
    if(track) row.track=Number(track)
    if(tags.year) row.year=Number(tags.year)
    if(!album && /^\d+$/.test(label)) return row
    Object.assign(row,{album,artist,albumArtist,title})
    if((tags.track&&number&&+tags.track!==+number[2])||
       (tags.disc&&disc&&+tags.disc!==+disc[1])||
       (disc&&number?.[1]&&+disc[1]!==+number[1])||
       (tags.album&&full&&key(tags.album)!==key(full[2]))){
      row.reason='Indications musicales contradictoires'
      return row
    }
    if(!album||!albumArtist&&!parts.length) return row
    group('music',title)
    row.group=JSON.stringify(['album',folders[disc?1:0]?.id??(full||tags.albumArtist?'':e.id),key(album),key(albumArtist),row.year??null,key(edition||'')])
    return row
  }
  if(/\b(?:trailer|bonus|ova|oad|teaser|extrait|bande annonce)\b/i.test(label)) return group('bonus',label,e.id)
  const season=seasonName.exec(parent)
  const series=episodePattern.exec(label)
  const numeric=/^\d{1,3}$/.test(label)
  if(series||season&&numeric){
    const n=series?.[1]??series?.[3]
    const first=Number(series?.[2]??series?.[4]??series?.[5]??label)
    const prefix=series?label.slice(0,series.index).trim():''
    const title=prefix||(season?above:parent)
    const suffix=series?label.slice(series.index+series[0].length):''
    const range=/^ *- *e?(\d+)/i.exec(suffix)
    const last=range?Number(range[1]):first
    if(last<first||last>9999||last-first>49){
      row.reason='Plage incohérente'
      return row
    }
    row.episodes=Array.from({length:last-first+1},(_,i)=>i+first)
    if(!range){
      for(const m of suffix.matchAll(/(?:^|(?<=\d))e(\d+)/gi)){
        if(+m[1]>9999||row.episodes.length>=50) return row
        row.episodes.push(+m[1])
      }
    }
    if(n!=null||season) row.season=Number(n??season[1])
    else { row.reason='Saison à confirmer'; return row }
    if(season&&row.season!==+season[1]){ row.reason='Saisons contradictoires'; return row }
    if(!title||!prefix&&generic.test(title)) return row
    return group('series',title,folders[season?1:0]?.id||'')
  }
  if(numeric){ row.absolute=Number(label); return row }
  if(/^(?:19|20)\d\d (?:0[1-9]|1[0-2]) (?:[0-2]\d|3[01])$/.test(label)) return row
  const cut=/\b(?:director['’]?s cut|extended(?: cut)?|édition longue|remaster(?:ed)?|montage cinéma)\b/i.exec(label)
  if(cut) row.edition=cut[0]
  const film=cut?label.replace(cut[0],'').trim():label
  const dated=/^(.+?) \(?((?:18|19|20)\d\d)\)?$/.exec(film)
  if(!dated){ row.type='film'; row.title=film||label; return row }
  row.year=Number(dated[2])
  return group('film',dated[1],e.parent,row.year,key(row.edition||''))
}

// Only explicit names vote. Keep one candidate per folder and abstain on
// disagreement. Never derive new evidence from a suggested association.
function observe(context,e){
  const name=string(e.name,1024)
  const dot=name.lastIndexOf('.')
  if(dot<1||e.size===0) return
  const ext=name.slice(dot+1).toLowerCase(), base=key(name.slice(0,dot))
  if(aux.test(ext)){
    const stripped=base.replace(/(?:[. _-](?:fr|fra|fre|en|eng|de|es|it|forced|sdh|commentary))+$/i,'')
    for(const stem of new Set([base,stripped])){
      const k=JSON.stringify([e.parent||'',stem])
      const ids=context.sidecars.get(k)||[]
      if(ids.length<9) ids.push(e.id)
      context.sidecars.set(k,ids)
    }
    return
  }
  if(!video.test(ext)) return
  const match=/^(.+?) s(\d{1,3}) ?e(\d{1,4})(?: |$)/i.exec(clean(name.slice(0,dot)))
  if(!match) return
  const title=match[1], season=+match[2], number=+match[3], parent=e.parent||''
  const bucket=context.series.get(parent)||{title,season,numbers:new Map()}
  if(key(bucket.title)!==key(title)||bucket.season!==season) bucket.mixed=true
  else{
    if(title<bucket.title) bucket.title=title
    bucket.numbers.set(number,bucket.numbers.has(number)?2:1)
  }
  context.series.set(parent,bucket)
}

function contextualize(row,stem,context){
  const candidate=context.series.get(row.parent)
  if(row.absolute!==undefined&&candidate){
    if(candidate.mixed) row.reason='Plusieurs séries ou saisons voisines'
    else if(candidate.numbers.size>=3&&!candidate.numbers.has(row.absolute)&&!generic.test(candidate.title)){
      row.suggestion={title:candidate.title,season:candidate.season,episode:row.absolute}
      row.reason='Série suggérée par les épisodes voisins'
    }
  }else if(row.type==='series'&&candidate&&!candidate.mixed&&row.season===candidate.season&&
    key(row.title)===key(candidate.title)&&candidate.numbers.get(row.episodes[0])===2){
    row.review=true
    row.reason='Plusieurs sources pour ce numéro'
  }
  if(context.sidecars.size){
    const ids=context.sidecars.get(JSON.stringify([row.parent,key(stem)]))
    if(ids?.length<=8) row.sidecarCandidates=ids.slice().sort()
  }
}

// Private comparison token, stored inside the encrypted record. It records
// only the dependencies used by classify/contextualize, never content equality.
function dependencies(e,folders,stem,context){
  const b=context.series.get(e.parent)
  let series=null
  if(b?.mixed) series='mixed'
  else if(b){
    const label=clean(stem.replace(technical,' ')).replace(/\(\s*\)|\[\s*\]/g,'').trim()
    const match=episodePattern.exec(label)
    const n=Number(match?.[2]??match?.[4]??match?.[5]??label)
    series=[b.title,b.season,b.numbers.size>=3,b.numbers.get(n)]
  }
  const ids=context.sidecars.size?context.sidecars.get(JSON.stringify([e.parent,key(stem)])):null
  return JSON.stringify([2,e,folders.map(f=>[f.id,string(f.name,1024)]),series,ids?.length<=8?ids.slice().sort():null])
}

export function* analyzeSteps(entries,roots=null,batch=100,reuse=null){
  const index=new Map(), state=new Map(), selected=roots==null?null:new Set(roots)
  const counts={examined:0,reused:0,classified:0,review:0,unknown:0,ignored:0,auxiliary:0,errors:0}
  let rows=[],partial=false,i=0
  batch=Number.isSafeInteger(batch)&&batch>0?batch:100
  const page=()=>({rows,partial,counts:{...counts}})
  for(const raw of entries){
    if(++i%batch===0) yield {...page(),rows:[]}
    if(!raw?.id||raw.invalid||index.has(raw.id)){
      partial=true
      counts.errors++
      if(raw?.id) state.set(raw.id,0)
      continue
    }
    index.set(raw.id,raw)
  }
  if(selected) for(const id of selected) if(id&&!index.has(id)) partial=true
  const context={series:new Map(),sidecars:new Map()}
  // 0 unavailable, 1 authorised outside selection, 2 in selection.
  for(const e of index.values()){
    if(++i%batch===0){ yield page(); rows=[] }
    const chain=[],seen=new Set()
    let node=e, scope=selected&&!selected.has('')?1:2
    while(node){
      if(state.has(node.id)){ scope=state.get(node.id); break }
      if(seen.has(node.id)){ partial=true; scope=0; break }
      seen.add(node.id)
      chain.push(node)
      if(!node.parent) break
      node=index.get(node.parent)
      if(!node?.folder){ scope=0; partial=true; break }
    }
    while(chain.length){
      const f=chain.pop()
      if(f.excluded||f.trash||f.trashed||f.pending||f.temporary) scope=0
      else if(scope&&selected?.has(f.id)) scope=2
      state.set(f.id,scope)
    }
    if(scope&&!e.folder) observe(context,e)
  }
  for(const e of index.values()){
    if(++i%batch===0){ yield page(); rows=[] }
    if(state.get(e.id)!==2) continue
    if(e.partial) partial=true
    if(e.folder) continue
    counts.examined++
    const safe=project(e), name=safe.name
    const ext=/\.([a-z0-9]{1,10})$/i.exec(name)?.[1]?.toLowerCase()||''
    if(aux.test(ext)){ counts.auxiliary++; continue }
    if(name&&!audio.test(ext)&&!video.test(ext)){
      if(['tmp','part','crdownload'].includes(ext)) counts.ignored++
      else counts.unknown++
      continue
    }
    const folders=[]
    for(let f=index.get(e.parent);f&&folders.length<3;f=index.get(f.parent)) folders.push(f)
    const stem=name.slice(0,-ext.length-1)
    const token=dependencies(safe,folders,stem,context)
    const previous=reuse?.get(e.id)?.signature
    const category=typeof previous==='string'?previous.split(':',1)[0]:''
    if(['unknown','review','classified'].includes(category)&&previous===category+':'+token){
      counts.reused++
      counts[category]++
      continue
    }
    const row=classify(safe,folders,stem,audio.test(ext))
    contextualize(row,stem,context)
    const status=row.type==='unknown'?'unknown':row.review?'review':'classified'
    row.signature=status+':'+token
    counts[status]++
    rows.push(row)
  }
  yield page()
}

const natural=new Intl.Collator('fr',{numeric:true})
export function compareRows(a,b){
  return natural.compare(a.group,b.group)||natural.compare(a.date||'',b.date||'')||(a.season??Infinity)-(b.season??Infinity)||
    (a.episodes?.[0]??Infinity)-(b.episodes?.[0]??Infinity)||(a.disc??1)-(b.disc??1)||
    (a.track??Infinity)-(b.track??Infinity)||natural.compare(a.title,b.title)||(a.id<b.id?-1:a.id>b.id?1:0)
}

export function analyze(entries,roots=null){
  const rows=[]
  let last
  for(const page of analyzeSteps(entries,roots)){
    for(const row of page.rows) rows.push(row)
    last=page
  }
  return {...last,rows:rows.sort(compareRows)}
}
