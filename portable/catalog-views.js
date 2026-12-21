import {technicalLabels} from './catalog-technical.js'
import {displayKey,isVerified} from './catalog-relations.js'
// One transient index per authorized profile snapshot. Revoke via remove()
// or discard on lock. No Drive reads, stored manifests, or global card cache.
export const AXES=Object.freeze({
  type:'Type',genre:'Genre',director:'Réalisation',actor:'Interprétation',
  country:'Pays',originalLanguage:'Langue originale',language:'Langue du fichier',
  year:'Année',decade:'Décennie',saga:'Saga',universe:'Univers',collection:'Collection',
  series:'Série',season:'Saison',arc:'Arc',artist:'Artiste',albumArtist:'Artiste de l’album',
  album:'Album',scene:'Scène',composer:'Composition',author:'Auteur',narrator:'Narration',
  disc:'Disque',folder:'Dossier',resolution:'Résolution mesurée',hint:'Indication du nom',anime:'Animés',tag:'Étiquette',favorite:'Favoris',
  event:'Événement',module:'Module',lesson:'Leçon',date:'Date',extension:'Extension',
  studio:'Studio',theme:'Thème',edition:'Édition',releaseGroup:'Équipe',codec:'Codec'
})
const order=new Intl.Collator('fr',{numeric:true})
const array=x=>Array.isArray(x)?x:[x]
const clean=x=>typeof x==='string'||Number.isFinite(x)?String(x).normalize('NFC').trim().replace(/\s+/g,' '):''
const key=x=>clean(x).toLowerCase()
// Dynamic axes live only in manual tags of accessible rows. Never evaluate
// a user-defined name as a row field, selector or property path.
const builtins=Object.freeze(Object.keys(AXES))
export function customAxis(name){
  if(typeof name!=='string'||name.length>128||/[\p{Cc}\p{Cf}]/u.test(name)) return ''
  const id=key(name.normalize('NFKC')).normalize('NFC')
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '&’-]{0,47}$/u.test(id)?'custom:'+id:''
}
export function isAxis(axis){
  return typeof axis==='string'&&(Object.hasOwn(AXES,axis)||
    axis.startsWith('custom:')&&customAxis(axis.slice(7))===axis)
}
export function axisLabel(axis){
  if(!isAxis(axis)) return ''
  return AXES[axis]??axis.slice(7).replace(/^./u,c=>c.toUpperCase())
}
const date=x=>typeof x==='number'?x:Date.parse(x)||0
const titles={film:'Films',music:'Musique',series:'Séries',unknown:'À identifier',book:'Livres',manga:'Mangas',podcast:'Podcasts',audiobook:'Livres audio'}
const numeric=(a,b)=>a-b||0
function compare(a,b,sort){
  switch(sort){
    case 'year':return numeric(a.year,b.year)
    case 'episode':return numeric(a.season,b.season)||numeric(a.absolute??a.episodes?.[0]??a.episode,b.absolute??b.episodes?.[0]??b.episode)
    case 'track':return numeric(a.disc??1,b.disc??1)||numeric(a.track,b.track)
    case 'recent':return date(b.importedAt)-date(a.importedAt)
    case 'resume':return numeric(b.resume,a.resume)
    default:return 0
  }
}

const isolated=row=>row.veto||row.separated||row.rejectedGroups?.includes(row.group)
const factAxes=new Map(Object.entries({
  P179:'saga',P364:'originalLanguage',P495:'country',P175:'artist',P136:'genre',
  P57:'director',P161:'actor',P1080:'universe',P272:'studio'
}))
// Never infer identity from labels. Keep the preferred version when supplied.
export function queue(lists){
  const result=new Map()
  for(const list of lists) for(const row of list){
    const position=row.type==='series'&&(row.absolute!=null||row.episodes?.length)?
      [row.season,row.episodes,row.absolute,row.absolute!=null?row.arc:null]:row.type==='music'&&row.track!=null?
      [row.disc??1,row.track,row.title]:row.type==='film'?[row.part]:null
    const target=isolated(row)?row.id:row.recordingId??row.episodeId??row.workId??(position&&displayKey(row))??row.id
    const id=JSON.stringify([row.type,target,row.edition,position])
    if(!result.has(id)||row.preferred) result.set(id,row)
  }
  return [...result.values()]
}

