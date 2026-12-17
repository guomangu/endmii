const names=new Intl.Collator('fr',{numeric:true})
export function defaultSort(section) {
  if(section==='Récents') return 'modified-desc'
  if(['Historique','Reprendre','Vidéos','Musique','Images','Documents','Autres'].includes(section)) return 'played-desc'
  return 'name-asc'
}

export function compareEntries(sort,history) {
  const [field,direction]=sort.split('-')
  const sign=direction==='asc'?1:-1
  const extension=e=>e.name.slice(e.name.lastIndexOf('.')+1).toLowerCase()
  return (a,b)=>{
    if(!!a.folder!==!!b.folder) return a.folder?-1:1
    let difference=0
    if(field==='played'){
      // Never opened items come last even with oldest first.
      if(history.has(a.id)!==history.has(b.id)) return history.has(a.id)?-1:1
      if(history.has(a.id)) difference=history.get(a.id)-history.get(b.id)
      else difference=b.modified-a.modified
      if(!history.has(a.id)) return difference||names.compare(a.name,b.name)
    }else if(field==='name') difference=names.compare(a.name,b.name)
    else if(field==='type'&&!a.folder) difference=names.compare(extension(a),extension(b))
    else if(field==='modified'||field==='size') difference=a[field]-b[field]
    return sign*difference||names.compare(a.name,b.name)||a.id.localeCompare(b.id)
  }
}

// Projection objects are replaced on journal changes and discarded on lock.
const searchText=new WeakMap()
export const normalizeSearch=value=>String(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
export function matchesSearch(entry,query){
  let text=searchText.get(entry)
  if(text===undefined){
    text=normalizeSearch([entry.name,...(entry.tags||[])].join(' '))
    searchText.set(entry,text)
  }
  return text.includes(query)
}
