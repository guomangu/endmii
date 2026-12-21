// A local view over authorized Drive entries. Nothing here is saved or sent to a provider.
import {analyzeSteps} from './catalog-engine.js'
import {displayKey,resolveWorks} from './catalog-relations.js'
import {guestCategory} from './guest-selection.js'

const kinds={Images:'image',Musique:'unknown',Vidéos:'unknown'}
function protectedRow(row){
  return row.type==='bonus'||row.manual||row.pinned||row.separated||row.veto||row.editorial||row.edition||row.conflicts?.length||
    row.rejectedGroups?.length||row.relations?.length||row.tags||row.exclusions||row.artistEditorial||row.saga||row.collection
}
export async function centerGroups(name,index,known,removed,allowed,current){
  const groups=new Map(), files=new Map(), candidates=[], ignored=new Set(removed.map(row=>row.id))
  const inferred=new Map(), rows=[]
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
      const saved=known.get(entry.id)
      if(saved?.removed||saved?.excluded) continue
      files.set(entry.id,entry)
      if(kind!=='image') candidates.push(entry)
    }
  }
  if(kind!=='image' && candidates.some(e=>!e.folder)){
    for(const batch of analyzeSteps(candidates,null,100,known)){
      if(performance.now()-start>10 && !await pause()) return
      for(const row of batch.rows) inferred.set(row.id,row)
    }
  }
  for(const file of files.values()){
    if(performance.now()-start>10 && !await pause()) return
    const saved=known.get(file.id)
    if(saved?.removed||saved?.excluded) continue
    const fresh=inferred.get(file.id)
    let row=saved||fresh
    if(saved&&fresh&&!protectedRow(saved)&&(saved.signature||saved.type==='unknown'&&fresh.type!=='unknown')){
      row={...fresh,watched:saved.watched,favorite:saved.favorite}
    }
    if(!saved && row?.type==='unknown') row={...row,category:name,analysisState:'Non analysé'}
    if(!row||kind==='image'){
      const date=new Date(file.modified||file.importedAt)
      row={id:file.id,parent:file.parent,type:kind,category:name,group:'drive:'+file.id,
        title:file.name.replace(/\.[^.]+$/,'')||file.name,name:file.name,
        ...(kind==='unknown'?{review:true,reason:'Non analysé'}:{}),
        year:kind==='image'&&date.getFullYear()>1970?date.getFullYear():undefined}
    }
    rows.push(row)
  }
  const folderById=id=>{
    const folder=index.get(id)
    if(folder?.folder&&allowed(folder)&&!folder.trash&&!folder.trashed&&!folder.pending&&!folder.temporary&&!folder.excluded) return folder
  }
  for(const row of resolveWorks(rows,folderById).values()){
    const id=displayKey(row)
    if(!groups.has(id)) groups.set(id,[])
    groups.get(id).push(row)
  }
  return groups
}
