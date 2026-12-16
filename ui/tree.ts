export type NodeEntry = {
  id:string
  parent:string
  name:string
  copied:boolean
  folder:boolean
  destination?:string
}

export function remoteParent(e:NodeEntry, byId:ReadonlyMap<string,NodeEntry>):string {
  const folder=byId.get(e.parent)
  return folder?.folder && folder.copied && folder.destination===e.destination ? folder.id : ''
}

export function visibleRemote(e:NodeEntry, byId:ReadonlyMap<string,NodeEntry>, parent:string, query:string):boolean {
  if(!e.copied) return false
  const term=query.trim().toLowerCase()
  return term ? e.name.toLowerCase().includes(term) : remoteParent(e,byId)===parent
}
