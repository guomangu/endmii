// Only the transport is synthetic. Both tabs share the encrypted Drive and
// origin storage, never the session, queue, or in-memory upload checkpoint.
import {open} from '/engine.js'
import {S3,bounded} from '/s3.js'
import {TransferQueue} from '/transfers.js'

function check(ok,message='Échec du banc de transfert'){
  if(!ok)throw Error(message)
}
check(location.hostname==='127.0.0.1' && location.protocol==='http:' && location.pathname==='/mixed.html')
const config={url:'https://mixed.s3.example.invalid',username:'mixed',region:'eu-west-1',accessKey:'demo',secretKey:'demo'}
const password='Qualification mixte locale'
const path=key=>'/store/'+encodeURIComponent(key)
const local=(url,options)=>fetch(url,{mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store',...options})
S3.prototype.list=async function(prefix='',visit,onPage){
  const response=await local('/store')
  check(response.ok,'Inventaire inaccessible')
  const keys=(await response.json()).filter(key=>key.startsWith(prefix)).sort()
  if(keys.length)onPage?.(keys.length,keys)
  if(!visit)return keys
  for(const key of keys)visit(key)
  return []
}
S3.prototype.get=async function(key,max){
  const response=await local(path(key))
  if(response.status===404)return null
  check(response.ok,'Lecture refusée')
  return bounded(response,max)
}
S3.prototype.put=async function(key,body){
  const response=await local(path(key),{method:'PUT',body,headers:{'If-None-Match':'*'}})
  if(response.status===412)throw Object.assign(Error('Objet existant'),{status:412,code:'exists'})
  check(response.ok,'Écriture refusée')
}

const ref='mixed.v2.reference',checkpoint='mixed.v2.offset'
let session,primary,first,files
const paused=Promise.withResolvers()
const queue=new TransferQueue(job=>{
  if(job.state==='failed')paused.reject(job.error)
  if(primary && job===first && job.state==='running' && job.done>0){
    job.toggle()
    paused.resolve()
  }
})
function selection(){
  const items=Array.from(document.querySelector('#files').files)
  const big=items.find(file=>file.name==='big.bin')
  const rest=items.filter(file=>/^item-\d+\.bin$/.test(file.name)).sort((a,b)=>a.name.localeCompare(b.name))
  check(big && rest.length && rest.length+1===items.length && new Set(items.map(file=>file.name)).size===items.length,'Sélection incorrecte')
  return [big,...rest]
}
function enqueue(batch,resuming=false){
  return queue.enqueue('Import mixte',async control=>{
    const metrics={}
    await session.upload('',batch,undefined,{...control,uploadMetrics:metrics,
      ...(primary?{uploadConcurrency:1}:{})})
    if(resuming)check(metrics.reusedBytes===Number(localStorage.getItem(checkpoint)) && metrics.reusedBytes>0,'Reprise non vérifiée')
    check(metrics.publishedFiles===batch.length,'Publication incomplète')
  })
}
function status(){
  const jobs=queue.jobs
  const fault=jobs.find(job=>job.error || job.warning)
  return {
    bytes:jobs.reduce((n,job)=>n+job.done,0),
    done:jobs.length===2 && jobs.every(job=>job.state==='complete'),
    error:fault?.error?.message || fault?.warning || null,
    paused:first?.state==='paused'
  }
}
globalThis.mix={
  get session(){return session},
  status,
  async init(create){
    check(!session && typeof create==='boolean')
    primary=create
    session=await open(config,password,create?{create:true,version:2}:{reference:localStorage.getItem(ref)})
    check(session.version===2)
    if(create)localStorage.setItem(ref,session.reference)
  },
  async start(){
    check(session && primary && !first)
    files=selection()
    first=enqueue([files[0]])
    await paused.promise
    check(first.done<first.total && !status().error,'Pause impossible')
  },
  async pauseAndAdd(){
    check(primary && status().paused && queue.jobs.length===1)
    const added=enqueue(files.slice(1))
    check(added.state==='queued' && !added.started && !status().error)
    localStorage.setItem(checkpoint,String(first.done))
  },
  async resume(){
    // page.close() can precede the release of the departed tab’s Web Lock.
    const deadline=performance.now()+10000
    while((await navigator.locks.query()).held.some(lock=>lock.name.startsWith("guuu.upload.v1."))){
      check(performance.now()<deadline,"Verrou de transfert non libéré")
      await new Promise(resolve=>setTimeout(resolve,10))
    }
    check(session && !primary && !first && Number(localStorage.getItem(checkpoint))>0)
    files=selection()
    first=enqueue([files[0]],true)
    enqueue(files.slice(1))
  },
  async verify(){
    check(!primary && status().done && !status().error)
    const fresh=await open(config,password,{reference:session.reference,skipIndex:true})
    let bytes=0
    try{
      const entries=fresh.entries
      for(const file of files){
        const matches=entries.filter(item=>item.name===file.name)
        check(matches.length===1 && matches[0].size===file.size,'Fichier absent ou dupliqué')
        let offset=0
        for await(const chunk of fresh.chunks(matches[0].id)){
          const original=new Uint8Array(await file.slice(offset,offset+chunk.length).arrayBuffer())
          check(original.length===chunk.length)
          for(let i=0;i<chunk.length;i++)if(original[i]!==chunk[i])throw Error('Contenu différent')
          offset+=chunk.length
        }
        check(offset===file.size,'Taille incorrecte')
        bytes+=offset
      }
      check(bytes===status().bytes)
      return {files:files.length,bytes}
    }finally{fresh.lock()}
  }
}
