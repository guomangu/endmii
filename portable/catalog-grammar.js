// Display names stay intact. These transforms apply only to a comparison copy.
export const separators=s=>s.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/gu,'-').replace(/[\u200b\u200e\u200f\ufeff]/gu,'')
export const comparable=s=>separators(s).toLowerCase().replace(/×/gu,'x').replace(/[’‘]/gu,"'")
export const datedTitle=/^(.+?) \(((?:19|20)\d\d)\)$/
export const genre=/^(?:rap|rock|jazz|hip[- ]?hop|pop|classique|metal|métal|reggae|électro|electro|blues|soul|r&b|country|techno|dance)$/iu
export const resolution=n=>[480,576,720,1080,2160,4320].includes(n)
const marker=/^(?:(?:e|ep|épisode|episode) *)?(?:\[(\d{1,4})\]|(\d{1,4}))(?:v(\d{1,2}))?(?: *- *| +|$)(.*)$/iu
const separator=/^(?: *- *| +)/
export function positionAfterTitle(name,context,range=false){
  const dated=datedTitle.exec(context)
  const canonical=comparable(name)
  for(const title of dated?[context,dated[1],'']:[context,'']){
    if(!canonical.startsWith(comparable(title))) continue
    const rest=name.slice(title.length)
    const gap=title&&separator.exec(rest)?.[0]
    if(title&&!gap) continue
    const candidate=rest.slice(gap.length).replace(/^\[(\d{1,4})v(\d{1,2})\](?= |-|$)/iu,'[$1]v$2')
    const match=marker.exec(candidate)
    if(!match) continue
    const position=Number(match[1]||match[2])
    if(!position||!range&&(position>=1800&&position<=2099||resolution(position))) continue
    if(!range&&title&&gap===' '&&!match[4]&&!/^[eé\[]/iu.test(rest.trim())) continue
    if(!title&&!range&&!match[4]&&/^[eé]/iu.test(rest)) continue
    return {prefix:title,position,suffix:match[4],revision:Number(match[3])}
  }
}

function median(sorted){
  const n=sorted.length
  return (sorted[n>>1]+sorted[(n-1)>>1])/2
}
// For an existing sample only three leave-one-out medians are possible.
// Cache their sorted deviations, then remove the candidate by rank.
function without(sorted,value){
  let low=0,high=sorted.length
  while(low<high){
    const mid=(low+high)>>1
    if(sorted[mid]<value) low=mid+1
    else high=mid
  }
  const at=i=>sorted[i+(i>=low?1:0)]
  return (at((sorted.length-1)>>1)+at((sorted.length-2)>>1))/2
}
export function atypical(cohort,value,member){
  if(!value||!cohort||cohort.values.length<5+Number(member)) return false
  if(!cohort.cache){
    cohort.values.sort((a,b)=>a-b)
    cohort.cache=new Map()
  }
  const center=member?without(cohort.values,value):median(cohort.values)
  if(!cohort.cache.has(center)) cohort.cache.set(center,cohort.values.map(v=>Math.abs(center-v)).sort((a,b)=>a-b))
  const deviations=cohort.cache.get(center)
  const gap=Math.abs(value-center)
  const mad=member?without(deviations,gap):median(deviations)
  if(gap<=Math.max(center*.35,4*mad)) return false
  return value<center?'short':value/center<2.2&&value/center>1.8?'double':'long'
}

// A library may contain one directory per season instead of one per show.
// Parse only recognised distribution suffixes. A pack of several works
// cannot supply an identity to every descendant.
export function animeDirectory(name){
  if(/\.trickplay$|\b(?:movies|films|series|séries|ovas)\b.*\b(?:movies|films|series|séries|ovas)\b/iu.test(name)) return
  const label=separators(name).replace(/[._\s]+/g,' ').trim()
  if(/\(\d{1,4} *- *\d{1,4}\)/.test(label)&&!/\(\d{4} *- *\d{4}\)/.test(label)) return
  const year=label.match(/\(((?:19|20)\d\d)\)/)?.[1]
  const season=label.match(/ +(?:- *)?\(?(?:saison|season|s) *(\d{1,3})\)?(?= |$)/i)
  const title=label.replace(/^\[[^\]]{1,64}\] +/,'')
    .replace(/ +(?:- *)?(?:\(?(?:saison|season|s) *\d{1,3}\)?|int[ée]grale?|\((?:19|20)\d\d(?: *- *\d{4})?\)|\[?(?:480p|576p|720p|1080p|2160p|4320p|vostfr|multi|bdrip|bluray|vf)\]?)(?= |$).*$/iu,'')
    .replace(/ +-$/,'').trim()
  if(!title||/^(?:saison|season|s|disc|partie|part|arc|volume|vol|lot|disque) *\d+\b|^(?:vf|vostfr|hd|4k|\d+p|extras?|bonus|films?|movies|ovas?|sp[ée]ciaux|private|priv[ée])$/iu.test(title)) return
  return {title,season:season?+season[1]:undefined,year:year?+year:undefined}
}

// A release directory is transparent only for a matching numbered source.
// Keep the show itself, editions and competing titles as physical boundaries.
export function seriesContainer(name,title,season,episode){
  if(typeof name!=='string'||name.length>1024||!Number.isInteger(season)) return false
  const normalize=s=>comparable(s).replace(/[._\s]+/g,' ').trim()
  const label=normalize(name).replace(/^\[[^\]]{1,64}\] */,'')
  const m=/^(?:(.+?) +(?:- *)?)?(?:(?:s(?:aison|eason)?|staffel|temporada) *(\d{1,3})(?: *(?:épisode|episode|ep|e) *(\d{1,4}))?|(\d{1,2})x(\d{1,3}))(?= |$)/u.exec(label)
  if(!m||Number(m[2]??m[4])!==season||m[1]&&normalize(title)!==m[1]) return false
  const number=m[3]??m[5]
  if(number!=null) return Number(number)===episode
  return /^(?: (?:french|vostfr|multi|vf[fi]?|4k|\d{3,4}p|web-?dl|webrip|hdtv|bluray|[hx]26[45]|hevc|aac|-))*$/.test(label.slice(m[0].length))
}
