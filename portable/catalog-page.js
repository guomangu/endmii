// Each authorized work appears at most once on the current page. Memberships are rebuilt on every projection.
import {displayKey,resolveWorks} from './catalog-relations.js'

const labels={
  resume:'Reprendre',saga:'Sagas',universe:'Univers',series:'Séries',anime:'Animés',
  film:'Films',studio:'Studios',director:'Réalisateurs',music:'Musique',artist:'Artistes',
  image:'Images',bonus:'Bonus',unknown:'À identifier',year:'Années',format:'Formats',
  manga:'Mangas',podcast:'Podcasts',audiobook:'Livres audio',book:'Livres',
  country:'Pays',language:'Langues',resolution:'Qualité',favorite:'Favoris',folder:'Dossiers'
}
const kinds=['film','series','anime','music','image','manga','podcast','audiobook','book','bonus','unknown']
const properties={P179:'saga',P1080:'universe',P272:'studio',P57:'director',P175:'artist',P495:'country',P136:'genre'}
const order=new Intl.Collator('fr',{numeric:true,sensitivity:'base'})
const values=x=>x==null?[]:Array.isArray(x)?x:[x]
const text=x=>typeof x==='string'?x.normalize('NFC').trim().replace(/\s+/gu,' '):''
const key=x=>text(x).toLowerCase()
const search=x=>text(x).normalize('NFD').replace(/\p{M}/gu,'').replace(/×/g,'x').toLowerCase()
const isolate=r=>r.separated||r.veto||r.rejectedGroups?.includes(r.group)
const identity=r=>JSON.stringify([r.type,isolate(r)?r.id:displayKey(r)])
const structural=/^(?:mon drive|drive|vf|vostfr|(?:[248]k|\d{3,4}p)(?: uhd)?)$/i
export const homeGroups=f=>f.id==='folder'?f.groups.filter(g=>!g.structural||g.pinned):f.groups
const year=([r])=>Number(r.year||r.editorial?.year)||Infinity

export function projectPage(lists,source=r=>r,{query='',filter='',pinned=[],folderById}={}){
  const words=search(query).split(' ').filter(Boolean)
  const works=new Map(), seen=new Map(), files=new Map()
  for(const list of lists) for(const row of list){
    if(row.removed||row.excluded||seen.has(row.id)) continue
    const file=source(row)
    if(!file||file.trash||file.trashed||file.excluded) continue
    seen.set(row.id,row)
    files.set(row.id,file)
  }
  for(const row of resolveWorks(seen.values()).values()){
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
  let pending=0
  for(const list of works.values()){
    const first=list[0]
    const kind=first.type==='series' && list.some(r=>r.anime||r.editorial?.genres?.includes('Anime'))?'anime':first.type
    const memberships=new Map(), matches=new Set([kind]), terms=[]
    if(kind==='unknown'||list.some(r=>r.review||r.conflicts?.length)){
      matches.add('unknown')
      pending++
    }
    if(kind==='anime') matches.add('series')
    if(words.length) terms.push(labels[kind])
    const parents=new Set()
    for(const row of list){
      const file=files.get(row.id), e=row.editorial||{}, identified=new Set()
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
          if(axis==='genre'||axis==='resolution'||axis==='format'||axis==='year'){
            matches.add(token)
            if(!options.has(token)) options.set(token,{id:token,label})
          }
          const family=axis==='genre'?kind:axis
          if(!Object.hasOwn(labels,family)) continue
          const id=JSON.stringify([family,entity?'entity':'label',entity||normalized])
          memberships.set(id,{family,label})
        }
      }
      // Preserve physical membership separately from inferred metadata.
      // Only resolve authorized folders, never put their names in provider queries.
      let parent=file.parent
      for(let depth=0;folderById && parent && !parents.has(parent) && depth<256;depth++){
        parents.add(parent)
        const folder=folderById(parent)
        if(!folder?.folder || folder.trash || folder.trashed || folder.excluded) break
        add('folder',folder.name,'folder:'+parent)
        if(kind==='music' && /^rap$/i.test(text(folder.name))) add('genre','Rap')
        parent=folder.parent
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
      if(row.audioLanguageHint==='Français') add('language','VF indiquée')
      if(row.subtitleLanguageHint==='Français') add('language','Sous-titres VOSTFR indiqués')
      if(kind==='image'){
        if(/^[1-9]\d{3}$/.test(row.year)) add('year',String(row.year))
        const extension=/\.([a-z0-9]{1,12})$/i.exec(file.name)?.[1]
        if(extension) add('format',extension.toUpperCase())
      }else{
        const width=file.media?.width??row.media?.width
        const hint=row.indications?.find(h=>/^(?:[248]k|\d{3,4}p)$/i.test(h.value))?.value
        if(width>0) add('resolution',width>=3840?'4K':width>=1920?'1080p':width>=1280?'720p':'SD')
        else if(hint) add('resolution',hint.replace(/k$/,'K').replace(/P$/,'p')+' indiqué')
        else add('resolution',row.quality)
      }
      if(file.resume>0) add('resume',labels.resume)
      if(file.favorite===true||row.favorite===true||row.favorite?.includes?.('Oui')) add('favorite',labels.favorite)
    }
    if(words.length){
      const haystack=search(terms.filter(Boolean).join(' '))
      if(!words.every(word=>haystack.includes(word))) continue
    }
    if(matches.has('unknown')) types.add('unknown')
    types.add(kind)
    if(kind==='anime') types.add('series')
    if(filter&&!matches.has(filter)) continue
    items.push(list)
    if(matches.has('unknown')) group('unknown','Titres à vérifier','unknown:all').items.push(list)
    if(kind!=='unknown'&&kinds.includes(kind)) group(kind,'Tous les titres',kind+':all').items.push(list)
    for(const [id,{family,label}] of memberships) group(family,label,id).items.push(list)
  }
  const filters=[{id:'',label:'Tous'},...kinds.filter(id=>types.has(id)).map(id=>({id,label:labels[id]})),
    ...[...options.values()].sort((a,b)=>order.compare(a.label,b.label))]
  const families=[]
  const pins=new Set(pinned)
  for(const [id,label] of Object.entries(labels)){
    if(!axes.has(id)) continue
    const groups=[...axes.get(id).values()]
    for(const g of groups){
      if(id==='folder') g.structural=structural.test(g.label)
      g.total=g.items.length
      g.pinned=pins.has(g.id)
      if(id==='saga') g.items.sort((a,b)=>(a[0].collectionIndex??Infinity)-(b[0].collectionIndex??Infinity)||year(a)-year(b))
    }
    groups.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(a.id===id+':all')-Number(b.id===id+':all')||
      b.total-a.total||order.compare(a.label,b.label))
    const catalogue=groups.find(g=>g.id===id+':all')
    const titles=catalogue?.total??new Set(groups.flatMap(g=>g.items)).size
    families.push({id,label,groups,titles,catalogue})
  }
  allocate(families.flatMap(f=>homeGroups(f).slice(0,10)))
  return {families,filters,items,pending}
}

