// Film genres are full rails. Other previews share a page-wide allocation.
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
export const homeGroups=f=>f.id==='saga'?[]:
  f.id==='series'||f.id==='anime'?[f.catalogue]:
  f.id==='folder'?f.groups.filter(g=>!g.structural||g.pinned):f.groups
const year=([r])=>Number(r.year||r.editorial?.year)||Infinity

const sagaKey=x=>search(x).replace(/[^\p{L}\p{N}]+/gu,' ').trim()
function relations(row){
  const e=row.editorial||{}
  return [...values(e.sagaRelations),...values(e.facts).filter(f=>f.property==='P179')
    .map(f=>({...f,label:f.value}))].filter(f=>/^Q\d+$/.test(f.id))
}
function tags(row){
  const e=row.editorial||{}
  return [row.saga,row.collection,row.tags?.saga,row.tags?.collection,e.sagas,e.saga].flatMap(values)
}
const accepts=(row,label)=>!values(row.exclusions?.saga).some(v=>sagaKey(v)===sagaKey(label))
export function sagaNames(row){
  return [...new Set([row.sagaHint?.label,...tags(row),...relations(row).map(f=>f.label||f.id)]
    .filter(label=>label&&accepts(row,label)))]
}
const stable=(a,b)=>a<b?-1:a>b?1:0
const validRank=n=>Number.isSafeInteger(n)&&n>0
export function sagaGroups(lists,descriptions=new Map()){
  const branches=new Map(),groups=new Map(),entries=[],byLabel=new Map(),byPublic=new Map()
  function ensure(map,id,create){
    if(!map.has(id)) map.set(id,create())
    return map.get(id)
  }
  for(const list of lists) for(const row of list){
    if(row.removed||row.excluded||row.veto||row.separated) continue
    const hint=accepts(row,row.sagaHint?.label)?row.sagaHint:null
    if(hint){
      const b=ensure(branches,hint.anchor,()=>({label:hint.label,items:new Set(),ranks:new Map(),entities:new Set(),explicit:hint.explicit}))
      b.items.add(list)
      if(validRank(hint.rank)) b.ranks.set(hint.rank,list)
    }
    const refs=relations(row).filter(f=>accepts(row,f.label||f.id))
    const names=tags(row).filter(label=>text(label)&&accepts(row,label))
    if(hint||refs.length||names.length) entries.push({list,row,hint,refs,names})
  }
  for(const [id,b] of branches){
    if(b.items.size<2||!b.explicit&&b.ranks.size<2){branches.delete(id);continue}
    ensure(byLabel,sagaKey(b.label),()=>new Set()).add(id)
  }
  for(const {hint,refs} of entries) if(branches.has(hint?.anchor)){
    for(const f of refs) if(sagaKey(f.label)===sagaKey(hint.label)){
      branches.get(hint.anchor).entities.add(f.id)
      ensure(byPublic,f.id,()=>new Set()).add(hint.anchor)
    }
  }
  function put(type,id,label,list,row,rank,language,relation){
    const token=JSON.stringify(['saga',type,id])
    if(row.sagaOrders?.[token]===false) return
    if(text(relation?.summary)&&/^Q[1-9]\d{0,14}$/.test(relation.id)){
      ensure(descriptions,token,()=>new Map()).set(list,{
        description:text(relation.summary),source:'https://www.wikidata.org/wiki/'+relation.id
      })
    }
    const g=ensure(groups,token,()=>({id:token,label,local:type==='folder',members:new Map(),priority:-1}))
    const priority=language==='fr'?3:label===id?0:language==='en'?2:1
    if(priority>g.priority||priority===g.priority&&stable(label,g.label)<0){g.label=label;g.priority=priority}
    const m=ensure(g.members,list,()=>({manual:new Set(),local:new Set(),remote:new Set()}))
    const manual=row.sagaOrders?.[token]??row.collectionIndex
    if(validRank(manual)) m.manual.add(manual)
    if(validRank(rank)) m.remote.add(rank)
    if(type==='folder'&&validRank(row.sagaHint?.rank)) m.local.add(row.sagaHint.rank)
  }
  for(const {list,row,hint,refs,names} of entries){
    const local=branches.has(hint?.anchor)
    if(local) put('folder',hint.anchor,hint.label,list,row)
    for(const f of refs){
      if(local&&branches.get(hint.anchor).entities.size===1&&byPublic.get(f.id)?.has(hint.anchor)) put('folder',hint.anchor,hint.label,list,row,f.rank,undefined,f)
      else put('entity','wikidata:'+f.id,f.label||f.id,list,row,f.rank,f.language,f)
    }
    for(const label of names){
      const k=sagaKey(label)
      if(refs.some(f=>sagaKey(f.label)===k)) continue
      if(local&&k===sagaKey(hint.label)&&byLabel.get(k).size===1) continue
      put('label',k,label,list,row)
    }
  }
  const homonyms=new Map()
  for(const g of groups.values()){
    const k=sagaKey(g.label)
    homonyms.set(k,(homonyms.get(k)||0)+1)
  }
  const result=[]
  for(const g of groups.values()){
    const items=[...g.members.keys()],rank=new Map(),seen=new Set()
    const localRanks=[...g.members.values()].flatMap(m=>[...m.local])
    const consistent=new Set(localRanks).size===localRanks.length&&[...g.members.values()].every(m=>m.local.size<=1)
    let ambiguous=!consistent
    for(const [list,m] of g.members){
      const selected=m.manual.size?m.manual:consistent&&localRanks.length?m.local:m.remote
      if(selected.size!==1){ambiguous||=selected.size>1;continue}
      const n=selected.values().next().value
      ambiguous||=seen.has(n)
      seen.add(n)
      rank.set(list,n)
    }
    items.sort((a,b)=>(rank.get(a)??Infinity)-(rank.get(b)??Infinity)||year(a)-year(b)||
      order.compare(a[0].title||'',b[0].title||'')||stable(identity(a[0]),identity(b[0])))
    result.push({id:g.id,label:g.label,items,local:g.local,ambiguous,
      disambiguate:homonyms.get(sagaKey(g.label))>1})
  }
  return result
}