export function createIndex(lists,source=r=>r,localAxes){
  const axes=new Map(Object.keys(AXES).map(axis=>[axis,new Map()]))
  const sortedValues=new Map()
  const byId=new Map(), slots=new Map()
  let next=0
  function remove(id){
    const n=byId.get(id), item=slots.get(n)
    if(!item) return
    for(const entry of item.tags){
      entry.members.delete(n)
      if(!entry.members.size){
        const dict=axes.get(entry.axis)
        dict.delete(entry.key)
        sortedValues.delete(entry.axis)
        if(!dict.size&&!Object.hasOwn(AXES,entry.axis)) axes.delete(entry.axis)
      }
    }
    byId.delete(id)
    slots.delete(n)
  }
  function update(row,card=slots.get(byId.get(row.id))?.card??row.id){
    remove(row.id)
    const file=source(row)
    if(!file||row.removed||row.excluded||file.trash||file.trashed||file.excluded) return
    if(isolated(row)) card=row.id
    const n=next++, tags=[], e=row.editorial||{}
    byId.set(row.id,n)
    slots.set(n,{row,card,tags,file})
    function add(axis,values,origin='local',denied){
      if(values==null) return
      for(const value of array(values)){
        const label=clean(value), k=key(label)
        if(!k||(denied?denied.has(k):row.exclusions?.[axis]!=null&&array(row.exclusions[axis]).some(x=>key(x)===k))) continue
        if(!axes.has(axis)) axes.set(axis,new Map())
        const dict=axes.get(axis)
        let entry=dict.get(k)
        if(!entry){
          sortedValues.delete(axis)
          dict.set(k,entry={axis,key:k,value:label,members:new Map()})
        }
        const prev=entry.members.get(n)
        if(!prev) tags.push(entry)
        entry.members.set(n,(prev||0)|({local:1,editorial:2,manual:4,folder:8})[origin])
      }
    }
    const verifiedName=isVerified(row)?clean(e.name):''
    for(const axis of builtins){
      if(axis==='album'&&row.type==='music'&&verifiedName) add(axis,verifiedName,'editorial')
      else if(axis==='artist'&&row.artists?.length) add(axis,row.artists)
      else if(!['folder','type','favorite','anime','language','resolution'].includes(axis)) add(axis,row[axis])
      add(axis,row.tags?.[axis],'manual')
    }
    // With a private overlay, ignore custom axes in synchronized catalogue rows.
    const personal=localAxes==null?row:Object.hasOwn(localAxes,row.id)?localAxes[row.id]:null
    let count=0
    for(const axis in personal?.tags){
      if(!Object.hasOwn(personal.tags,axis)||!axis.startsWith('custom:')||!isAxis(axis)) continue
      if(++count>64) break
      const excluded=array(personal.exclusions?.[axis])
      if(excluded.length>128) continue
      const labels=array(personal.tags[axis]).slice(0,128).filter(x=>typeof x==='string'&&x.length<=80)
      add(axis,labels,'manual',new Set(excluded.map(key)))
    }
    add('type',Object.hasOwn(titles,row.type)?titles[row.type]:row.type)
    if(file.favorite===true||row.favorite===true) add('favorite','Oui')
    else if(Array.isArray(row.favorite)) add('favorite',row.favorite)
    if(row.type==='series') add('series',verifiedName||row.title,verifiedName?'editorial':'local')
    if(row.sagaHint&&!row.separated&&!row.veto) add('saga',row.sagaHint.label,'folder')
    for(const relation of e.sagaRelations||[]) add('saga',relation.label||relation.id,'editorial')
    add('genre',row.genres)
    add('extension',/\.([a-z0-9]{1,12})$/i.exec(row.name||file.name)?.[1].toLowerCase())
    if(row.type==='series' && e.provider==='TVmaze' && e.genres?.includes('Anime')) add('anime','Oui','editorial')
    else if(row.anime===true && (row.animeEvidence==='folder'||!e.genres?.length)) add('anime','Oui',row.animeEvidence==='folder'?'folder':'local')
    const width=file.media?.width??row.media?.width
    add('resolution',row.technical?technicalLabels(row,file).quality:width>0?(width>=3840?'4K':width>=1920?'1080p':width>=1280?'720p':'SD'):row.quality??row.resolution)
    add('language',row.technical?technicalLabels(row,file).languages:file.languages??file.language??row.languages??row.language??row.knownTags?.language??row.lang)
    for(const fact of e.facts||[]){
      const axis=factAxes.get(fact?.property)
      if(axis) add(axis,fact.value,'editorial')
    }
    const year=row.year||e.year
    if(year) add('decade',Math.floor(year/10)*10)
    for(const [field,axis] of Object.entries({
      genres:'genre',countries:'country',country:'country',languages:'originalLanguage',
      language:'originalLanguage',sagas:'saga',saga:'saga',artists:'artist',directors:'director',
      year:'year',universes:'universe',universe:'universe',studios:'studio'
    })) add(axis,e[field],'editorial')
    if(!e.artists) add('artist',e.artist,'editorial')
    for(const p of e.cast||[]) add(p.role==='Réalisation'?'director':p.role==='Artiste'?'artist':'actor',p.name,'editorial')
    for(const hint of row.indications||[]) add('hint',hint?.value)
    const parent=row.parent||file.parent
    const folder=row.folderName||(parent?source({id:parent})?.name:null)
    add('folder',folder,'folder')
    if(row.type==='music'&&/^rap$/i.test(folder)) add('genre','Rap','folder')
  }
  for(const list of lists){
    const card=list.find(row=>!isolated(row))?.id
    for(const row of list) if(!byId.has(row.id)) update(row,card)
  }
  function values(axis){
    const dict=axes.get(axis)
    if(!dict) return []
    if(!sortedValues.has(axis)) sortedValues.set(axis,Array.from(dict.values(),e=>e.value).sort(order.compare))
    return sortedValues.get(axis).slice()
  }
  function evidence(id,axis,value){
    const mask=axes.get(axis)?.get(key(value))?.members.get(byId.get(id))||0
    return ['local','editorial','manual','folder'].filter((_,i)=>mask&(1<<i))
  }
  function view({groupBy,subgroupBy,filters={},exclude={},require={},sort='title',sortGroups,missing=true}={}){
    let ids
    for(const map of [filters,require,exclude]) for(const [axis,choices] of Object.entries(map)){
      const dict=axes.get(axis)
      if(!dict&&map===exclude&&isAxis(axis)) continue
      if(!dict) return []
      const tests=array(choices).map(x=>x===null?n=>!slots.get(n).tags.some(t=>t.axis===axis):dict.get(key(x))?.members)
      if(!ids&&map===filters&&tests.length===1&&typeof tests[0]!=='function'){
        ids=Array.from(tests[0]?.keys()||[])
      }else if(tests.length){
        ids=(ids||[...slots.keys()]).filter(n=>{
          const matches=t=>typeof t==='function'?t(n):t?.has(n)
          return map===require?tests.every(matches):tests.some(matches)===(map===filters)
        })
      }
    }
    function groups(axis,scope,path,sub){
      const buckets=new Map(), flat=!axis||axis==='none'
      if(!flat&&!axes.has(axis)) return []
      function include(tag,n){
        if(!buckets.has(tag)) buckets.set(tag,[])
        buckets.get(tag).push(n)
      }
      // Landing rails already have their complete posting lists. Avoid
      // scanning every source and tag for each axis on every render.
      if(!flat&&!missing&&scope===null){
        for(const tag of axes.get(axis).values()) buckets.set(tag,tag.members.keys())
      }else for(const n of scope??slots.keys()){
        let found=false
        if(!flat) for(const tag of slots.get(n).tags) if(tag.axis===axis){ include(tag,n); found=true }
        if(!found&&(flat||missing)) include(null,n)
      }
      const result=[]
      for(const [tag,members] of buckets){
        const cards=new Map()
        let recent=0, manual=false
        for(const n of members){
          const {row,card,file}=slots.get(n)
          if(tag?.members.get(n)&4) manual=true
          if(!cards.has(card)) cards.set(card,[])
          cards.get(card).push(row)
          if(sortGroups==='recent') recent=Math.max(recent,date(file.importedAt))
        }
        const lists=[...cards.values()]
        const fileSort=sort==='recent'||sort==='resume'
        const target=row=>fileSort?slots.get(byId.get(row.id)).file:row
        lists.sort(([a],[b])=>compare(target(a),target(b),sort)||
          order.compare(a.title||a.name,b.title||b.name)||order.compare(a.id,b.id))
        const branch=[...path,axis||'none',tag?.key??null]
        const value=tag?.value??null
        let children
        result.push({id:JSON.stringify(branch),value,manual,label:flat?'Tous':axis==='anime'&&value==='Oui'?'Animés':axisLabel(axis)+' · '+(value??'À préciser'),lists,recent,
          get children(){ return children??=sub&&sub!=='none'?groups(sub,tag&&scope===null&&!missing?tag.members.keys():members,branch):[] }})
      }
      return result.sort((a,b)=>((sortGroups||sort)==='count'?b.lists.length-a.lists.length:
        sortGroups==='recent'?b.recent-a.recent:0)||order.compare(a.label,b.label))
    }
    return groups(groupBy,ids??null,[],subgroupBy)
  }
  function hasFacet(axis,type){
    for(const entry of axes.get(axis)?.values()||[]){
      for(const n of entry.members.keys()) if(slots.get(n).row.type===type) return true
    }
    return false
  }
  return {values,view,evidence,update,remove,hasFacet,
    get axes(){return Object.fromEntries(Array.from(axes.keys(),axis=>[axis,axisLabel(axis)]))}
  }
}

// Allocation belongs to a single destination. Memberships remain untouched.
export function planPage(candidates,source,files=false){
  const groups=new Map(), reserved=new Set(), sources=new Set()
  for(const candidate of candidates){
    if(!groups.has(candidate.id)) groups.set(candidate.id,{...candidate,streams:[],visible:[]})
    groups.get(candidate.id).streams.push(candidate.items)
  }
  function* members(group){
    for(const stream of group.streams) yield* stream
  }
  const plan=[...groups.values()].sort((a,b)=>a.priority-b.priority)
  const iterators=plan.map(members)
  for(let turn=0;turn<12;turn++){
    for(const [index,group] of plan.entries()){
      const iterator=iterators[index]
      for(let next=iterator.next();!next.done;next=iterator.next()){
        const rows=next.value.filter(r=>!r.removed&&!r.excluded&&source(r))
        if(!rows.length) continue
        const target=files?rows[0].id:displayKey(rows[0])
        if(reserved.has(target)||rows.some(row=>sources.has(row.id))) continue
        reserved.add(target)
        for(const row of rows) sources.add(row.id)
        group.visible.push(rows)
        break
      }
    }
  }
  return plan.filter(group=>group.visible.length)
}
