// One transient index per authorized profile snapshot. Revoke via remove()
// or discard on lock. No Drive reads, stored manifests, or global card cache.
export const AXES=Object.freeze({
  type:'Type',genre:'Genre',director:'Réalisation',actor:'Interprétation',
  country:'Pays',originalLanguage:'Langue originale',language:'Langue du fichier',
  year:'Année',decade:'Décennie',saga:'Saga',universe:'Univers',collection:'Collection',
  series:'Série',season:'Saison',arc:'Arc',artist:'Artiste',albumArtist:'Artiste de l’album',
  album:'Album',scene:'Scène',composer:'Composition',author:'Auteur',narrator:'Narration',
  disc:'Disque',folder:'Dossier',resolution:'Résolution',tag:'Étiquette',favorite:'Favoris',
  studio:'Studio',theme:'Thème',edition:'Édition',releaseGroup:'Équipe',codec:'Codec'
})
const order=new Intl.Collator('fr',{numeric:true})
const array=x=>Array.isArray(x)?x:[x]
const clean=x=>typeof x==='string'||Number.isFinite(x)?String(x).normalize('NFC').trim().replace(/\s+/g,' '):''
const key=x=>clean(x).toLowerCase()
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

// Never infer identity from labels. Keep the preferred version when supplied.
export function queue(lists){
  const result=new Map()
  for(const list of lists) for(const row of list){
    const position=row.type==='series'&&(row.absolute!=null||row.episodes?.length)?
      [row.season,row.episodes,row.absolute]:row.type==='music'&&row.track!=null?
      [row.disc??1,row.track,row.title]:row.type==='film'?[row.part]:null
    const target=row.recordingId??row.episodeId??row.workId??(position&&row.group)??row.id
    const id=JSON.stringify([row.type,target,row.edition,position])
    if(!result.has(id)||row.preferred) result.set(id,row)
  }
  return [...result.values()]
}

