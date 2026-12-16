// Les entrées doivent être capturées avant le premier await de l’événement drop.
export function capture(transfer) {
  const items = Array.from(transfer.items || []).filter(item=>item.kind==='file')
  if (!items.length) return Array.from(transfer.files)
  return items.map(item=>item.webkitGetAsEntry?.() || item.getAsFile())
}

export async function uploadDrop(session, parent, roots, report) {
  let total=0
  function active() {
    if (session.locked) throw new DOMException('Compte fermé','AbortError')
  }
  async function visit(entries, folder, depth) {
    active()
    if(depth>64 || (total+=entries.length)>10000) throw new Error('Sélection trop volumineuse.')
    const files=[]
    for(const entry of entries) {
      active()
      if(entry instanceof File) files.push(entry)
      else if(entry?.isFile) files.push(await new Promise((ok,fail)=>entry.file(ok,fail)))
      else if(entry?.isDirectory) {
        const child=await session.mkdir(folder,entry.name)
        const reader=entry.createReader()
        while(true) {
          active()
          const batch=await new Promise((ok,fail)=>reader.readEntries(ok,fail))
          if(!batch.length) break
          await visit(batch,child,depth+1)
        }
      } else throw new Error('Élément inaccessible.')
    }
    active()
    if(files.length) await session.upload(folder,files,report)
  }
  if(!roots.length) throw new Error('La sélection est vide.')
  await visit(roots,parent,1)
}

export function installDrop(zone, enabled, submit) {
  const accepts=e=>Array.from(e.dataTransfer?.types || []).includes('Files')
  document.addEventListener('dragover',e=>{
    if(!accepts(e)) return
    e.preventDefault()
    const ready=enabled() && zone.contains(e.target)
    e.dataTransfer.dropEffect=ready?'copy':'none'
    zone.classList.toggle('receiving',ready)
  })
  document.addEventListener('dragleave',e=>{
    if(!zone.contains(e.relatedTarget)) zone.classList.remove('receiving')
  })
  document.addEventListener('drop',e=>{
    zone.classList.remove('receiving')
    if(!accepts(e)) return
    e.preventDefault()
    if(enabled() && zone.contains(e.target)) submit(capture(e.dataTransfer))
  })
}
