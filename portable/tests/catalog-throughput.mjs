// Encrypted local storage benchmark. No UI, source files, bucket or provider.
import assert from 'node:assert/strict'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

async function measure(n){
  const entries=Array.from({length:n},(_,i)=>({id:String(i),parent:'',name:'Orbite '+i+'.2020.mp4',size:10**14/n}))
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const session={entries,signal:new AbortController().signal,revision:1,access:'owner',hasEntry:id=>!!entries[id],
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'synthetic',origin:'localhost',prefix:'test'},null,db)}
  let view,first
  const job=createJob(session,{onError:assert.fail,onChange:data=>{
    if(data.rows.length) first??=performance.now()
    view=data
  }})
  for(const mode of ['cold','warm','1%']){
    if(mode==='1%'){
      for(let i=0;i<n;i+=100) entries[i].name='Nouvelle '+i+'.2021.mp4'
      session.revision++
    }
    global.gc()
    first=undefined
    const expected=view?.rows.filter(row=>row.signature.startsWith('classified:')&&row.name===entries[row.id].name).length||0
    const start=performance.now()
    await job.start()
    const elapsed=performance.now()-start
    assert.equal(view.progress.status,'done')
    assert.equal(view.rows.length,n)
    const reused=view.progress.counts.reused
    assert.equal(reused,expected)
    let bytes=0
    for(const {active} of db._raw.values()) bytes+=active.cipher.length
    console.log([n,mode,reused,Math.round(first-start),Math.round(elapsed),bytes,process.resourceUsage().maxRSS].join(','))
  }
  job.close()
}
if(global.gc && process.argv.includes('--measure')){
  console.log('files,pass,reused,first_available_ms,total_ms,encrypted_bytes,process_peak_KiB')
  for(const n of [1000,10000,100000,500000]) await measure(n)
}
