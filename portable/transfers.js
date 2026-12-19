// Les entrées doivent être capturées avant le premier await de l’événement drop.
export function capture(transfer) {
  const items = Array.from(transfer.items || []).filter(item=>item.kind==='file')
  if (!items.length) return Array.from(transfer.files)
  return items.map(item=>item.webkitGetAsEntry?.() || item.getAsFile())
}

// Enumerate first so a mixed drop has one byte total. Files remain lazy handles.
// Audit T2: no arbitrary 10,000-file ceiling; depth limit (64) is enforced separately.
export async function uploadDrop(session, parent, roots, report, control={}) {
  let discovered=0, total=0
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
    if(path.length>=64) throw new RangeError('Profondeur maximale de 64 niveaux dépassée.')
    for(const entry of entries) {
      await check()
      discovered++
      if(discovered===1 || discovered%256===0) report?.('Découverte · '+discovered+' éléments…')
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
    report?.('Inventaire prêt · '+files.length+' fichiers'+(empty.length?' · '+empty.length+' dossiers vides':''))
    control.progress?.(0,total)
    // Keep a single batch identity, even when directory readers split their results.
    await session.upload(parent,files,report,{...control,dropDirectories:empty.map(path=>path.join('/'))})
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

// One sequential queue per open session. Pause uses a shared promise per cycle (Audit A2)
// so every concurrent worker wakes reliably. Cancellation never reports complete (Audit A3).
import {pause} from './s3.js'
function deferred(){
  let resolve
  const promise=new Promise(r=>{resolve=r})
  return {promise,resolve}
}
export class TransferQueue {
  #jobs = new Set()
  #running = false
  #closed = false
  constructor(update,isPlaying=()=>false,onBatchGroup=null) {
    this.isPlaying=isPlaying
    this.update=update
    this.onBatchGroup=onBatchGroup
  }
  get jobs() { return Array.from(this.#jobs) }
  enqueue(label, execute, release, options={}) {
    if(this.#closed){
      try{ release?.() }catch{}
      return
    }
    const controller=new AbortController()
    const {signal}=controller
    const playing=()=>this.isPlaying()
    let pauseCycle=null
    const wakeAll=()=>{
      if(!pauseCycle) return
      const current=pauseCycle
      pauseCycle=null
      current.resolve()
    }
    const notify=job=>{
      try{ this.update(job) }catch{}
    }
    const change=state=>{
      job.state=state
      if(state==='paused') pauseCycle ??= deferred()
      notify(job)
    }
    const job={
      label,kind:options.kind || (label.startsWith('Archive ZIP')?'zip':label.startsWith('Import')?'import':'export'),
      execute,release,done:0,total:0,report:'',summary:null,
      toggle:()=>{
        if(job.state==='paused') {
          change(job.started?'running':'queued')
          wakeAll()
          this.#pump()
        } else if(job.state==='running' || job.state==='queued') change('paused')
      },
      cancel:()=>{
        if(!job.execute || signal.aborted) return
        controller.abort()
        wakeAll()
        if(!job.started) {
          job.execute=null
          const rel=job.release
          job.release=null
          try{ rel?.() }catch{}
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
        onBatchGroup:options.onBatchGroup || this.onBatchGroup || undefined,
        async wait(){
          if(playing()) await pause(120,signal)
          while(job.state==='paused' && !signal.aborted){
            pauseCycle ??= deferred()
            await pauseCycle.promise
          }
          if(signal.aborted) throw new DOMException('Annulé','AbortError')
        },
        warning:message=>{
          job.warning=message
          notify(job)
        },
        progress:(done,total)=>{
          job.done=done
          job.total=total
          notify(job)
        },
        reportSummary:summary=>{
          job.summary=summary
          notify(job)
        }
      }
    }
    this.#jobs.add(job)
    change('queued')
    this.#pump()
    return job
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
        try{ this.update(job) }catch{}
        try {
          const result=await job.execute(job.control,message=>{job.report=message;try{this.update(job)}catch{}})
          if(result && typeof result==='object' && 'sent' in result) job.summary=result
          // Audit A3: never report complete if cancellation was requested.
          job.state=job.control.signal.aborted ? 'cancelled' : 'complete'
        } catch(error) {
          job.state=job.control.signal.aborted?'cancelled':'failed'
          if(job.state==='failed') job.error=error
        } finally {
          job.execute=null
          const rel=job.release
          job.release=null
          try{ rel?.() }catch{}
          if(!this.#closed){
            try{ this.update(job) }catch{}
          }
        }
      }
    } finally { this.#running=false }
  }
}
