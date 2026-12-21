import {displayKey} from './catalog-relations.js'

// Pure data boundary. Only values known to the authorised index cross it.
const string=(s,n=512)=>typeof s==='string' && s.length<=n ? s : ''
const key=s=>s.normalize('NFC').toLowerCase()
const clean=s=>s.normalize('NFC').replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/[._\s]+/g,' ').trim()
const generic=/^(?:films?|videos?|vidéos?|downloads?|téléchargements?|series|séries|divers|archives|vrac|anim[ée]s?|shows?|tv|music|musique|audio|backup|4k|à trier)$/i
const seasonName=/^(?:season|saison|staffel|temporada|s) ?(\d{1,3})$/i
const extraFolder=/^(?:extras?|bonus|trailers?|teasers?|featurettes?|behind the scenes|deleted scenes|making of|coulisses|scènes coupées|samples?|interviews)$/i
function seasonFolder(name,show){
  name=labelFor(name).replace(/ +[-–—]$/,'')
  const simple=seasonName.exec(name)
  if(simple) return simple
  // A repeated show name followed by a season and its broadcast year.
  const part=/^(.+?) +(?:[-–—] +)?(?:season|saison|staffel|temporada|s) ?(\d{1,3})(?: \((?:19|20)\d\d\))?$/i.exec(name)
  if(part&&show&&key(part[1])===key(show.replace(/ \((?:19|20)\d\d\)$/,""))) return [name,part[2]]
}
const discName=/^(?:disc|disk|cd|disque) ?(\d{1,3})$/i
const episodePattern=/(?:^| )(?:s(?:aison|eason)?|staffel|temporada) ?(\d{1,3}) ?(?:épisode|episode|ep|e) ?(\d+)|(?:^| )(\d{1,2})x(\d{1,3})\b|(?:^| )(?:épisode|episode|ep?) ?(\d+)\b/i
const audio=/^(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|aiff|wma|m4b)$/
const video=/^(?:mp4|m4v|mov|webm|mkv|ogv|avi|wmv|mpg|mpeg|m2ts|flv)$/
const aux=/^(?:srt|vtt|ass|ssa|sub|nfo|jpg|jpeg|png|webp|m3u8?|cue)$/
const technical=/(?<![\p{L}\p{N}])(?:4k|2160p|1080[pi]|720p|480p|\d{3,4}x\d{3,4}|WEB[- .]?DL|Blu[- ]?Ray|HEVC|[hx]26[45]|AV1|HDR10(?:\+(?!\w)|\b)|VOSTFR|MULTi|DTS|FLAC|\d{2,3}kbps)(?![\p{L}\p{N}])/giu

const dub=/(?<![\p{L}\p{N}])vf[fi]?(?![\p{L}\p{N}])/giu
const arcName=/^arc (.+)$/i
const datePattern=/(?:^| )((?:19|20)\d\d)[ -](\d\d)[ -](\d\d)(?= |$)/
const channel=/(?<=\b(?:DTS|AAC|AC3|DD)[ ._-])[257]\.1\b/gi
function labelFor(stem){
  return clean(stem.replace(channel,' ').replace(technical,' '))
    .replace(/\(\s*\)|\[\s*\]/g,'').trim()
    .replace(/^\[www [\w -]{1,60} (?:com|net|org)\] +/i,'')
    .replace(/ (?:\((?:copie|copy)(?: \d+)?\)|- (?:copie|copy))$/i,'').trim()
}

