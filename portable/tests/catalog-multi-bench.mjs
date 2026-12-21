// Run each scale in its own Node process to isolate peak RSS.
import assert from 'node:assert/strict'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

async function benchmark(n){
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const files=new Map(),entries=[],db=createMemoryIndexBackend()
  let cost,view,interrupt,job
  const remote={
    list(prefix){cost.list++;return [...files.keys()].filter(k=>k.startsWith(prefix))},
    get(k){cost.read++;const bytes=files.get(k);cost.down+=bytes.byteLength;return bytes.slice()},
    put(k,b){cost.write++;cost.up+=b.byteLength;files.set(k,b.slice())}
  }
  const session={entries,signal:new AbortController().signal,revision:1,access:'owner',hasEntry:id=>!!entries[id],
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'a',origin:'localhost',prefix:'test'},remote,db)}
  const open=()=>createJob(session,{onError:assert.fail,onChange:data=>{
    view=data
    if(interrupt&&data.progress.status==='running'&&data.progress.processed>0){
      interrupt=false
      job.pause()
    }
  }})
  for(const mode of ['cold','warm','add','stop','restore']){
    if(mode==='cold'||mode==='add'){
      const limit=mode==='cold'?n:n+100
      for(let i=entries.length;i<limit;i++) entries.push({id:String(i),parent:'',name:'Orbite '+i+'.2020.mp4',size:900000000})
      session.revision++
    }
    if(mode==='stop'){entries[0].name='Reprise.2022.mkv';session.revision++}
    cost={list:0,read:0,write:0,up:0,down:0}
    global.gc()
    const start=performance.now()
    job=open()
    await job.load()
    await job.sync({shared:true})
    interrupt=mode==='stop'
    await job.start()
    assert.equal(view.progress.status,mode==='stop'?'paused':'done')
    if(mode!=='stop'){
      await job.sync({shared:true})
      assert.equal(view.rows.length,entries.length)
    }
    console.log(JSON.stringify({n,mode,ms:Math.round(performance.now()-start),peakKiB:process.resourceUsage().maxRSS,
      reused:view.progress.counts?.reused,api:0,...cost}))
    job.close()
    view=job=null
  }
}
if(process.argv.includes('--measure')) await benchmark(Number(process.argv.at(-1)))
