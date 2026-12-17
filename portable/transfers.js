// Les entrées doivent être capturées avant le premier await de l’événement drop.
export function capture(transfer) {
  const items = Array.from(transfer.items || []).filter(item=>item.kind==='file')
  if (!items.length) return Array.from(transfer.files)
  return items.map(item=>item.webkitGetAsEntry?.() || item.getAsFile())
}

// Enumerate first so a mixed drop has one byte total. Files remain lazy handles.
export async function uploadDrop(session, parent, roots, report, control={}) {
  let count=0, total=0, done=0
  async function check() {
    await control.wait?.()
    if (session.locked || control.signal?.aborted) throw new DOMException('Compte fermé','AbortError')
  }
  async function visit(entries, tree, depth) {
    await check()
    if(depth>64 || (count+=entries.length)>10000) throw new RangeError('Sélection trop volumineuse.')
    for(const entry of entries) {
      await check()
      if(entry?.isDirectory) {
        const child={name:entry.name,files:[],folders:[]}
        tree.folders.push(child)
        const reader=entry.createReader()
        while(true) {
          await check()
          const batch=await new Promise((ok,fail)=>reader.readEntries(ok,fail))
          if(!batch.length) break
          await visit(batch,child,depth+1)
        }
      } else {
        const file=entry instanceof File ? entry : entry?.isFile ?
          await new Promise((ok,fail)=>entry.file(ok,fail)) : null
        if (!file) throw new Error('Élément inaccessible.')
        if (file.size>2*1024**4) throw new RangeError('Un fichier dépasse 2 Tio.')
        tree.files.push(file)
        total+=file.size
      }
    }
  }
  async function send(tree, folder) {
    for(const child of tree.folders) {
      await check()
      await send(child,await session.mkdir(folder,child.name))
    }
    await check()
    if(tree.files.length) {
      await session.upload(folder,tree.files,report,{
        ...control,progress:value=>control.progress?.(done+value,total)
      })
      done+=tree.files.reduce((sum,file)=>sum+file.size,0)
      control.progress?.(done,total)
    }
  }
  if(!roots.length) throw new Error('La sélection est vide.')
  const tree={files:[],folders:[]}
  await visit(roots,tree,1)
  control.progress?.(0,total)
  await send(tree,parent)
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

// One sequential queue per open session. Pause is cooperative at block boundaries.
export class TransferQueue {
  #jobs = new Set()
  #running = false
  #closed = false
  constructor(update) { this.update=update }
  get jobs() { return Array.from(this.#jobs) }
  enqueue(label, execute) {
    if(this.#closed) return
    const controller=new AbortController()
    const {signal}=controller
    let wake
    const change=state=>{
      job.state=state
      this.update(job)
    }
    const job={
      label,execute,done:0,total:0,report:'',
      toggle:()=>{
        if(job.state==='paused') {
          change(job.started?'running':'queued')
          wake?.()
          this.#pump()
        } else if(job.state==='running' || job.state==='queued') change('paused')
      },
      cancel:()=>{
        if(!job.execute || signal.aborted) return
        controller.abort()
        wake?.()
        if(!job.started) job.execute=null
        change(job.started?'cancelling':'cancelled')
        this.#pump()
      },
      dismiss:()=>{
        if(job.execute) return
        this.#jobs.delete(job)
        change('removed')
      },
      control:{
        signal,
        async wait(){
          while(job.state==='paused' && !signal.aborted) await new Promise(resolve=>{wake=resolve})
          if(signal.aborted) throw new DOMException('Annulé','AbortError')
        },
        warning:message=>{
          job.warning=message
          this.update(job)
        },
        progress:(done,total)=>{
          job.done=done
          job.total=total
          this.update(job)
        }
      }
    }
    this.#jobs.add(job)
    change('queued')
    this.#pump()
  }
  close(){
    this.#closed=true
    for(const job of this.#jobs) job.cancel()
    this.#jobs.clear()
  }
  async #pump(){
    if(this.#running || this.#closed) return
    this.#running=true
    try {
      while(!this.#closed){
        const job=this.jobs.find(item=>item.state==='queued')
        if(!job) return
        job.started=true
        job.state='running'
        this.update(job)
        try {
          await job.execute(job.control,message=>{job.report=message;this.update(job)})
          job.state='complete'
        } catch(error) {
          job.state=job.control.signal.aborted?'cancelled':'failed'
          if(job.state==='failed') job.error=error
        }
        job.execute=null
        if(!this.#closed) this.update(job)
      }
    } finally { this.#running=false }
  }
}
