// Presentation only. Every invocation rebuilds authorized memberships. The
// previous assignment contains IDs only and cannot restore a revoked source.
import {displayKey} from './catalog-relations.js'

const labels={
  resume:'Reprendre',saga:'Sagas',universe:'Univers',series:'Séries',anime:'Animés',
  film:'Films',studio:'Studios',director:'Réalisateurs',music:'Musique',artist:'Artistes',
  manga:'Mangas',podcast:'Podcasts',audiobook:'Livres audio',book:'Livres',
  country:'Pays',language:'Langues audio',resolution:'Qualité',favorite:'Favoris'
}
const kinds=['film','series','anime','music','manga','podcast','audiobook','book']
const properties={P179:'saga',P1080:'universe',P272:'studio',P57:'director',P175:'artist',P495:'country',P136:'genre'}
const order=new Intl.Collator('fr',{numeric:true,sensitivity:'base'})
const values=x=>x==null?[]:Array.isArray(x)?x:[x]
const text=x=>typeof x==='string'?x.normalize('NFC').trim().replace(/\s+/gu,' '):''
const key=x=>text(x).toLowerCase()
const search=x=>text(x).normalize('NFD').replace(/\p{M}/gu,'').replace(/×/g,'x').toLowerCase()
const isolate=r=>r.separated||r.veto||r.rejectedGroups?.includes(r.group)
const identity=r=>JSON.stringify([r.type,isolate(r)?r.id:displayKey(r)])
const year=([r])=>Number(r.year||r.editorial?.year)||Infinity

