// Les entrées doivent être capturées avant le premier await de l’événement drop.
export function capture(transfer) {
  const items = Array.from(transfer.items || []).filter(item=>item.kind==='file')
  if (!items.length) return Array.from(transfer.files)
  return items.map(item=>item.webkitGetAsEntry?.() || item.getAsFile())
}

// Enumerate first so a mixed drop has one byte total. Files remain lazy handles.
export async function uploadDrop(session, parent, roots, report, control={}) {
  let count=0, total=0
  const files=[], empty=[]
  function active() {
    if (session.locked || control.signal?.aborted) throw new DOMException('Compte fermé','AbortError')
  }
  async function check() {
    active()
    await control.wait?.()
    active()
  }
  async function visit(entries, path) {
    await check()
    if(path.length>=64 || (count+=entries.length)>10000) throw new RangeError('Sélection trop volumineuse.')
    for(const entry of entries) {
      await check()
      if(entry?.isDirectory) {
        const child=[...path,entry.name]
        const reader=entry.createReader()
        let found=false
        while(true) {
          await check()
          const batch=await new Promise((ok,fail)=>reader.readEntries(ok,fail))
          if(!batch.length) break
          found=true
          await visit(batch,child)
        }
        if(!found) empty.push(child)
      } else {
        const file=entry instanceof File ? entry : entry?.isFile ?
          await new Promise((ok,fail)=>entry.file(ok,fail)) : null
        if (!file) throw new Error('Élément inaccessible.')
        if (file.size>2*1024**4) throw new RangeError('Un fichier dépasse 2 Tio.')
        total+=file.size
        if(!Number.isSafeInteger(total)) throw new RangeError('Réduisez la taille du lot.')
        if(path.length) {
          const wrapped=new File([file],file.name,{type:file.type,lastModified:file.lastModified})
          Object.defineProperty(wrapped,'webkitRelativePath',{value:[...path,file.name].join('/')})
          files.push(wrapped)
        } else files.push(file)
      }
    }
  }
  try {
    if(!roots.length) throw new Error('La sélection est vide.')
    await visit(roots,[])
    await check()
    control.progress?.(0,total)
    // Keep a single batch identity, even when directory readers split their results.
    if(files.length) await session.upload(parent,files,report,control)
    await check()
    if(!empty.length) return
    // Empty leaves have no File. Reuse ancestors materialized by the upload.
    const folders=new Map()
    for(const item of session.entries) {
      if(item.folder) folders.set(item.parent+'/'+item.name,item.id)
    }
    for(const path of empty) {
      let folder=parent
      for(const name of path) {
        await check()
        const key=folder+'/'+name
        if(!folders.has(key)) folders.set(key,await session.mkdir(folder,name))
        folder=folders.get(key)
      }
    }
    active()
  } catch(error) {
    active()
    throw error
  }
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
import {pause} from './s3.js'
export class TransferQueue {
  #jobs = new Set()
  #running = false
  #closed = false
  constructor(update,isPlaying=()=>false) { this.isPlaying=isPlaying; this.update=update }
  get jobs() { return Array.from(this.#jobs) }
  enqueue(label, execute, release) {
    if(this.#closed) return release?.()
    const controller=new AbortController()
    const {signal}=controller
    const playing=()=>this.isPlaying()
    let wake
    const change=state=>{
      job.state=state
      this.update(job)
    }
    const job={
      label,execute,release,done:0,total:0,report:'',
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
        if(!job.started) {
          job.execute=null
          job.release?.()
          job.release=null
        }
        change(job.started?'cancelling':'cancelled')
        this.#pump()
      },
      dismiss:()=>{
        if(job.execute) return
        this.#jobs.delete(job)
        change('removed')
      },
      control:{
        signal,playing,
        async wait(){
          if(playing()) await pause(120,signal)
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
        job.release?.()
        job.release=null
        if(!this.#closed) this.update(job)
      }
    } finally { this.#running=false }
  }
}
