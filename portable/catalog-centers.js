// A local view over authorized Drive entries. Nothing here is saved or sent to a provider.
import {analyzeSteps} from './catalog-engine.js'
import {displayKey} from './catalog-relations.js'
import {guestCategory} from './guest-selection.js'

const kinds={Images:'image',Musique:'music',Vidéos:'film'}
export async function centerGroups(name,index,known,removed,allowed,current){
  const groups=new Map(), files=new Map(), candidates=[], ignored=new Set(removed.map(row=>row.id))
  const inferred=new Map()
  const kind=kinds[name]
  let start=performance.now()
  const pause=async()=>{
    await new Promise(resolve=>setTimeout(resolve,0))
    start=performance.now()
    return current()
  }
  for(const entry of index.values()){
    if(performance.now()-start>10 && !await pause()) return
    if(!allowed(entry)||entry.pending||entry.temporary||entry.trashed||entry.trash||entry.excluded) continue
    if(entry.folder){
      if(kind!=='image') candidates.push(entry)
    }else if(!ignored.has(entry.id)&&guestCategory(entry)===name){
      files.set(entry.id,entry)
      if(kind!=='image'&&!known.has(entry.id)) candidates.push(entry)
    }
  }
  if(kind!=='image' && candidates.some(e=>!e.folder)){
    for(const batch of analyzeSteps(candidates)){
      if(performance.now()-start>10 && !await pause()) return
      for(const row of batch.rows) inferred.set(row.id,row)
    }
  }
  for(const file of files.values()){
    if(performance.now()-start>10 && !await pause()) return
    const saved=known.get(file.id)
    if(saved?.removed||saved?.excluded) continue
    let row=saved||inferred.get(file.id)
    if(!row||row.type==='unknown'||row.type==='bonus'||kind==='image'){
      const date=new Date(file.modified||file.importedAt)
      row={id:file.id,parent:file.parent,type:kind,group:'drive:'+file.id,
        title:file.name.replace(/\.[^.]+$/,'')||file.name,name:file.name,
        year:kind==='image'&&date.getFullYear()>1970?date.getFullYear():undefined}
    }
    const id=displayKey(row)
    if(!groups.has(id)) groups.set(id,[])
    groups.get(id).push(row)
  }
  return groups
}
