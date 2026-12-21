import {audio,video,describeFormat} from './catalog-format.js'
import {seriesContainer,animeDirectory,separators,comparable,datedTitle,genre,positionAfterTitle,resolution,atypical} from './catalog-grammar.js'
import {displayKey} from './catalog-relations.js'

// Pure data boundary. Only values known to the authorised index cross it.
const string=(s,n=512)=>typeof s==='string' && s.length<=n ? s : ''
const key=s=>s.normalize('NFC').toLowerCase()
const clean=s=>s.normalize('NFC').replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/[._\s]+/g,' ').trim()
const animeLibrary=/^(?:anim[ée]s?|animation japonaise)(?: (?:vf|vostfr|multi))*$/iu
const generic=/^(?:films?|videos?|vidéos?|downloads?|téléchargements?|series|séries|divers|archives|vrac|(?:anim[ée]s?|animation japonaise)(?: (?:vf|vostfr|multi))*|shows?|tv|music|musique|audio|backup|4k|à trier)$/i
const seasonName=/^(?:season|saison|staffel|temporada|s) ?(\d{1,3})(?: *[-–—:] *.+)?$/i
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
  const format=describeFormat(row.name?e:row)
  if(string(format.mime,128)) row.mime=format.mime
  if(e?.formatConflict||format.conflict) row.formatConflict=true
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
      if(!/^(?:lot [a-z0-9]{1,3}|disque ?[0-9]{1,3}|qualité|sous[- ]titres(?: .*)?|vf|vostfr|multi|à trier|[248]k|\d{3,4}p|hd|full hd|)$/i.test(labelFor(string(f.name,1024)))) break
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
const packLabel=name=>labelFor(separators(name).replace(dub,' '))
  .replace(/\[((?:19|20)\d{2}|\d{1,4} *[-–—] *\d{1,4})\]/g,'($1)')
  .replace(/^\[(?!\d{1,4}\])[^\]]{1,64}\] */,'').replace(/(?: +(?:vf|vff|vfi|vo))+$/i,'').trim()
const ordinal=/^(?:arc\s+)?(\d{1,3})\s*[-_–—:]\s*(.+)$/iu
const coreTitle=s=>comparable(packLabel(s).replace(/ \((?:19|20)\d\d\)(?: \(\d+ *- *\d+\))?$/,''))
function absoluteLabel(stem,context){
  const name=packLabel(stem)
  if(datePattern.test(name)||/^\d\d[ -]\d\d[ -](?:19|20)\d\d$/.test(name)||/(?:^| )(?:s\d+ ?e\d+|\d{1,2}x\d+)\b/i.test(name)) return
  // A numbered film followed by its release year is not a series vote.
  if(/\d +\((?:18|19|20)\d\d\)$/.test(name)) return
  if(context) return positionAfterTitle(name,packLabel(context))
  const prefix=/^(.+?)(?: *- *| +)(?:(?:e|ep|épisode|episode) *)?\[?\d{1,4}\]?(?:v\d{1,2})?(?: *- *| +|$)/iu.exec(name)?.[1]
  if(prefix) return positionAfterTitle(name,prefix)
}