export function projectPage(lists,source=r=>r,{query='',filter='',limits={},pinned=[],reserved=new Map()}={}){
  const words=search(query).split(' ').filter(Boolean)
  const works=new Map(), seen=new Set(), files=new Map()
  for(const list of lists) for(const row of list){
    if(row.removed||row.excluded||seen.has(row.id)) continue
    const file=source(row)
    if(!file||file.trash||file.trashed||file.excluded) continue
    seen.add(row.id)
    files.set(row,file)
    const id=identity(row)
    if(!works.has(id)) works.set(id,[])
    works.get(id).push(row)
  }
  const axes=new Map(), options=new Map(), items=[], types=new Set()
  const group=(axis,label,id)=>{
    if(!axes.has(axis)) axes.set(axis,new Map())
    const groups=axes.get(axis)
    if(!groups.has(id)) groups.set(id,{id,label,items:[],visible:[],total:0})
    return groups.get(id)
  }
  for(const list of works.values()){
    const first=list[0]
    const kind=first.type==='series' && list.some(r=>r.anime||r.editorial?.genres?.includes('Anime'))?'anime':first.type
    const memberships=new Map(), matches=new Set([kind]), terms=[]
    if(kind==='anime') matches.add('series')
    if(words.length) terms.push(labels[kind])
    for(const row of list){
      const file=files.get(row), e=row.editorial||{}, identified=new Set()
      if(words.length) terms.push(row.title,row.album,row.artist,row.name,row.episodeTitle,row.arc,e.name,...values(row.aliases))
      function add(axis,input,entity){
        for(const v of values(input)){
          const label=text(v)
          if(!label) continue
          const normalized=key(label)
          if(values(row.exclusions?.[axis]).some(x=>key(x)===normalized)) continue
          const token=axis+':'+normalized
          if(entity) identified.add(token)
          else if(identified.has(token)) continue
          if(words.length) terms.push(label)
          if(axis==='genre'||axis==='resolution'){
            matches.add(token)
            if(!options.has(token)) options.set(token,{id:token,label})
          }
          const family=axis==='genre'?kind:axis
          if(!Object.hasOwn(labels,family)) continue
          const id=JSON.stringify([family,entity?'entity':'label',entity||normalized])
          memberships.set(id,{family,label})
        }
      }
      for(const fact of e.facts||[]){
        const axis=properties[fact.property]
        if(axis && /^Q\d+$/.test(fact.id)) add(axis,fact.value,'wikidata:'+fact.id)
      }
      for(const axis of ['genre','saga','universe','studio','director','artist','country','resolution','language']){
        add(axis,row.tags?.[axis])
        add(axis,row[axis])
      }
      add('saga',row.collection)
      add('saga',row.tags?.collection)
      add('saga',e.sagas||e.saga)
      add('universe',e.universes||e.universe)
      add('studio',e.studios)
      add('director',e.directors)
      add('country',e.countries||e.country)
      add('genre',row.genres)
      add('genre',e.genres)
      if(kind==='music'){
        add('artist',row.albumArtist)
        add('artist',row.artists)
        add('artist',e.artists||e.artist)
        add('genre',row.scene)
        add('genre',row.tags?.scene)
        if(/^rap$/i.test(row.folderName)) add('genre','Rap')
      }
      for(const credit of e.cast||[]){
        if(credit.role==='Réalisation') add('director',credit.name)
        if(credit.role==='Artiste') add('artist',credit.name)
      }
      add('language',file.languages||file.language||row.languages||row.lang)
      const width=file.media?.width??row.media?.width
      add('resolution',width>0?(width>=3840?'4K':width>=1920?'1080p':width>=1280?'720p':'SD'):row.quality)
      if(file.resume>0) add('resume',labels.resume)
      if(file.favorite===true||row.favorite===true||row.favorite?.includes?.('Oui')) add('favorite',labels.favorite)
    }
    if(words.length){
      const haystack=search(terms.filter(Boolean).join(' '))
      if(!words.every(word=>haystack.includes(word))) continue
    }
    types.add(kind)
    if(kind==='anime') types.add('series')
    if(filter&&!matches.has(filter)) continue
    items.push(list)
    if(kinds.includes(kind)) group(kind,'Tous les titres',kind+':all').items.push(list)
    for(const [id,{family,label}] of memberships) group(family,label,id).items.push(list)
  }
  const filters=[{id:'',label:'Tous'},...kinds.filter(id=>types.has(id)).map(id=>({id,label:labels[id]})),
    ...[...options.values()].sort((a,b)=>order.compare(a.label,b.label))]
  const families=[], candidates=[]
  const pins=new Set(pinned)
  for(const [id,label] of Object.entries(labels)){
    if(!axes.has(id)) continue
    const groups=[...axes.get(id).values()]
    for(const g of groups){
      g.total=g.items.length
      g.pinned=pins.has(g.id)
      if(id==='saga') g.items.sort((a,b)=>(a[0].collectionIndex??Infinity)-(b[0].collectionIndex??Infinity)||year(a)-year(b))
    }
    groups.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(a.id===id+':all')-Number(b.id===id+':all')||
      b.total-a.total||order.compare(a.label,b.label))
    families.push({id,label,groups})
    const panels=groups.slice(0,limits[id]??10)
    // Keep the entire destination, but do not compete with its own themes.
    const covered=new Set()
    if(panels.some(g=>g.id===id+':all')){
      for(const g of panels) if(g.id!==id+':all' && (g.pinned||g.total>=2)){
        for(const list of g.items) covered.add(list)
      }
    }
    for(const g of panels){
      if(g.total<2 && !g.pinned && g.id!==id+':all' && id!=='resume' && id!=='favorite') continue
      const pool=g.id===id+':all' && covered.size?g.items.filter(list=>!covered.has(list)):g.items
      candidates.push({g,pool,priority:id==='resume'?0:g.pinned?1:['country','language','resolution'].includes(id)?4:g.id===id+':all'?3:2,cursor:0})
    }
  }
  candidates.sort((a,b)=>a.priority-b.priority||a.g.total-b.g.total)
  const assigned=new Map()
  function take(g,list){
    if(assigned.has(list[0].id)||g.visible.length>=10) return false
    for(const row of list) assigned.set(row.id,g.id)
    g.visible.push(list)
    return true
  }
  if(reserved.size) for(const {g} of candidates){
    for(const list of g.items) if(list.some(row=>reserved.get(row.id)===g.id)) take(g,list)
  }
  for(const {g,pool,priority} of candidates){
    if(priority>1) break
    for(const list of pool){
      if(g.visible.length===10) break
      take(g,list)
    }
  }
  for(let turn=0;turn<10;turn++) for(const entry of candidates){
    const {g}=entry
    if(g.visible.length>turn) continue
    while(entry.cursor<entry.pool.length) if(take(g,entry.pool[entry.cursor++])) break
  }
  for(const {g} of candidates){
    const selected=new Set(g.visible)
    g.visible=g.items.filter(list=>selected.has(list))
  }
  return {families,filters,items,reserved:assigned}
}