// One reversible mojibake variant for local search only. Never change identity.
function aliases(title){
  if(!/[ÃÂ]/.test(title)||/[^\x00-\xff]/.test(title)) return []
  try{
    const fixed=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(title,c=>c.charCodeAt(0)))
    if(!/[ÃÂ]/.test(fixed)) return [fixed]
  }catch{ /* Not a valid UTF-8 byte sequence. */ }
  return []
}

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
    const value=calendarDate(...date.slice(1))
    if(!value){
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

// Skip packaging folders only for video. Cache the nearest useful ancestor
// so a deep technical tree is traversed once, even across many batches.
function videoParents(index,id,cache){
  const result=[]
  while(id && result.length<4){
    const chain=[]
    while(id&&!cache.has(id)){
      const f=index.get(id)
      chain.push(id)
      if(!/^(?:qualité|sous[- ]titres(?: .*)?|vf|vostfr|multi|à trier|4k|hd|full hd|)$/i.test(labelFor(string(f.name,1024)))) break
      id=f.parent
    }
    const folder=cache.has(id)?cache.get(id):index.get(id)
    for(const k of chain) cache.set(k,folder)
    if(!folder) break
    result.push(folder)
    id=folder.parent
  }
  return result
}

// Normalize only complete numeric bracket pairs. Do not treat a codec,
// resolution or release label as an episode number.
const packLabel=name=>labelFor(name)
  .replace(/\[((?:19|20)\d{2}|\d{1,4} *[-–—] *\d{1,4})\]/g,'($1)')
  .replace(/^\[[^\]]{1,64}\] */,'').replace(/(?: +(?:vf|vff|vfi|vo))+$/i,'').trim()
const comparable=s=>key(s).replace(/×/g,'x')
const ordinal=/^(?:arc\s+)?(\d{1,3})\s*[-_–—]\s*(.+)$/iu
function absoluteLabel(stem,context){
  const name=stem.normalize('NFC').trim()
  for(const match of name.matchAll(/(?:^|\s+[-–—]\s+)(?:\[(\d{1,4})\]|(\d{1,4}))(?:v(\d{1,2}))?(?=\s+[-–—]\s+|$)/giu)){
    const position=Number(match[1]||match[2])
    if(!position||position>=1800&&position<=2099||[720,1080,2160,4320].includes(position)) continue
    const prefix=clean(name.slice(0,match.index))
    if(prefix&&context&&comparable(prefix)!==comparable(context)) continue
    const suffix=name.slice(match.index+match[0].length).replace(/^\s+[-–—]\s+/u,'').trim()
    if(suffix||prefix) return {prefix,position,suffix,revision:Number(match[3])}
  }
}

function absoluteSeries(row,stem,context,group,neighbours){
  const pack=/^(.+?) \(((?:19|20)\d\d)\) \((\d{1,4}) *[-–—] *(\d{1,4})\)$/.exec(packLabel(context))
  if(!pack||generic.test(pack[1])) return
  const match=/^(?:(.+?) (?:- )?)?(?:e|ep|épisode)? *(\d{1,4})(?:v(\d{1,2}))?$/i.exec(packLabel(stem))
  if(!match) return
  const [,title,year,start,end]=pack
  const prefix=match[1]||'', position=+match[2]
  if(prefix&&comparable(prefix)!==comparable(title)&&comparable(prefix)!==comparable(title+' ('+year+')')) return
  if(+start>+end||position<+start||position>+end||(!prefix&&neighbours)){
    row.reason='Position hors plage ou contexte concurrent'
    return row
  }
  row.year=+year
  row.absolute=position
  row.expectedRange=[+start,+end]
  if(match[3]) row.releaseRevision=+match[3]
  const release=/^\[([^\]]{1,64})\]/.exec(stem)
  if(release) row.releaseGroup=release[1]
  // The range alone is not evidence of animation. Require a release
  // group, dual French distribution and a long absolute run together.
  if(end-start>=20&&/^\[[^\]]{1,64}\]/.test(context)&&/\bvf[fi]?\b/i.test(context)&&/\bvostfr\b/i.test(context)){
    row.anime=true
    row.animeEvidence='release'
  }
  return group('series',title,row.year)
}