function absoluteSeries(row,stem,context,group,neighbours,sequence){
  const pack=/^(.+?) \(((?:19|20)\d\d)\) \((\d{1,4}) *- *(\d{1,4})\)$/.exec(packLabel(context))
  if(!pack||generic.test(pack[1])) return
  const [,title,year,start,end]=pack
  const match=positionAfterTitle(packLabel(stem),title+' ('+year+')',true)
  if(!match) return
  const {prefix,position,suffix,revision}=match
  if(+start>+end||position<+start||position>+end||(!prefix&&neighbours)||resolution(position)&&!sequence){
    row.reason='Position hors plage ou contexte concurrent'
    return row
  }
  if(!prefix) row.folderOnly=true
  if(suffix) row.episodeTitle=suffix
  if(revision) row.releaseRevision=revision
  row.year=+year
  row.absolute=position
  row.expectedRange=[+start,+end]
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

// Strip a release suffix only if every token after the year is accounted
// for. Unknown text may be part of a title or a private description.
const filmVideo=/^(?:[1-9]\d{2,3}[x×][1-9]\d{2,3}|4k|8k|4320p|2160p|1080[pi]|720p|480p|bluray|web-?dl|webrip|bdrip|brrip|hdrip|hdtv|dvdrip|[hx]26[45])$/iu
const filmLanguage=/^(?:multi|vf[fiq2]?|voa?|vostfr|french|truefrench|eng|fre|fr|en)(?:-(?:vf[fiq2]?|voa?|eng|fre|fr|en))*$/iu
const filmExtra=/^(?:web|nf|amzn|dsnp|hdlight|xvid|divx|subfor?ces|hevc|hdr(?:10\+?)?|sdr|av[1c]|ddp?|e?ac3|aac|dts(?:-hd)?|ma|atmos|truehd|flac|uhd|remux|dolby|vision|dv|proper|repack|(?:8|10|12)bits?)$/iu
// Accept a leading year only with a real title and a verified release
// suffix or named collection. Never extract the year from the directory.
function leadingFilm(source,pack){
  const match=/^(?:(0\d\d|\d{1,2})[ .]+(?:-[ .]+)?)?\(?((?:18|19|20)\d\d)\)?[ .]+(?:-[ .]+)?(.+)$/u.exec(source.replace(trackerPrefix,''))
  if(!match||match[1]&&!pack) return
  const [,,year,rest]=match
  if(!/^[\p{L}\p{N}]/u.test(rest)) return
  // Probe at most one suffix. Unrecognised tokens must not enter the query.
  const technicalStart=/(?:[ .]+-)?[ .]+(?=[(\[]?(?:multi|french|vostfr|vff|truefrench|eng|bluray|blu-ray|web-?dl|webrip|dvdrip|bdrip|[1-9]\d{2,3}[x×][1-9]\d{2,3}|[48]k|(?:480|720|1080|2160|4320)[pi]|[hx]\.?26[45])\b)/iu.exec(rest)
  if(!technicalStart&&!pack) return
  if(technicalStart&&!filmSuffix(rest.slice(technicalStart.index).trim())) return
  const title=clean(technicalStart?rest.slice(0,technicalStart.index):rest)
    .replace(/\s+\(((?:18|19|20)\d\d)\)$/u,(suffix,date)=>date===year?'':suffix)
  // Movie can be part of the title. Keep generic and personal recordings out.
  if(/^(?:movie|my movie|home movies?)(?:[ -]*\d+)*$|\bhome movies?\b/iu.test(title)) return
  if(!/\p{L}/u.test(title)||/\b(?:18|19|20)\d\d\b|[\[\]@/\\]|\b(?:sample|trailer|bonus|ova|track|video|disc|s\d+e\d+|avi|mkv|aac|ac3|hevc|hdr)\b/iu.test(title)) return
  return title+' ('+year+')'
}
function filmLabel(stem,label,pack){
  const source=separators(stem).replace(/_/g,' ').replace(/\[((?:18|19|20)\d\d)\]/gu,'($1)')
  const leading=leadingFilm(source,pack)
  if(leading) return leading
  const match=/^(.+[ .]\(?(?:18|19|20)\d\d\)?)[ .]+(.+)$/u.exec(source)
  return match&&filmSuffix(match[2])?packLabel(match[1]):label
}
function filmSuffix(suffix){
  // A file identifier is only a suffix, never a trusted association.
  const tail=suffix.replace(/(?:\[(?:[a-f0-9]{8}|imdb-tt\d{6,10})\]|\{(?:imdb-tt\d{6,10}|tmdb-\d{1,10})\})$/iu,'').trim()
  if(!tail) return true
  const tokens=tail.replace(/-?\[[a-z0-9-]{2,24}\.[a-z]{2,8}\]$/iu,'')
    .replace(/\[[1257]\.[01]\]/gu,' ')
    .replace(/\[([^\[\]]{1,64})\]/gu,' $1 ')
    .replace(/^\(([^()]{1,140})\)$/u,'$1')
    .replace(/\b((?:8|10|12)bits?|aac[ .]?[257]\.1) +tigole$/iu,'$1')
    .replace(/\b([hx])\.(26[45])\b/giu,'$1$2')
    .replace(/\bblu[- .]ray\b/giu,'bluray')
    .replace(/\bweb[ .]dl\b/giu,'webdl')
    .replace(/\b(ddp?|e?ac3|aac|dts|truehd|ma)[ .-]?[1257]\.[01]\b/giu,'$1')
    .replace(/(?<=\b(?:[hx]26[45]|aac|e?ac3|dts|hevc|av1|proper|repack|ma|atmos|xvid|divx))-(?!private\b|prive\b|perso\b|vacances\b)[a-z0-9]{2,24}$/iu,'')
    .replace(/(?<=\b[hx]26[45])\.GHT$/iu,'')
    .replace(/(?<=\b1080p)[ .]SubZero$/iu,'')
    .replace(/(?<=\bac3)[ .]mHDgz$/iu,'')
    .replace(/(?<=\bdvdrip)(?:[ .]avi[ .]mpeg)?[ .]fr[ .]diablo$/iu,'')
    .split(/[ .]+/u).filter(t=>t&&t!=='-')
  return tokens.some(t=>filmVideo.test(t))&&tokens.every(t=>filmVideo.test(t)||filmLanguage.test(t)||filmExtra.test(t))
}

const unconfirmedVideo='Vidéo sans identité confirmée'
function classify(e,folders,stem,isAudio,neighbours,sequence){
  const row={...e,type:'unknown',title:clean(stem)||'Nom trop complexe',group:'source:'+e.id,review:true,reason:'Indices insuffisants'}
  const [parent='',above='',third='']=folders.map(f=>clean(string(f.name,1024)))
  if(!stem || e.size===0 || /\.(exe|bat|cmd|js|scr|zip|pdf)$/i.test(stem)){
    row.reason=!stem?'Nom trop complexe':e.size===0?'Fichier vide':'Double extension suspecte'
    return row
  }
  const indications=Array.from(stem.matchAll(technical),m=>({value:m[0],offset:m.index}))
  for(const m of stem.matchAll(channel)) indications.push({value:m[0],offset:m.index})
  const isVideo=describeFormat(e).family==='video'
  if(isVideo){
    for(const m of stem.matchAll(dub)){
      indications.push({value:m[0],offset:m.index})
      row.audioLanguageHint='Français'
    }
    if(indications.some(h=>/^vostfr$/i.test(h.value))) row.subtitleLanguageHint='Français'
  }
  if(indications.length) row.indications=indications.sort((a,b)=>a.offset-b.offset)
  const label=isVideo?packLabel(stem):labelFor(separators(stem))
  const release=isVideo&&/^\[([^\]]{1,64})\]/.exec(stem)
  if(release&&!/^\d+$/.test(release[1])) row.releaseGroup=release[1]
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
    if(type==='series'&&folders.some(f=>animeLibrary.test(clean(string(f.name,1024))))){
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
    const trackLabel=label.replace(/^(\d{1,3}) *- *(?=\p{L})/u,'$1 - ')
    const number=/^(?:(?:(?:cd|disc|disque) ?)?(\d{1,2})[- ])?(\d{1,3})(?: sur \d+)?(?: (?:- )?(.+))?$/i.exec(trackLabel)
    const parts=(number?.[3]||(!full&&!number&&label.includes(' - ')?label:'')).split(' - ').filter(Boolean)
    if(genre.test(folder)||genre.test(performer)) row.genre=genre.test(folder)?folder:performer
    const album=tags.album||full?.[2]||(!generic.test(folder)&&!genre.test(folder)?folder:'')
    const albumArtist=tags.albumArtist||full?.[1]||(!generic.test(performer)&&!genre.test(performer)?performer:'')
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
       (tags.track&&full&&+tags.track!==+full[3])||
       (tags.disc&&number?.[1]&&+tags.disc!==+number[1])||
       (tags.albumArtist&&full&&comparable(tags.albumArtist)!==comparable(full[1]))||
       (tags.disc&&disc&&+tags.disc!==+disc[1])||
       (disc&&number?.[1]&&+disc[1]!==+number[1])||
       (tags.album&&full&&key(tags.album)!==key(full[2]))){
      row.reason='Indications musicales contradictoires'
      return row
    }
    if(!album&&artist&&title&&(credit||tags.title)) return group('music',title,e.id)
    if(!album||!albumArtist&&!parts.length) return row
    group('music',title)
    row.group=JSON.stringify(['album',folders[disc?1:0]?.id??(full||tags.albumArtist?'':e.id),key(album),key(albumArtist),row.year??null,key(edition||'')])
    return row
  }
  if(isVideo&&extraFolder.test(parent)&&folders[1]) row.seriesRoot=folders[1].id
  if(/\b(?:trailer|bonus|ova|oad|teaser|extrait|bande annonce)\b/i.test(label)) return group('bonus',label,e.id)
  if(isVideo&&extraFolder.test(parent)&&!/^(?:series|séries|shows|tv|anime)$/i.test(above)) return group('bonus',label,e.id)
  // One Pace identifies a local edit. The bracketed chapters order the
  // arcs, but never attest a TV broadcast position or a season.
  const pace=isVideo&&/^\[One[ ._]Pace\]\s*\[(\d{1,4})(?:\s*-\s*(\d{1,4}))?\]\s*([\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’!-]{0,90}?)\s+(\d{1,3})(?:v\d{1,2})?\s*(?:\[(?:\d{3,4}p|[a-f0-9]{8})\]\s*)*$/iu.exec(separators(stem))
  if(pace){
    const root=folders.find(f=>/^one (?:piece(?: kai)?|pace)$/iu.test(clean(string(f.name,1024))))
    const first=Number(pace[1]),last=Number(pace[2]||pace[1])
    if(!root||!first||last<first||!Number(pace[4])) return row
    row.anime=true
    row.folderOnly=true
    row.arc=clean(pace[3])
    row.absolute=Number(pace[4])
    row.sourceChapters=[first,last]
    row.episodeTitle=row.arc+' '+pace[4]
    return group('series',clean(root.name),root.id,'one-pace')
  }
  const branch=ordinal.exec(separators(string(folders[0]?.name,1024)).trim())
  const animation=folders.some(f=>animeLibrary.test(clean(string(f.name,1024))))
  const arc=branch&&above&&!generic.test(above)&&
    (animation||absoluteLabel(stem,above)?.prefix||/^arc /i.test(parent))?[null,clean(branch[2])]:arcName.exec(parent)
  if(branch&&arc) row.arcIndex=+branch[1]
  if(arc) row.arc=arc[1]
  const season=seasonFolder(arc?above:parent,arc?third:above)
  const base=(arc?1:0)+(season?1:0)
  const rawTitle=[parent,above,third][base]
  const library=folders[base+1]
  const mixed=animation&&rawTitle&&(/ trickplay$/iu.test(rawTitle)||/\b(?:movies|films|series|séries|ovas)\b.*\b(?:movies|films|series|séries|ovas)\b/iu.test(rawTitle))
  const show=!mixed&&animation&&rawTitle&&!generic.test(rawTitle)&&animeLibrary.test(clean(string(library?.name,1024)))&&animeDirectory(rawTitle)
  const contextTitle=mixed?'':show?show.title+(show.year?' ('+show.year+')':''):rawTitle
  function localSeries(){
    const result=group('series',show.title,folders[base].id)
    // Keep the physical root for related sources, share the library key
    // only when the file agrees with the folder or supplies no title.
    result.group=JSON.stringify(['series',key(show.title),library.id,show.year??null])
    if(show.year) result.year=show.year
    return result
  }
  if(show&&season&&show.season!=null&&+season[1]!==show.season){
    row.reason='Saisons contradictoires'
    return row
  }
  if(show){
    // Compare the full raw directory before stripping season and release
    // suffixes. A number in the release name is not the episode.
    const raw=separators(clean(stem))
    const directory=separators(rawTitle)
    const repeated=key(raw.slice(0,directory.length))===key(directory)&&
      /^ *- *(\d{1,4})(?:v(\d{1,2}))?(?: +- +(.+))?$/u.exec(raw.slice(directory.length))
    const bare=!neighbours&&/^(?:(?:e|ep|épisode|episode) *)?(\d{1,4})(?:v\d{1,2})?$/iu.exec(label)
    const position=Number(repeated?.[1]||bare?.[1])
    if(position&&!resolution(position)&&!(position>=1800&&position<=2099)){
      if(!repeated) row.folderOnly=true
      if(repeated?.[2]) row.releaseRevision=+repeated[2]
      if(repeated?.[3]) row.episodeTitle=packLabel(repeated[3])
      if(sequence) row.sequence=true
      const result=localSeries()
      if(season||show.season!=null){
        row.episodes=[position]
        row.season=season?+season[1]:show.season
      }else row.absolute=position
      if(!repeated&&!sequence&&!season&&!arc&&show.season==null){
        result.review=true
        result.reason='Série proposée par le dossier, position à confirmer'
      }
      return result
    }
  }
  if(!season&&contextTitle){
    const packed=absoluteSeries(row,stem,contextTitle,group,neighbours,sequence)
    if(packed) return packed
    const absolute=absoluteLabel(stem,contextTitle)
    if(absolute&&!generic.test(contextTitle)&&
      (absolute.prefix||!neighbours&&(arc&&animation||sequence&&animation||show&&absolute.suffix))){
      if(!absolute.prefix) row.folderOnly=true
      if(!absolute.prefix&&sequence) row.sequence=true
      row.absolute=absolute.position
      if(absolute.suffix) row.episodeTitle=absolute.suffix
      if(absolute.revision) row.releaseRevision=absolute.revision
      if(show){
        if(show.season!=null){
          row.episodes=[row.absolute]
          row.season=show.season
          delete row.absolute
        }
        const result=localSeries()
        if(!absolute.prefix&&!sequence&&!arc&&show.season==null){
          result.review=true
          result.reason='Série proposée par le dossier, position à confirmer'
        }
        return result
      }
      const dated=datedTitle.exec(contextTitle)
      if(dated){
        row.year=+dated[2]
        return group('series',dated[1],row.year)
      }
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
  // Convert compact repeated positions to the existing bounded E-list grammar.
  const episodeLabel=label.replace(/(?:^| )\d{1,2}(?:[x×]\d{1,3})+\b/giu,
    value=>value.replace(/^( ?)(\d{1,2})/u,'$1S$2').replace(/[x×]/giu,'E'))
  const revision=/(?:^| )s\d{1,3}e\d{1,4}v([1-9]\d?)$/iu.exec(episodeLabel)
  if(revision) row.releaseRevision=Number(revision[1])
  const positionLabel=revision?episodeLabel.slice(0,-revision[1].length-1):episodeLabel
  const series=episodePattern.exec(positionLabel)
  const numeric=/^\d{1,3}$/.test(label)
  // The folder supplies the season, never a conflicting show identity.
  const ownTitle=contextTitle?.replace(/ \((?:19|20)\d\d\)$/,'')
  const matchesShow=value=>ownTitle&&!generic.test(ownTitle)&&comparable(value)===comparable(ownTitle)
  const named=!series&&season&&/^(.+?) +[-–—] +(\d{1,3})(?: +[-–—] +(.+))?$/.exec(label)
  const numbered=named&&matchesShow(named[1])?[null,named[2]]:season&&/^(\d{1,3}) +[-–—] +(?=\p{L})/u.exec(label)
  if(series||season&&numeric&&!resolution(Number(label))||numbered){
    const n=series?.[1]??series?.[3]
    const first=Number(series?.[2]??series?.[4]??series?.[5]??numbered?.[1]??label)
    const prefix=series?positionLabel.slice(0,series.index).trim().replace(/ +[-–—]$/,''):''
    const title=matchesShow(prefix)?contextTitle:prefix||contextTitle
    const suffix=series?positionLabel.slice(series.index+series[0].length):''
    const episodes=episodeNumbers(first,suffix)
    if(!episodes){ row.reason='Numérotation multiple incohérente'; return row }
    if(n!=null&&season&&+n!==+season[1]){ row.reason='Saisons contradictoires'; return row }
    if(named&&numbered&&named[3]) row.episodeTitle=named[3]
    row.episodes=episodes
    if(n!=null||season||show?.season!=null) row.season=Number(n??season?.[1]??show.season)
    else { row.reason='Saison à confirmer'; return row }
    if(!title||!prefix&&generic.test(title)) return row
    if(!prefix&&!(named&&matchesShow(named[1]))) row.folderOnly=true
    if(show&&(title===contextTitle||matchesShow(title))){
      if(show.season!=null&&row.season!==show.season){row.reason='Saisons contradictoires';return row}
      return localSeries()
    }
    const dated=datedTitle.exec(title)
    if(dated){
      row.year=+dated[2]
      return group('series',dated[1],row.year)
    }
    let root=base
    if(prefix&&n!=null){
      while(root<folders.length&&seriesContainer(folders[root].name,title,row.season,first)) root++
      const ancestor=datedTitle.exec(clean(string(folders[root]?.name,1024)))
      if(ancestor&&comparable(ancestor[1])===comparable(title)){
        row.year=+ancestor[2]
        return group('series',ancestor[1],row.year)
      }
    }
    return group('series',title,folders[root]?.id||'')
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
    if(resolution(Number(label))) return row
    row.absolute=Number(label)
    if(arc&&contextTitle&&!generic.test(contextTitle)&&!neighbours&&row.absolute&&!resolution(row.absolute)){
      row.folderOnly=true
      return group('series',contextTitle,folders[base]?.id||'')
    }
    return row
  }
  const cut=/\b(?:director['’]?s cut|extended(?: cut)?|édition longue|remaster(?:ed)?|montage cinéma)\b/i.exec(label)
  if(cut) row.edition=cut[0]
  const movie=filmLabel(stem,label,collection(parent))
  let film=cut?movie.replace(cut[0],'').trim().replace(/ -$/,''):movie
  const part=/ (?:cd|disc|disque|part|partie) ?(\d{1,2}|[a-d])$/i.exec(film)
  if(part){
    row.part=part[1].toUpperCase()
    film=film.slice(0,part.index).trim()
  }
  const parentYear=datedTitle.exec(parent)
  if(parentYear&&comparable(parentYear[1])===comparable(film)) film=parent
  const dated=/^(.+?)(?: [-–—])? \(?((?:18|19|20)\d\d)\)?$/.exec(film)
  if(!dated){ row.title=film||label; row.reason=unconfirmedVideo; return row }
  row.year=Number(dated[2])
  const numberedTitle=/\(\d{4}\)$/u.test(film)&&/\p{L}.* \d{4}$/u.test(dated[1])&&!/[-–—] \d{4}$/u.test(dated[1])
  // Distinguish a conflicting collection prefix from a numeric film title.
  if(/^(?:18|19|20)\d\d [-–—] /u.test(dated[1])&&collection(parent)){
    row.reason='Plusieurs années possibles'
    delete row.year
    return row
  }
  if(!numberedTitle&&/\b(?:18|19|20)\d\d\b/.test(dated[1])&&!/^\d{4}(?: |$)/.test(dated[1])){
    row.reason='Plusieurs années possibles'
    return row
  }
  return group('film',dated[1],e.parent,row.year,key(row.edition||''))
}

// Only explicit names vote. Keep one candidate per folder and abstain on
// disagreement. Never derive new evidence from a suggested association.
function mediaStem(name,ext){
  return audio.test(ext)||video.test(ext)||/^(?:epub|cbz|cbr)$/.test(ext)?name.slice(0,-ext.length-1):name
}
function observe(context,e,selected){
  const name=string(e.name,1024).trimEnd()
  const dot=name.lastIndexOf('.')
  if(e.size===0) return
  const ext=name.slice(dot+1).toLowerCase(), base=key(name.slice(0,dot))
  if(dot>0&&aux.test(ext)){
    const stripped=base.replace(/(?:[. _-](?:fr|fra|fre|en|eng|de|es|it|forced|sdh|commentary))+$/i,'')
    for(const stem of new Set([base,stripped])){
      const k=JSON.stringify([e.parent||'',stem])
      const ids=context.sidecars.get(k)||[]
      if(ids.length<9) ids.push(e.id)
      context.sidecars.set(k,ids)
    }
    return
  }
  const format=describeFormat(e)
  if(format.family!=='video'||!format.classifiable||e.formatConflict) return
  const stem=mediaStem(name,format.extension)
  const absolute=absoluteLabel(stem)
  const folder=e.parent||''
  const pos=absolute?.position||Number(/^(\d{1,4})(?:v\d+)?$/i.exec(packLabel(stem))?.[1])
  if(selected&&pos){
    const nums=context.numeric.get(folder)||new Set()
    nums.add(pos)
    context.numeric.set(folder,nums)
  }
  if(selected&&absolute?.prefix){
    const title=coreTitle(absolute.prefix)
    const nuclei=context.absolute.get(folder)||new Set()
    nuclei.add(title)
    context.absolute.set(folder,nuclei)
  }
  const parsed=namedEpisodes(stem)
  if(selected&&e.media){
    const bucketKey=editionKey(e,parsed,absolute)
    if(bucketKey){
      if(e.media.duration>0&&Number.isFinite(e.media.duration)) sample(context.durations,bucketKey,e.media.duration)
      if(e.media.width>0&&e.media.height>0&&Number.isSafeInteger(e.size)&&e.size>0) sample(context.sizes,bucketKey,e.size)
    }
  }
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

function sample(index,key,value){
  const cohort=index.get(key)||{values:[]}
  cohort.values.push(value)
  index.set(key,cohort)
}
function editionKey(e,parsed,abs){
  const title=parsed?.title||abs?.prefix
  if(title&&(!parsed||parsed.numbers.length===1)) return JSON.stringify([e.parent||'',comparable(title),parsed?.season,e.media?.width,e.media?.height])
}
function diagnostics(context,e,stem){
  const nums=context.numeric.get(e.parent)
  const n=Number(/^(\d{1,4})(?:v\d+)?$/i.exec(packLabel(stem))?.[1])
  const sequence=!!(n&&nums&&nums.has(n)&&(nums.has(n-1)&&nums.has(n+1)||!resolution(n)&&
    (nums.has(n-1)&&nums.has(n-2)||nums.has(n+1)&&nums.has(n+2))))
  const duration=e.media?.duration
  const bucket=e.media&&editionKey(e,namedEpisodes(stem),absoluteLabel(stem))
  const trend=duration&&atypical(context.durations.get(bucket),duration,true)
  const size=e.media?.width&&e.media.height&&atypical(context.sizes.get(bucket),e.size,true)
  const warning=duration>0&&duration<60||trend==='short'?'Extrait possible':trend==='double'?'Épisode double possible':trend?'Durée atypique':size?'Taille atypique à définition égale':''
  return {sequence,warning}
}
function namedEpisodes(stem){
  const match=/^(.+?) s(\d{1,3}) ?e(\d+)(.*)$/i.exec(packLabel(stem))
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
export const grammarVersion=name=>audio.test((name||'').trimEnd().split('.').pop().toLowerCase())?13:21
export const groupingVersion=1
export const sagaVersion=2
const sagaContainer=/^(?:sagas?|franchises?|collections?|cycles?)$/iu
const genericBranch=/^(?:films?|movies?|cinéma|vidéos?|downloads?|téléchargements?|séries?|animés?|saison.*|season.*|s\d+|action|drame|comédie|aventure|thriller|horreur|science.fiction|fantastique|animation|\d{4}|\d+p|[248]k|vf|vostfr)$/iu
function rankOf(value){
  if(/^\d{1,3}$/.test(value)) return Number(value)||undefined
  if(!/^(?=.)X{0,3}(?:IX|IV|V?I{0,3})$/i.test(value)) return
  const digits={X:10,V:5,I:1},roman=value.toUpperCase()
  return [...roman].reduce((n,c,i)=>n+(digits[c]<digits[roman[i+1]]?-1:1)*digits[c],0)
}
const trackerPrefix=/^\[\s*(?:www\.)?[\w.-]+\.[a-z]{2,12}\s*\]\s*/iu
const numberedFilm=/^(0\d|(?:0\d\d|[1-9]\d?)(?=\s*[-–—.:]))\s*(?:[-–—.:]\s*|\s+)(\p{L}.*)$/u
function collection(name){
  const title=clean(string(name,1024).replace(trackerPrefix,''))
  const marker=/\s+(?:[-–—]\s*)?(?:int[ée]grale?|collection|hexalogie|trilogie|quadrilogie|pentalogie|(?:la )?saga|franchise)(?:$|\s|[-–—])/iu.exec(title)
  if(marker) return title.slice(0,marker.index).trim()
  const prefix=/^(?:int[ée]grale?|pentalogie|trilogie|quadrilogie|hexalogie)\s+(.+)$/iu.exec(title)
  if(prefix) return prefix[1].split(/\s+(?:\d{3,4}[pi]|blu[- ]?ray|x26[45]|multi|dvdrip)\b/iu,1)[0].trim()
}
// Only a collection marker supplies context. A directory's years and
// advertised number of films never identify a particular file.
function collectionMember(stem){
  const raw=stem.replace(trackerPrefix,'').trim()
  const ordinal=/^(?:\[(\d{1,3})\]|(\d{1,3})\.(?=\s))\s*(?:[-–—]\s*)?(.+)$/u.exec(raw)
  const title=packLabel(ordinal?.[3]||raw)
  const numbered=numberedFilm.exec(title)||/^(\d{1,3})\s+[-–—]\s+((?:18|19|20)\d\d\s+[-–—]\s+.+)$/u.exec(title)
  const rank=rankOf(ordinal?.[1]||ordinal?.[2]||numbered?.[1]||'')
  const value=numbered?.[2]||title
  const prefix=/^(?:\(((?:18|19|20)\d\d)\)\s+(?:[-–—]\s*)?|((?:18|19|20)\d\d)\s+[-–—]\s+)(\p{L}.*)$/u.exec(value)
  const name=prefix?.[3]||value
  if(prefix&&/\b(?:ac3|aac|hevc|hdr|multi|bluray|[hx]26[45]|\d{3,4}[pi])\b/iu.test(name)) return
  if(!/\p{L}{2}/u.test(name)||name.length>120||/[\[\]@/\\]|\b(?:18|19|20)\d\d\b/iu.test(name)||
    /^(?:file|fichier|track|movie|main|film|sample|disc|cd|vidéo|video|bonus|trailer|part|partie|download|untitled|inconnu)(?:\s*\d*)$/iu.test(name)||
    /^(?:[a-f0-9-]{16,}|(?:img|vid|dsc|mov|pxl|mvimg)\s*\d.*)$/iu.test(name)||
    /\b(?:privé|private|vacances|anniversaire|mariage|famille|confidentiel|réunion|personnel|capture|screenshot|épisode|episode|s\d+e\d+)\b/iu.test(name)) return
  return {name,rank,year:prefix?Number(prefix[1]||prefix[2]):undefined}
}
// Mixed box sets describe membership, never a shared series identity.
// Propagate only this small anchor through the authorized ancestor walk.
function mixedCollection(folder){
  const name=clean(string(folder.name,1024).replace(trackerPrefix,''))
  const match=/^(.{2,120}?) (?:\((?:19|20)\d\d *[-–—] *(?:19|20)?\d\d\) *)?[-–—] (\d{1,3} .+)$/iu.exec(name)
  if(!match||generic.test(match[1])||genericBranch.test(match[1])||sagaContainer.test(match[1])) return
  const kinds=new Set()
  for(const [,kind] of match[2].matchAll(/\b[1-9]\d{0,2} (?:complete |complètes? )?(movies?|films?|s[ée]ries?|ovas?|oads?)\b/giu))
    kinds.add(/^s/i.test(kind)?'series':/^o/i.test(kind)?'ova':'film')
  if(kinds.size<2) return
  return {anchor:folder.id,label:match[1],mixed:true,explicit:true,reason:match[1]+' · coffret mixte'}
}
function attachMixed(row,hint,stem,folders){
  if(row.personal||row.partial||row.formatConflict||folders.some(f=>extraFolder.test(clean(string(f.name,1024))))) return
  const prefix=comparable(hint.label)
  if(row.type==='unknown'&&row.reason===unconfirmedVideo&&row.parent!==hint.anchor){
    const episode=/^(.{2,120}?) [-–—] (\d{2,3}) [-–—] (.{1,120})$/u.exec(packLabel(stem))
    if(episode&&Number(episode[2])&&!resolution(+episode[2])&&comparable(episode[1]).startsWith(prefix+' ')){
      row.title=episode[1]
      row.absolute=Number(episode[2])
      row.episodeTitle=episode[3]
      row.seriesRoot=row.parent
      row.type='series'
      row.reason='Épisode numéroté dans un coffret mixte'
      row.review=false
      row.group=JSON.stringify(['series',key(row.title),row.parent])
    }
  }
  // Some releases put the date and encoding together in one pair of
  // parentheses. Accept a technical suffix, never a second date or a range.
  if((row.type==='bonus'||row.type==='unknown'&&row.reason===unconfirmedVideo)&&
    !/\b(?:trailer|bonus|teaser|extrait|bande[ ._-]annonce|sample|extras?|[ée]pisode|s\d+e\d+)\b/i.test(stem)){
    const dated=/^(.{2,150}?)\s*\(((?:19|20)\d\d)(?:\s*[-–—]\s*((?:480|576|720|1080|1440|2160)[pi](?:[ ._-]+(?:dual|audio|multi|vostfr|vf|eng|jpn|[hx]26[45]|hevc|aac|bluray))*))?\)$/iu.exec(stem.trim())
    if(dated){
      const special=/\s+(?:ova|oad)$/iu.test(dated[1])
      const title=dated[1].replace(/\s+(?:ova|oad)$/iu,'').trim()
      const name=comparable(title)
      if((special||row.type==='unknown'&&dated[3])&&(name.startsWith(prefix+' ')||!special&&name===prefix)&&
        !/ [-–—] \d{2,3}(?: [-–—]|$)/u.test(title)){
        row.title=title
        row.year=Number(dated[2])
        row.type='film'
        row.review=false
        row.reason=special?'OVA datée dans un coffret mixte':'Film daté dans un coffret mixte'
        row.group=JSON.stringify(['film',key(row.title),row.parent,row.year,key(row.edition||'')])
      }
    }
  }
  if(['film','series'].includes(row.type)) row.sagaHint=hint
}
function sagaEvidence(folders,stem,multiple){
  if(!folders.length) return
  const parent=string(folders[0].name,1024).trim()
  const prefix=/^(?:(?:volet|chapitre)\s+)?(\d{1,3}|[ivx]+)\s*[-–—.:]\s*(.+)$/iu.exec(parent)
  const numbered=numberedFilm.exec(parent)
  const folderTitle=prefix?.[2]||numbered?.[2]||parent
  const dated=datedTitle.exec(folderTitle)||(folders[1]&&collection(folders[1].name)&&
    datedTitle.exec(filmLabel(folderTitle,folderTitle,true)))
  const offset=!collection(parent)&&(prefix||dated||numbered)?1:0, anchor=folders[offset]
  if(!anchor) return
  const pack=collection(anchor.name)
  const label=pack||string(anchor.name,1024).replace(trackerPrefix,'').trim()
  if(!label||sagaContainer.test(label)||genericBranch.test(label)) return
  const explicit=!!pack||sagaContainer.test(folders[offset+1]?.name?.trim())
  const genericName=/^(?:vidéo|video|movie|main|\d{1,3})$/iu.test(labelFor(stem))
  const direct=!offset&&numberedFilm.exec(packLabel(stem.replace(trackerPrefix,'')))
  const member=pack&&!offset&&!genericName?collectionMember(stem):undefined
  const position=offset?numbered:direct
  const localTitle=position&&rankOf(position[1])&&(!offset||genericName)&&!dated?position[2]:undefined
  const beforeYear=pack&&!offset&&/^(0\d\d|\d{1,2})[ ._]+(?:-[ ._]+)?\(?(?:18|19|20)\d\d\)?[ ._]/u.exec(stem)
  let rank=member?.rank||rankOf(prefix?.[1]||position?.[1]||beforeYear?.[1]||'')
  if(!offset){
    const named=/^(.+?)\s+(?:(?:volet|chapitre)\s+)?(\d{1,3}|[ivx]+)(?:\s|$)/iu.exec(labelFor(stem))
    if(named&&comparable(named[1])===comparable(label)) rank=rankOf(named[2])
    if(explicit&&genericName) rank=rankOf(labelFor(stem))
  }
  if(!explicit&&!rank) return
  return {anchor:anchor.id,label,rank,explicit,member,localTitle,direct:!!direct,dated:dated&&[dated[1],Number(dated[2])],genericName,multiple,
    branch:folders[0].id,reason:label+(rank?' · volet '+rank:'')+' · d’après vos dossiers'}
}
function attachSaga(row,proof){
  if(!proof||row.personal||row.partial) return
  // A dated sequel under its matching franchise can look like an absolute episode.
  if(row.type==='series'&&proof.explicit&&proof.rank&&row.absolute===proof.rank&&
    !row.episodes&&!row.anime&&/^(?:19|20)\d{2}$/.test(row.episodeTitle)){
    row.year=Number(row.episodeTitle)
    row.title+=' '+row.absolute
    delete row.absolute
    delete row.episodeTitle
    delete row.seriesRoot
    row.type='film'
    row.group=JSON.stringify(['film',key(row.title),proof.branch,row.year,key(row.edition||'')])
  }
  if(!['unknown','film'].includes(row.type)) return
  const {dated,genericName,multiple,branch,member,localTitle,direct,...hint}=proof
  if(localTitle&&/^(?:img|vid|dsc|pxl|mov|mvimg|screenshot|capture d’écran) ?[- ]?\d/iu.test(localTitle)){
    row.personal=true
    row.type='unknown'
    row.group='source:'+row.id
    row.review=true
    row.reason='Nom personnel ou opaque, classement local'
    return
  }
  // The ordinal is part of the local ordering. Strip it only when the
  // collection name agrees with the prefix and a subtitle follows.
  if(row.type==='film'&&hint.explicit&&hint.rank){
    const numbered=/^(.+?) (\d{1,3}) ((?:et|à|a|and) .+)$/iu.exec(row.title)
    if(numbered&&Number(numbered[2])===hint.rank&&comparable(numbered[1])===comparable(hint.label)){
      row.title=numbered[1]+' '+numbered[3]
      row.group=JSON.stringify(['film',key(row.title),branch,row.year,key(row.edition||'')])
    }
  }
  if(row.type==='film'&&hint.explicit){
    const cleaned=row.title.replace(/^\[\d{1,3}\]\s*(?:[-–—]\s*)?(?=\p{L})/u,'')
    if(cleaned!==row.title){
      row.title=cleaned
      row.group=JSON.stringify(['film',key(row.title),branch,row.year,key(row.edition||'')])
    }
  }
  if(row.type==='film'&&direct){
    const cleaned=numberedFilm.exec(row.title.replace(trackerPrefix,''))?.[2]
    if(cleaned){
      row.title=cleaned
      row.group=JSON.stringify(['film',key(row.title),branch,row.year,key(row.edition||'')])
    }
  }
  if(row.type==='unknown'){
    if(member&&row.reason===unconfirmedVideo&&!row.warnings?.length){
      row.title=member.name
      if(member.year) row.year=member.year
      row.review=false
      row.reason=member.year?'Film daté dans une collection':'Titre local dans une collection · année à confirmer'
    }else if(localTitle&&(!genericName||!multiple)&&!row.warnings?.length&&!/\b(?:S\d+E\d+|episode|épisode|bonus|trailer)\b/iu.test(localTitle)){
      row.title=localTitle
      row.review=false
      row.reason='Titre numéroté local · fiche publique à confirmer'
    }else if(!genericName||multiple&&dated) return
    else if(dated){
      row.title=dated[0]
      row.year=dated[1]
      row.review=false
      row.reason='Film identifié localement · fiche publique à confirmer'
    }else if(hint.explicit&&hint.rank){
      row.title='Volet '+hint.rank
      row.reason='Position provisoire · titre à confirmer'
    }else return
    delete row.absolute
    row.type='film'
    if(!member?.year) row.folderOnly=true
    row.group=JSON.stringify(['film',key(row.title),branch,row.year,key(row.edition||'')])
  }
  if(dated&&(row.year!==dated[1]||comparable(row.title)!==comparable(dated[0]))){
    row.warnings=[...(row.warnings||[]),'Titre ou année incompatible avec le dossier']
    return
  }
  if(dated) row.group=JSON.stringify(['film',key(row.title),branch,row.year,key(row.edition||'')])
  row.sagaHint=hint
}
function dependencies(e,folders,stem,context,proof,conflict){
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
  return JSON.stringify([grammarVersion(e.name),groupingVersion,e.parent,e.name,e.size,e.mime,e.modified,e.revision,e.importedAt,e.media,
    e.knownTags,e.partial,e.formatConflict,proof.sequence,proof.warning,...folders.map((f,i)=>i?[f.id,string(f.name,1024)]:string(f.name,1024)),
    series,conflict,ids?.length<=8?ids.slice().sort():ids?'overflow':null])
}

export function* analyzeSteps(entries,roots=null,batch=100,reuse=null){
  const index=new Map(), state=new Map(), selected=roots==null?null:new Set(roots)
  const counts={examined:0,reused:0,classified:0,review:0,unknown:0,ignored:0,auxiliary:0,errors:0}
  let rows=[],partial=false,i=0
  batch=Number.isSafeInteger(batch)&&batch>0?batch:100
  let skipped=[]
  function page(){
    const result={rows,partial,counts:{...counts}}
    if(skipped.length){result.skipped=skipped;skipped=[]}
    return result
  }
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
  const ancestors=new Map(), mixedFolders=new Map(), videoCounts=new Map()
  const context={numeric:new Map(),sizes:new Map(),durations:new Map(),absolute:new Map(),series:new Map(),positions:new Map(),sidecars:new Map()}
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
      if(scope===2&&f.folder&&!f.partial){
        const hint=mixedCollection(f)||mixedFolders.get(f.parent)
        if(hint) mixedFolders.set(f.id,hint)
      }
      state.set(f.id,scope)
    }
    if(scope&&!e.folder){
      observe(context,e,scope===2)
      if(e.parent&&describeFormat(e).family==='video') videoCounts.set(e.parent,(videoCounts.get(e.parent)||0)+1)
    }
  }
  for(const e of index.values()){
    if(++i%batch===0){ yield page(); rows=[] }
    if(state.get(e.id)!==2) continue
    if(e.partial) partial=true
    if(e.folder) continue
    counts.examined++
    const safe=project(e), name=safe.name.trimEnd()
    const {extension:ext,family,classifiable,suspicious}=describeFormat(safe)
    if(aux.test(ext)){ counts.auxiliary++; continue }
    const diagnostic=!ext&&!classifiable&&!!absoluteLabel(name)?.prefix
    const blocked=safe.formatConflict||suspicious&&['audio','video'].includes(family)
    if(!diagnostic&&!classifiable&&!blocked&&name&&!/^(?:epub|cbz|cbr)$/.test(ext)){
      skipped.push(e.id)
      if(['tmp','part','crdownload'].includes(ext)) counts.ignored++
      else counts.unknown++
      continue
    }
    const folders=family==='video'?videoParents(index,e.parent,ancestors):[]
    if(family!=='video') for(let f=index.get(e.parent);f&&folders.length<3;f=index.get(f.parent)) folders.push(f)
    const stem=mediaStem(name,ext)
    const proof=family==='video'?diagnostics(context,safe,stem):{}
    // Classification consumes the conflict flag, not the titles of unrelated siblings.
    const neighbour=candidateOf(context.absolute.get(safe.parent))
    const conflict=family==='video'&&neighbour!==undefined&&(neighbour.mixed||!folders.slice(0,3).some(f=>coreTitle(string(f.name,1024))===neighbour))
    // Ancestors outside this scan can inform the title, never membership.
    const scoped=selected?folders.filter(f=>state.get(f.id)===2):folders
    const saga=family==='video'&&!diagnostic&&!blocked?sagaEvidence(scoped,stem,videoCounts.get(e.parent)>1):undefined
    const mixed=family==='video'&&!diagnostic&&!blocked&&mixedFolders.get(e.parent)
    const token=dependencies(safe,folders,stem,context,proof,conflict)+(family==='video'?':s'+sagaVersion+(saga?.genericName&&saga.multiple?':mixed':''):'')+(mixed?JSON.stringify([mixed.anchor,mixed.label]):saga?JSON.stringify([saga.anchor,saga.explicit]):'')
    const previous=reuse?.get(e.id)?.signature
    const category=typeof previous==='string'?previous.split(':',1)[0]:''
    if(category==='classified'&&previous===category+':'+token){
      counts.reused++
      counts[category]++
      continue
    }
    const row=diagnostic||blocked?{...safe,title:name,group:'source:'+safe.id,type:'unknown',review:true,
      reason:safe.formatConflict?'Extension et type incompatibles':blocked?'Double extension suspecte':'Type vidéo à confirmer'}:
      classify(safe,folders,stem,family==='audio',conflict||context.series.has(safe.parent),proof.sequence)
    // Strip a trailing distribution credit only after identifying the
    // position. Its presence can separate a plain number from the title.
    if(row.episodeTitle){
      const title=row.episodeTitle.replace(/(?:^| +)(?:(?:full +)?hd +)?[\w+-]+@[\w-]+(?: +[\w-]+)* +(?:com|org|net|fr|invalid)$/iu,'').trim()
      if(title) row.episodeTitle=title
      else delete row.episodeTitle
    }
    if(!blocked) contextualize(row,stem,context)
    if(proof.warning) row.warnings=[proof.warning]
    if(mixed) attachMixed(row,mixed,stem,folders)
    else attachSaga(row,saga)
    const evidence=[]
    if(row.folderOnly) evidence.push('titre issu du dossier')
    if(row.sequence) evidence.push('séquence voisine')
    if(row.genre) evidence.push('genre musical')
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
    // A ranking aid, never a probability or permission to query a provider.
    row.score=row.type==='series'?
      (row.folderOnly?0:4)+(row.absolute||row.episodes?.length?3:0)+
      (row.sequence?2:0)+(row.anime||row.arc||row.expectedRange?2:0):evidence.length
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
    (a.sourceChapters?.[0]??Infinity)-(b.sourceChapters?.[0]??Infinity)||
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
