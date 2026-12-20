// Pure data boundary. Only values known to the authorised index cross it.
const string=(s,n=512)=>typeof s==='string' && s.length<=n ? s : ''
const key=s=>s.normalize('NFC').toLowerCase()
const clean=s=>s.normalize('NFC').replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/[._\s]+/g,' ').trim()
const generic=/^(?:films?|videos?|vidéos?|downloads?|téléchargements?|series|séries|divers|archives|vrac|anime|music|musique|audio|backup|4k|à trier)$/i
const seasonName=/^(?:season|saison|staffel|temporada|s) ?(\d{1,3})$/i
const discName=/^(?:disc|disk|cd|disque) ?(\d{1,3})$/i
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
    for(const k of ['album','albumArtist','artist','title','year','track','disc']){
      const value=e.knownTags[k]
      if(string(value)||Number.isSafeInteger(value)&&value>=0) row.knownTags[k]=String(value)
    }
  }
  return row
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
  if(!label||/^(?:img \d+|download|track ?\d+|video|vidéo|[\da-f-]{24,})$/i.test(label)) return row
  function group(type,title,...parts){
    return Object.assign(row,{type,title,group:JSON.stringify([type,key(title),...parts]),review:false,reason:'Classement local probable'})
  }
  if(isAudio){
    const tags=e.knownTags||{}, disc=discName.exec(parent)
    const folder=disc?above:parent, performer=disc?third:above
    const full=/^(.+?) - (.+?) - (\d{1,3}) - (.+)$/.exec(label)
    const number=/^(?:(\d)-)?(\d{1,3})(?: sur \d+)?(?: (?:- )?(.+))?$/.exec(label)
    const parts=number?.[3]?.split(' - ')||[]
    const album=tags.album||full?.[2]||(!generic.test(folder)?folder:'')
    const albumArtist=tags.albumArtist||full?.[1]||(!generic.test(performer)?performer:'')
    const artist=tags.artist||(parts.length>1?parts.shift():'')||albumArtist||album
    const title=tags.title||full?.[4]||parts.join(' - ')||label
    row.type='music'
    row.disc=Number(tags.disc||disc?.[1]||number?.[1]||1)
    const track=tags.track||full?.[3]||number?.[2]
    if(track) row.track=Number(track)
    if(!album && /^\d+$/.test(label)) return row
    Object.assign(row,{album,artist,albumArtist,title})
    if(!album||!albumArtist&&!parts.length) return row
    group('music',title)
    row.group=JSON.stringify(['album',folders[disc?1:0]?.id||e.id,key(album),key(albumArtist)])
    return row
  }
  if(/\b(?:trailer|bonus|ova|oad|teaser|extrait|bande annonce)\b/i.test(label)) return group('bonus',label,e.id)
  const season=seasonName.exec(parent)
  const series=/(?:^| )(?:s(?:aison|eason)?|staffel|temporada) ?(\d{1,3}) ?(?:épisode|episode|ep|e) ?(\d+)|(?:^| )(\d{1,2})x(\d{1,3})\b|(?:^| )ep? ?(\d+)\b/i.exec(label)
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

export function* analyzeSteps(entries,roots=null,batch=100){
  const index=new Map(), state=new Map(), selected=roots==null?null:new Set(roots)
  const counts={examined:0,classified:0,review:0,unknown:0,ignored:0,auxiliary:0,errors:0}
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
    if(scope!==2) continue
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
    const row=classify(safe,folders,name.slice(0,-ext.length-1),audio.test(ext))
    counts[row.type==='unknown'?'unknown':row.review?'review':'classified']++
    rows.push(row)
  }
  yield page()
}

const natural=new Intl.Collator('fr',{numeric:true})
export function compareRows(a,b){
  return natural.compare(a.group,b.group)||(a.season??Infinity)-(b.season??Infinity)||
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