export function createIndex(lists,source=r=>r){
  const axes=new Map(Object.keys(AXES).map(axis=>[axis,new Map()]))
  const byId=new Map(), slots=new Map()
  let next=0
  function remove(id){
    const n=byId.get(id), item=slots.get(n)
    if(!item) return
    for(const entry of item.tags){
      entry.members.delete(n)
      if(!entry.members.size) axes.get(entry.axis).delete(entry.key)
    }
    byId.delete(id)
    slots.delete(n)
  }
  function update(row,card=slots.get(byId.get(row.id))?.card??row.id){
    remove(row.id)
    const file=source(row)
    if(!file) return
    const n=next++, tags=[], e=row.editorial||{}
    byId.set(row.id,n)
    slots.set(n,{row,card,tags,file})
    function add(axis,values,origin='local'){
      if(values==null) return
      for(const value of array(values)){
        const label=clean(value), k=key(label)
        if(!k||row.exclusions?.[axis]!=null&&array(row.exclusions[axis]).some(x=>key(x)===k)) continue
        const dict=axes.get(axis)
        let entry=dict.get(k)
        if(!entry) dict.set(k,entry={axis,key:k,value:label,members:new Map()})
        const prev=entry.members.get(n)
        if(!prev) tags.push(entry)
        entry.members.set(n,(prev||0)|({local:1,editorial:2,manual:4,folder:8})[origin])
      }
    }
    for(const axis of axes.keys()){
      if(!['folder','type','favorite'].includes(axis)) add(axis,row[axis])
      add(axis,row.tags?.[axis],'manual')
    }
    add('type',Object.hasOwn(titles,row.type)?titles[row.type]:row.type)
    if(file.favorite===true||row.favorite===true) add('favorite','Oui')
    else if(Array.isArray(row.favorite)) add('favorite',row.favorite)
    if(row.type==='series') add('series',row.title)
    add('genre',row.genres)
    add('artist',row.artists)
    add('resolution',row.quality)
    add('language',row.lang)
    const year=row.year||e.year
    if(year) add('decade',Math.floor(year/10)*10)
    for(const [field,axis] of Object.entries({
      genres:'genre',countries:'country',country:'country',languages:'originalLanguage',
      language:'originalLanguage',sagas:'saga',saga:'saga',artists:'artist',directors:'director',
      year:'year',universes:'universe',universe:'universe',studios:'studio'
    })) add(axis,e[field],'editorial')
    if(!e.artists) add('artist',e.artist,'editorial')
    for(const p of e.cast||[]) add(p.role==='Réalisation'?'director':p.role==='Artiste'?'artist':'actor',p.name,'editorial')
    for(const {value} of row.indications||[]){
      if(/^(?:4k|2160p|3840x2160)$/i.test(value)) add('resolution','4K')
      else if(/^\d{3,4}(?:[ip]|x\d+)$/i.test(value)) add('resolution',value)
      else if(/^(?:hevc|[xh]26[45]|av1|flac|dts)$/i.test(value)) add('codec',value)
    }
    const parent=row.parent||file.parent
    const folder=row.folderName||(parent?source({id:parent})?.name:null)
    add('folder',folder,'folder')
    if(row.type==='music'&&/^rap$/i.test(folder)) add('genre','Rap','folder')
  }
  for(const list of lists){
    const card=list[0]?.id
    for(const row of list) if(!byId.has(row.id)) update(row,card)
  }
  const values=axis=>Array.from(axes.get(axis)?.values()||[],e=>e.value).sort(order.compare)
  function evidence(id,axis,value){
    const mask=axes.get(axis)?.get(key(value))?.members.get(byId.get(id))||0
    return ['local','editorial','manual','folder'].filter((_,i)=>mask&(1<<i))
  }
  function view({groupBy,subgroupBy,filters={},exclude={},sort='title',sortGroups,missing=true}={}){
    let ids
    for(const map of [filters,exclude]) for(const [axis,choices] of Object.entries(map)){
      const dict=axes.get(axis)
      if(!dict) return []
      const tests=array(choices).map(x=>x===null?n=>!slots.get(n).tags.some(t=>t.axis===axis):dict.get(key(x))?.members)
      if(!ids&&map===filters&&tests.length===1&&typeof tests[0]!=='function'){
        ids=Array.from(tests[0]?.keys()||[])
      }else if(tests.length){
        ids=(ids||[...slots.keys()]).filter(n=>tests.some(t=>typeof t==='function'?t(n):t?.has(n))===(map===filters))
      }
    }
    function groups(axis,scope,path,sub){
      const buckets=new Map(), flat=!axis||axis==='none'
      if(!flat&&!axes.has(axis)) return []
      function include(tag,n){
        if(!buckets.has(tag)) buckets.set(tag,[])
        buckets.get(tag).push(n)
      }
      for(const n of scope){
        let found=false
        if(!flat) for(const tag of slots.get(n).tags) if(tag.axis===axis){ include(tag,n); found=true }
        if(!found&&(flat||missing)) include(null,n)
      }
      const result=[]
      for(const [tag,members] of buckets){
        const cards=new Map()
        let recent=0
        for(const n of members){
          const {row,card,file}=slots.get(n)
          if(!cards.has(card)) cards.set(card,[])
          cards.get(card).push(row)
          if(sortGroups==='recent') recent=Math.max(recent,date(file.importedAt))
        }
        const lists=[...cards.values()]
        lists.sort(([a],[b])=>compare(...(['recent','resume'].includes(sort)?
          [slots.get(byId.get(a.id)).file,slots.get(byId.get(b.id)).file]:[a,b]),sort)||
          order.compare(a.title||a.name,b.title||b.name)||order.compare(a.id,b.id))
        const branch=[...path,axis||'none',tag?.key??null]
        const value=tag?.value??null
        let children
        result.push({id:JSON.stringify(branch),value,label:flat?'Tous':AXES[axis]+' · '+(value??'À préciser'),lists,recent,
          get children(){ return children??=sub&&sub!=='none'?groups(sub,members,branch):[] }})
      }
      return result.sort((a,b)=>((sortGroups||sort)==='count'?b.lists.length-a.lists.length:
        sortGroups==='recent'?b.recent-a.recent:0)||order.compare(a.label,b.label))
    }
    return groups(groupBy,ids||slots.keys(),[],subgroupBy)
  }
  return {values,view,evidence,update,remove}
}