function illustrated(row,stem,folders,group){
  const manga=/\.cb[rz]$/i.test(row.name)
  const chapter=/(?:^|[ ._-])(?:chapitre|chapter|ch)\.? *(\d{1,5}(?:\.\d+)?)$/i.exec(stem)
  const base=chapter?stem.slice(0,chapter.index):stem
  const volume=/(?:^|[ ._-])(?:tome|vol(?:ume)?|t)\.? *(\d{1,4})$/i
  const own=volume.exec(base), folder=volume.exec(folders[0]?.name||'')
  const parent=folders[folder?1:0]
  const title=clean(own?base.slice(0,own.index):base)||clean(string(parent?.name))
  if(chapter) row.chapter=+chapter[1]
  if(own||folder) row.volume=Number((own||folder)[1])
  if(!title||generic.test(title)||own&&folder&&+own[1]!==+folder[1]) return row
  return group(manga?'manga':'book',title,parent?.id||row.id)
}

// One source may cover multiple ordered episodes. Do not retain a partial
// expansion when the rest is contradictory or exceeds the per-source budget.
function episodeNumbers(first,suffix){
  if(first>9999) return null
  const numbers=[first]
  const range=/^ *- *e?(\d+)/i.exec(suffix)
  if(range){
    const last=+range[1]
    if(last<=first||last>9999||last-first>=50) return null
    for(let n=first+1;n<=last;n++) numbers.push(n)
    suffix=suffix.slice(range[0].length)
  }else{
    while(/^e\d/i.test(suffix)){
      const next=/^e(\d+)/i.exec(suffix)
      if(numbers.length>=50||+next[1]>9999||+next[1]<=numbers.at(-1)) return null
      numbers.push(+next[1])
      suffix=suffix.slice(next[0].length)
    }
  }
  if(/^(?:[\p{L}\d]| *- *e?\d)/iu.test(suffix)||episodePattern.test(suffix.replaceAll('-', ' '))) return null
  return numbers
}

function calendarDate(year,month,day){
  const value=[year,month,day].join('-')
  const ms=Date.parse(value)
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?value:null
}