// The projection shares one list object per work across all memberships.
// Allocate the entire logical page before mounting any of its rails.
export function allocate(groups){
  const priority=g=>g.id.startsWith('["resume",')?0:g.pinned?1:/^\["(?:folder|resolution|language|format)",/.test(g.id)?3:2
  const rows=groups.slice().sort((a,b)=>priority(a)-priority(b)||
    a.items.length-b.items.length||Number(a.id.endsWith(':all'))-Number(b.id.endsWith(':all')))
  const owner=new Map()
  // Find an augmenting path for each first card. A previous group may
  // exchange its card but can never lose its only preview.
  for(const start of rows){
    start.visible=[]
    const queue=[start], via=new Map([[start,null]])
    search: for(const group of queue){
      for(const work of group.items){
        const previous=owner.get(work)
        if(previous){
          if(!via.has(previous)){
            via.set(previous,[group,work])
            queue.push(previous)
          }
          continue
        }
        let next=work, current=group
        while(current){
          owner.set(next,current)
          if(current===start) break
          ;[current,next]=via.get(current)
        }
        break search
      }
    }
  }
  for(const [work,group] of owner) group.visible.push(work)
  // Fill remaining slots fairly without rescanning large groups.
  const cursor=new Map()
  for(let turn=1;turn<10;turn++) for(const group of rows){
    if(group.visible.length!==turn) continue
    let i=cursor.get(group)||0
    while(i<group.items.length && owner.has(group.items[i])) i++
    if(i===group.items.length) continue
    const work=group.items[i]
    owner.set(work,group)
    group.visible.push(work)
    cursor.set(group,i+1)
  }
  // Keep the first grid page of series reachable in the rail, after sharing
  // previews fairly with all other sections. Never duplicate a reserved card.
  for(const group of rows){
    if(group.id!=='anime:all'&&group.id!=='series:all') continue
    for(const work of group.items){
      if(group.visible.length>=48) break
      if(owner.has(work)) continue
      owner.set(work,group)
      group.visible.push(work)
    }
  }
  for(const group of rows){
    if(group.visible.length>1) group.visible=group.items.filter(work=>owner.get(work)===group)
  }
}
