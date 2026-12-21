// Count the same local identities as the library, independently of provider eligibility.
import {displayKey} from './catalog-relations.js'

export function workKey(row){
  if(row.removed||row.excluded||row.type==='unknown'||row.type==='bonus') return
  const isolated=row.separated||row.veto||row.rejectedGroups?.includes(row.group)
  return JSON.stringify([row.type,isolated?row.id:displayKey(row)])
}

export function scanSummary(rows,index,roots,allowed,breakdown=false){
  const selected=new Set(roots||[])
  const all=!roots||selected.has('')
  const works=new Set(), series=new Set(), folders=new Map(), branches=new Map()
  const valid=file=>file&&allowed(file)&&!file.trashed&&!file.trash&&!file.pending&&!file.excluded&&!file.temporary
  const root=selected.size===1?[...selected][0]:null
  if(breakdown&&root&&valid(index.get(root))){
    for(const file of index.values()) if(file.folder&&file.parent===root&&valid(file))
      folders.set(file.id,{name:file.name,works:new Map(),files:0,unknown:0,bonus:0})
  }
  function branch(file){
    if(all||selected.has(file.id)) return true
    let id=file.parent
    const path=[]
    let result=false
    while(id&&path.length<256){
      if(branches.has(id)){result=branches.get(id);break}
      const parent=index.get(id)
      if(!valid(parent)||!parent.folder) break
      if(selected.has(id)){result=path.at(-1)||true;break}
      path.push(id)
      id=parent.parent
    }
    for(const node of path) branches.set(node,result)
    return result
  }
  let unknown=0,bonus=0,files=0
  for(const row of rows){
    if(row.removed||row.excluded) continue
    const file=index.get(row.id)
    if(!valid(file)) continue
    const dir=branch(file)
    if(!dir) continue
    const part=folders.get(dir)
    files++
    if(part) part.files++
    const key=workKey(row)
    if(key){
      works.add(key)
      if(row.type==='series') series.add(key)
      if(part) part.works.set(key,row.album||row.title||file.name)
    }else if(row.type==='bonus'){
      bonus++
      if(part) part.bonus++
    }else{
      unknown++
      if(part) part.unknown++
    }
  }
  return {works:works.size,series:series.size,files,unknown,bonus,folders}
}