function classify(e,folders,stem,isAudio,neighbours){
  const row={...e,type:'unknown',title:clean(stem)||'Nom trop complexe',group:'source:'+e.id,review:true,reason:'Indices insuffisants'}
  const [parent='',above='',third='']=folders.map(f=>clean(string(f.name,1024)))
  if(!stem || e.size===0 || /\.(exe|bat|cmd|js|scr|zip|pdf)$/i.test(stem)){
    row.reason=!stem?'Nom trop complexe':e.size===0?'Fichier vide':'Double extension suspecte'
    return row
  }
  const indications=Array.from(stem.matchAll(technical),m=>({value:m[0],offset:m.index}))
  for(const m of stem.matchAll(channel)) indications.push({value:m[0],offset:m.index})
  const isVideo=/^video\//i.test(e.mime)||video.test(e.name.split('.').pop().toLowerCase())
  if(isVideo){
    for(const m of stem.matchAll(dub)){
      indications.push({value:m[0],offset:m.index})
      row.audioLanguageHint='Français'
    }
    if(indications.some(h=>/^vostfr$/i.test(h.value))) row.subtitleLanguageHint='Français'
  }
  if(indications.length) row.indications=indications.sort((a,b)=>a.offset-b.offset)
  const label=labelFor(isVideo?stem.replace(dub,' '):stem)
  if(/^(?:(?:img|vid|dsc|pxl|mov|mvimg|screenshot|capture d’écran) ?[- ]?\d+.*|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}(?: .*|$))$/i.test(label)){
    row.personal=true
    const capture=/\b((?:19|20)\d\d)[ -]?(\d\d)[ -]?(\d\d)\b/.exec(label)
    const day=capture&&calendarDate(...capture.slice(1))
    if(day) row.date=day
    // Event labels support local browsing but must never become work IDs.
    if(parent&&!generic.test(parent)) row.event=parent
    else if(day) row.event=day
    row.reason='Nom personnel ou opaque, classement local'
    return row
  }
  if(!(isAudio&&e.knownTags?.title)&&(!label||/^(?:download|track ?\d+|video|vidéo|[\da-f-]{24,})$/i.test(label))) return row
  function group(type,title,...parts){
    if(type==='series'&&parts[0]&&typeof parts[0]==='string') row.seriesRoot=parts[0]
    if(type==='series'&&folders.some(f=>/^anim[ée]s?$/i.test(clean(string(f.name,1024))))){
      row.anime=true
      row.animeEvidence='folder'
    }
    return Object.assign(row,{type,title,group:JSON.stringify([type,key(title),...parts]),review:false,reason:'Classement local probable'})
  }
  if(/\.(?:cbz|cbr|epub)$/i.test(e.name)) return illustrated(row,stem,folders,group)
  if(isAudio){
    const tags=e.knownTags||{}, disc=discName.exec(parent)
    for(const field of ['author','narrator','composer','artist']) if(tags[field]) row[field]=tags[field]
    const podcast=/^podcast ((?:19|20)\d\d) (\d\d) (\d\d)$/.exec(label.toLowerCase())
    if(podcast){
      const day=calendarDate(...podcast.slice(1))
      if(day){ row.type='podcast'; row.date=day; row.reason='Émission à confirmer' }
      else row.reason='Date incohérente'
      return row
    }
    if(spoken(row,folders,label,tags)) return row
    const folder=disc?above:parent, performer=disc?third:above
    const full=/^(.+?) - (.+?) - (\d{1,3}) - (.+)$/.exec(label)
    const number=/^(?:(?:(?:cd|disc|disque) ?)?(\d{1,2})[- ])?(\d{1,3})(?: sur \d+)?(?: (?:- )?(.+))?$/i.exec(label)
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
    const credits=artist.split(/ +(?:feat\.?|ft\.?|featuring) +/i).filter(Boolean)
    const guest=/[ (\[]+(?:feat\.?|ft\.?|featuring) +([^\])]+)[\])]?$/i.exec(title)
    if(guest) credits.push(guest[1].trim())
    if(credits.length) row.artists=[...new Set(credits)]
    if(/\bremix\b/i.test(title)) row.mix='remix'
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
  if(isVideo&&extraFolder.test(parent)&&folders[1]) row.seriesRoot=folders[1].id
  if(/\b(?:trailer|bonus|ova|oad|teaser|extrait|bande annonce)\b/i.test(label)) return group('bonus',label,e.id)
  if(isVideo&&extraFolder.test(parent)&&!/^(?:series|séries|shows|tv|anime)$/i.test(above)) return group('bonus',label,e.id)
  const branch=ordinal.exec(string(folders[0]?.name,1024).trim())
  const animation=folders.some(f=>/^anim[ée]s?$/i.test(clean(string(f.name,1024))))
  const arc=branch&&above&&!generic.test(above)&&
    (animation||absoluteLabel(stem,above)?.prefix||/^arc /i.test(parent))?[null,clean(branch[2])]:arcName.exec(parent)
  if(branch&&arc) row.arcIndex=+branch[1]
  if(arc) row.arc=arc[1]
  const season=seasonFolder(arc?above:parent,arc?third:above)
  const base=(arc?1:0)+(season?1:0)
  const contextTitle=[parent,above,third][base]
  if(!season&&contextTitle){
    const packed=absoluteSeries(row,stem,contextTitle,group,neighbours)
    if(packed) return packed
    const absolute=absoluteLabel(stem,contextTitle)
    if(absolute&&!generic.test(contextTitle)&&!episodePattern.test(label)&&
      (absolute.prefix||arc&&animation&&!neighbours)){
      row.absolute=absolute.position
      if(absolute.suffix) row.episodeTitle=absolute.suffix
      if(absolute.revision) row.releaseRevision=absolute.revision
      return group('series',contextTitle,folders[base].id)
    }
  }
  const localDate=/^(\d\d)[ -](\d\d)[ -]((?:19|20)\d\d)$/.exec(label)
  if(localDate){
    const [,a,b,y]=localDate
    const days=new Set([calendarDate(y,b,a),calendarDate(y,a,b)].filter(Boolean))
    if(days.size===1) row.date=[...days][0]
    row.reason=days.size===2?'Ordre jour et mois ambigu':days.size?'Émission à confirmer':'Date incohérente'
    return row
  }
  const lesson=/^(?:leçon|lesson) (\d{1,4})(?: |$)/i.exec(label)
  const module=/^module (\d{1,4})$/i.exec(parent)
  if(lesson&&module){
    row.module=+module[1]
    row.lesson=+lesson[1]
    row.reason='Leçon et module locaux'
    return row
  }
  const date=datePattern.exec(label)
  if(date){
    const value=calendarDate(...date.slice(1))
    if(!value){
      row.reason='Date incohérente'
      return row
    }
    row.date=value
  }
  const series=episodePattern.exec(label)
  const numeric=/^\d{1,3}$/.test(label)
  // The folder supplies the season, never a conflicting show identity.
  const ownTitle=contextTitle?.replace(/ \((?:19|20)\d\d\)$/,'')
  const matchesShow=value=>ownTitle&&!generic.test(ownTitle)&&comparable(value)===comparable(ownTitle)
  const named=!series&&season&&/^(.+?) +[-–—] +(\d{1,3})(?: +[-–—] +(.+))?$/.exec(label)
  const numbered=named&&matchesShow(named[1])?[null,named[2]]:season&&/^(\d{1,3}) +[-–—] +(?=\p{L})/u.exec(label)
  if(series||season&&numeric||numbered){
    const n=series?.[1]??series?.[3]
    const first=Number(series?.[2]??series?.[4]??series?.[5]??numbered?.[1]??label)
    const prefix=series?label.slice(0,series.index).trim().replace(/ +[-–—]$/,''):''
    const title=matchesShow(prefix)?contextTitle:prefix||contextTitle
    const suffix=series?label.slice(series.index+series[0].length):''
    const episodes=episodeNumbers(first,suffix)
    if(!episodes){ row.reason='Numérotation multiple incohérente'; return row }
    if(n!=null&&season&&+n!==+season[1]){ row.reason='Saisons contradictoires'; return row }
    if(named&&numbered&&named[3]) row.episodeTitle=named[3]
    row.episodes=episodes
    if(n!=null||season) row.season=Number(n??season[1])
    else { row.reason='Saison à confirmer'; return row }
    if(!title||!prefix&&generic.test(title)) return row
    const dated=/^(.+?) \(((?:19|20)\d\d)\)$/.exec(title)
    if(dated){
      row.year=+dated[2]
      return group('series',dated[1],row.year)
    }
    return group('series',title,folders[base]?.id||'')
  }
  if(date){
    const prefix=label.slice(0,date.index).trim().replace(/ -$/,'')
    row.title=prefix||contextTitle||label
    if(prefix&&contextTitle&&key(prefix)===key(contextTitle)&&!generic.test(prefix)){
      return group('series',prefix,folders[base]?.id||'')
    }
    row.reason='Date repérée, émission à confirmer'
    return row
  }
  if(numeric){
    row.absolute=Number(label)
    if(arc&&contextTitle&&!generic.test(contextTitle)&&!neighbours){
      return group('series',contextTitle,folders[base]?.id||'')
    }
    return row
  }
  const cut=/\b(?:director['’]?s cut|extended(?: cut)?|édition longue|remaster(?:ed)?|montage cinéma)\b/i.exec(label)
  if(cut) row.edition=cut[0]
  let film=cut?label.replace(cut[0],'').trim():label
  const part=/ (?:cd|disc|disque|part|partie) ?(\d{1,2}|[a-d])$/i.exec(film)
  if(part){
    row.part=part[1].toUpperCase()
    film=film.slice(0,part.index).trim()
  }
  const dated=/^(.+?) \(?((?:18|19|20)\d\d)\)?$/.exec(film)
  if(!dated){ row.title=film||label; row.reason='Vidéo sans identité confirmée'; return row }
  row.year=Number(dated[2])
  if(/\b(?:18|19|20)\d\d\b/.test(dated[1])&&!/^\d{4}(?: |$)/.test(dated[1])){
    row.reason='Plusieurs années possibles'
    return row
  }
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
  const stem=name.slice(0,dot)
  const absolute=absoluteLabel(stem)
  if(absolute?.prefix&&absolute.suffix){
    const parent=e.parent||''
    const title=comparable(absolute.prefix)
    const nuclei=context.absolute.get(parent)||new Set()
    nuclei.add(title)
    context.absolute.set(parent,nuclei)
  }
  const parsed=namedEpisodes(stem)
  if(!parsed) return
  const {title,season,numbers}=parsed, parent=e.parent||''
  const nuclei=context.series.get(parent)||new Map()
  const core=JSON.stringify([key(title),season])
  const bucket=nuclei.get(core)||{title,season,numbers:new Map()}
  if(title<bucket.title) bucket.title=title
  for(const number of numbers){
    const identity=JSON.stringify([parent,key(title),season,number])
    const count=context.positions.has(identity)?2:1
    context.positions.set(identity,count)
    bucket.numbers.set(number,count)
  }
  nuclei.set(core,bucket)
  context.series.set(parent,nuclei)
}

function namedEpisodes(stem){
  const match=/^(.+?) s(\d{1,3}) ?e(\d+)(.*)$/i.exec(clean(stem))
  if(!match) return null
  const numbers=episodeNumbers(+match[3],match[4])
  return numbers&&{title:match[1].replace(/ +[-–—]$/,''),season:+match[2],numbers}
}

function repeatedPosition(e,stem,context){
  const parsed=namedEpisodes(stem)
  return !!parsed&&parsed.numbers.some(number=>context.positions.get(
    JSON.stringify([e.parent||'',key(parsed.title),parsed.season,number]))===2)
}

function candidateOf(nuclei){
  if(!nuclei) return
  return nuclei.size===1?nuclei.values().next().value:{mixed:true}
}

function contextualize(row,stem,context){
  const candidate=candidateOf(context.series.get(row.parent))
  if(row.absolute!==undefined&&candidate&&row.review){
    if(candidate.mixed) row.reason='Plusieurs séries ou saisons voisines'
    else if(candidate.numbers.size>=3&&!candidate.numbers.has(row.absolute)&&!generic.test(candidate.title)){
      row.suggestion={title:candidate.title,season:candidate.season,episode:row.absolute}
      row.reason='Série suggérée par les épisodes voisins'
    }
  }else if(row.type==='series' && candidate && repeatedPosition(row,stem,context)){
    row.review=true
    row.reason='Plusieurs sources pour ce numéro'
  }
  if(context.sidecars.size){
    const ids=context.sidecars.get(JSON.stringify([row.parent,key(stem)]))
    if(ids?.length<=8) row.sidecarCandidates=ids.slice().sort()
    else if(ids) row.sidecarOverflow=true
  }
}

// Private comparison token, stored inside the encrypted record. It records
// only the dependencies used by classify/contextualize, never content equality.
export const grammarVersion=name=>audio.test((name||'').split('.').pop().toLowerCase())?9:11
function dependencies(e,folders,stem,context){
  const b=candidateOf(context.series.get(e.parent))
  let series=null
  if(b?.mixed) series=['mixed',repeatedPosition(e,stem,context)]
  else if(b){
    const label=labelFor(stem)
    const match=episodePattern.exec(label)
    const n=Number(match?.[2]??match?.[4]??match?.[5]??label)
    series=[b.title,b.season,b.numbers.size>=3,b.numbers.get(n),repeatedPosition(e,stem,context)]
  }
  const ids=context.sidecars.size?context.sidecars.get(JSON.stringify([e.parent,key(stem)])):null
  // The token is keyed by source id in the caller's map. No hash collisions,
  // no repeated field names or duplicated immediate parent id in every record.
  return JSON.stringify([grammarVersion(e.name),e.parent,e.name,e.size,e.mime,e.modified,e.revision,e.importedAt,e.media,
    e.knownTags,e.partial,...folders.map((f,i)=>i?[f.id,string(f.name,1024)]:string(f.name,1024)),
    series,...(context.absolute.has(e.parent)&&grammarVersion(e.name)!==9?[candidateOf(context.absolute.get(e.parent))]:[]),ids?.length<=8?ids.slice().sort():ids?'overflow':null])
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
  const ancestors=new Map()
  const context={absolute:new Map(),series:new Map(),positions:new Map(),sidecars:new Map()}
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
    const noExtension=!ext&&!!name
    const inferred=noExtension&&/^video\/(?:mp4|webm|x-matroska|x-msvideo|mpeg|quicktime)$/i.test(safe.mime)
    const diagnostic=noExtension&&!inferred&&!!absoluteLabel(name)?.prefix
    if(!diagnostic&&!inferred&&name&&!audio.test(ext)&&!video.test(ext)&&!/^(?:epub|cbz|cbr)$/.test(ext)){
      if(['tmp','part','crdownload'].includes(ext)) counts.ignored++
      else counts.unknown++
      continue
    }
    const folders=inferred||video.test(ext)?videoParents(index,e.parent,ancestors):[]
    if(!inferred&&!video.test(ext)) for(let f=index.get(e.parent);f&&folders.length<3;f=index.get(f.parent)) folders.push(f)
    const stem=noExtension?name:name.slice(0,-ext.length-1)
    const token=dependencies(safe,folders,stem,context)
    const previous=reuse?.get(e.id)?.signature
    const category=typeof previous==='string'?previous.split(':',1)[0]:''
    if(['unknown','review','classified'].includes(category)&&previous===category+':'+token){
      counts.reused++
      counts[category]++
      continue
    }
    const neighbour=candidateOf(context.absolute.get(safe.parent))
    const conflict=neighbour!==undefined&&(neighbour.mixed||!folders.slice(0,3).some(f=>comparable(clean(string(f.name,1024)))===neighbour))
    const row=diagnostic?{...safe,title:name,group:"source:"+safe.id,type:"unknown",review:true,reason:"Type vidéo à confirmer"}:classify(safe,folders,stem,audio.test(ext),conflict||context.series.has(safe.parent))
    contextualize(row,stem,context)
    const evidence=[]
    if(row.absolute!=null) evidence.push('numéro absolu')
    if(row.year) evidence.push('année')
    if(row.season!=null) evidence.push('saison')
    if(row.episodes?.length) evidence.push('épisode')
    if(row.arc) evidence.push('arc')
    if(row.date) evidence.push('date')
    if(row.part) evidence.push('partie')
    if(row.artist&&row.artist!==row.album) evidence.push('interprète')
    if(row.album) evidence.push('album ou collection')
    if(row.track!=null) evidence.push('numéro de piste')
    if(row.edition) evidence.push('édition')
    if(evidence.length) row.evidence=evidence
    row.score=evidence.length
    const variants=aliases(row.title)
    if(variants.length) row.aliases=variants
    const status=row.type==='unknown'?'unknown':row.review?'review':'classified'
    row.signature=status+':'+token
    counts[status]++
    rows.push(row)
  }
  yield page()
}

const natural=new Intl.Collator('fr',{numeric:true})
export function compareRows(a,b){
  return natural.compare(displayKey(a),displayKey(b))||(a.season??Infinity)-(b.season??Infinity)||
    (a.volume??Infinity)-(b.volume??Infinity)||(a.chapter??Infinity)-(b.chapter??Infinity)||
    (a.arcIndex??Infinity)-(b.arcIndex??Infinity)||natural.compare(a.arc||'',b.arc||'')||(a.absolute??Infinity)-(b.absolute??Infinity)||
    (a.releaseRevision??1)-(b.releaseRevision??1)||natural.compare(a.part||'',b.part||'')||
    (a.episodes?.[0]??Infinity)-(b.episodes?.[0]??Infinity)||natural.compare(a.date||'',b.date||'')||(a.disc??1)-(b.disc??1)||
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
