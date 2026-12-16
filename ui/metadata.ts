export type Metadata = Record<string,unknown>
export type Tag = {group:string,key:string,value:string}
export type Criterion = {key:string,value:string}

// Preserve source order and array indexes, including empty containers.
export function flatten(metadata?:Metadata):Tag[]{
  const rows:Tag[]=[]
  function visit(group:string,key:string,data:unknown){
    if(data!==null && typeof data==='object'){
      const fields=Object.entries(data)
      if(fields.length){
        for(const [name,value] of fields){
          const path=Array.isArray(data)?key+'['+name+']':key?key+'.'+name:name
          visit(group,path,value)
        }
        return
      }
      data=Array.isArray(data)?'[]':'{}'
    }
    rows.push({group,key,value:String(data)})
  }
  for(const [group,data] of Object.entries(metadata??{})) visit(group,'',data)
  return rows
}

export function matchesMetadata(metadata:Metadata|undefined, filters:Criterion[]):boolean{
  if(!filters.length) return true
  const rows=flatten(metadata)
  return filters.every(filter=>{
    const key=filter.key.trim().toLowerCase()
    const value=filter.value.trim().toLowerCase()
    return (!key && !value) || rows.some(row=>
      (row.group+'.'+row.key).toLowerCase().includes(key) && row.value.toLowerCase().includes(value))
  })
}