function sagaSummary(items,descriptions,links){
  const fields={directors:new Map(),studios:new Map(),genres:new Map()}
  let publicSummary,first=Infinity,last=0
  for(const list of items){
    publicSummary??=descriptions?.get(list)
    const date=year(list)
    if(Number.isInteger(date)&&date>=1000&&date<=9999){
      first=Math.min(first,date)
      last=Math.max(last,date)
    }
    for(const [field,{label,id}] of links.get(list)||[]) fields[field].set(id,{label,id})
  }
  const years=last?' ('+first+(first===last?'':'–'+last)+')':''
  return {
    ...publicSummary||{description:items.length+(items.length===1?' œuvre':' œuvres')+' dans la médiathèque'+years+'.',source:null},
    directors:[...fields.directors.values()],studios:[...fields.studios.values()],genres:[...fields.genres.values()]
  }
}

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
  for(const row of resolveWorks(seen.values(),folderById).values()){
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
  const descriptions=new Map(),links=new Map()
  const sagas=sagaGroups(works.values(),descriptions),selected=new Set()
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
      if(words.length) terms.push(...sagaNames(row),row.title,row.album,row.artist,row.name,row.episodeTitle,row.arc,e.name,...values(row.aliases))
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
          memberships.set(id,{family,label,axis})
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
        if(axis && axis!=='saga' && /^Q\d+$/.test(fact.id)) add(axis,fact.value,'wikidata:'+fact.id)
      }
      for(const axis of ['genre','universe','studio','director','artist','country','resolution','language']){
        add(axis,row.tags?.[axis])
        add(axis,row[axis])
      }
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
    selected.add(list)
    if(matches.has('unknown')) group('unknown','Titres à vérifier','unknown:all').items.push(list)
    if(kind!=='unknown'&&kinds.includes(kind)) group(kind,'Tous les titres',kind+':all').items.push(list)
    for(const [id,{family,label,axis}] of memberships){
      const target=group(family,label,id)
      target.items.push(list)
      if(sagas.length&&['director','studio','genre'].includes(axis)){
        if(!links.has(list)) links.set(list,[])
        links.get(list).push([axis+'s',target])
      }
    }
  }
  for(const saga of sagas){
    const items=saga.items.filter(list=>selected.has(list))
    if(items.length) Object.assign(group('saga',saga.label,saga.id),saga,{items,summary:sagaSummary(items,descriptions.get(saga.id),links)})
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
    }
    groups.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(a.id===id+':all')-Number(b.id===id+':all')||
      b.total-a.total||order.compare(a.label,b.label)||stable(a.id,b.id))
    const catalogue=groups.find(g=>g.id===id+':all')
    const titles=catalogue?.total??new Set(groups.flatMap(g=>g.items)).size
    families.push({id,label,groups,titles,catalogue})
  }
  allocate(families.flatMap(f=>homeGroups(f).slice(0,10)))
  // Keep preview allocation independent of display order. Ties follow the labels above.
  families.sort((a,b)=>Number(b.id==='resume')-Number(a.id==='resume')||
    Number(b.groups[0].pinned)-Number(a.groups[0].pinned)||b.titles-a.titles)
  return {families,filters,items,pending}
}

// The projection shares one list object per work across all memberships.
// Allocate the entire logical page before mounting any of its rails.
export function allocate(groups){
  const priority=g=>g.id.startsWith('["resume",')?0:g.pinned?1:/^\["(?:folder|resolution|language|format)",/.test(g.id)?3:2
  // The complete series rails own their titles before any overlapping facets.
  const owner=new Map(), genreWorks=new Set()
  const rows=groups.filter(group=>{
    // Genre membership is many-to-many. The same film may appear once
    // in each genre and still have a resume or favorite shortcut.
    if(group.id.startsWith('["film",')){
      group.visible=group.items
      for(const work of group.items) genreWorks.add(work)
      return false
    }
    if(group.id!=='anime:all'&&group.id!=='series:all') return true
    group.visible=group.items.filter(work=>!owner.has(work))
    for(const work of group.visible) owner.set(work,null)
    return false
  }).sort((a,b)=>priority(a)-priority(b)||
    a.items.length-b.items.length||Number(a.id.endsWith(':all'))-Number(b.id.endsWith(':all')))
  // Find an augmenting path for each first card. A previous group may
  // exchange its card but can never lose its only preview.
  for(const start of rows){
    start.visible=[]
    const queue=[start], via=new Map([[start,null]])
    search: for(const group of queue){
      for(const work of group.items){
        if(group.id==='film:all'&&genreWorks.has(work)) continue
        const previous=owner.get(work)
        if(previous===null) continue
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
  for(const [work,group] of owner) if(group) group.visible.push(work)
  // Fill remaining slots fairly without rescanning large groups.
  const cursor=new Map()
  for(let turn=1;turn<10;turn++) for(const group of rows){
    if(group.visible.length!==turn) continue
    let i=cursor.get(group)||0
    while(i<group.items.length && (owner.has(group.items[i])||
      group.id==='film:all'&&genreWorks.has(group.items[i]))) i++
    if(i===group.items.length) continue
    const work=group.items[i]
    owner.set(work,group)
    group.visible.push(work)
    cursor.set(group,i+1)
  }
  for(const group of rows){
    if(group.visible.length>1) group.visible=group.items.filter(work=>owner.get(work)===group)
  }
}
