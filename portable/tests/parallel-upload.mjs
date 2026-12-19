import test from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open} from '../engine.js'

const PART=4*1024*1024
const config={url:'https://bucket.example.invalid',region:'eu-west-1',username:'alice',accessKey:'AKIA',secretKey:'SECRET'}
const password='mot-de-passe-long-12'

async function setup(t,delayMs=0,failBlock=null){
  const objects=new Map(), storage=new Map()
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,String(v)),
    getItem:k=>storage.get(k)??null,
    removeItem:k=>storage.delete(k)
  }})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  })
  let inFlight=0, peak=0, failedOnce=false
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(onPage && paths.length) onPage(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>'"'+k+'"'))
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>objects.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(path.startsWith('data/')){
      inFlight++
      peak=Math.max(peak,inFlight)
      try{
        if(delayMs) await new Promise(r=>setTimeout(r,delayMs))
        if(failBlock!==null && path.endsWith('/'+failBlock) && !failedOnce){
          failedOnce=true
          throw Object.assign(new Error('Simulated block failure'),{status:400,code:'failed'})
        }
        if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
        objects.set(path,bytes.slice())
        return
      }finally{ inFlight-- }
    }
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    objects.set(path,bytes.slice())
  })
  const session=await open(config,password,{create:true})
  return {session,objects,storage,getPeak:()=>peak,resetPeak:()=>{peak=0}}
}

test('Envoi parallèle borné : gain mesuré contre le mode séquentiel et métriques par bloc',async t=>{
  const blocks=8 // 32 MiB
  const payload=new Uint8Array(blocks*PART)
  for(let i=0;i<blocks;i++) payload[i*PART]=i+1
  const makeFile=name=>({
    name,size:payload.length,lastModified:100,type:'application/octet-stream',
    slice(start,end){ return new Blob([payload.subarray(start,end)]) }
  })

  const env=await setup(t,35)
  // Sequential baseline (35ms per PUT => ~280ms+)
  const seqMetrics={}
  const t0=performance.now()
  await env.session.upload('',[makeFile('seq.bin')],undefined,{sequential:true,uploadMetrics:seqMetrics})
  const seqMs=performance.now()-t0
  assert.equal(env.getPeak(),1)
  assert.equal(seqMetrics.peakInFlight,1)
  assert.equal(seqMetrics.blocks,blocks)
  assert.equal(seqMetrics.confirmedBytes,payload.length)

  // Parallel (concurrency 4 => ~70-120ms, clearly faster than sequential)
  env.resetPeak()
  const parMetrics={}
  const t1=performance.now()
  await env.session.upload('',[makeFile('par.bin')],undefined,{uploadConcurrency:4,uploadMetrics:parMetrics})
  const parMs=performance.now()-t1
  assert.ok(env.getPeak()>=2 && env.getPeak()<=4,`expected peak 2..4, got ${env.getPeak()}`)
  assert.ok(parMetrics.peakInFlight>=2 && parMetrics.peakInFlight<=4)
  assert.equal(parMetrics.blocks,blocks)
  assert.equal(parMetrics.confirmedBytes,payload.length)
  assert.ok(parMs < seqMs*0.75,`expected parallel (${Math.round(parMs)}ms) significantly faster than sequential (${Math.round(seqMs)}ms)`)
})

test('Échec hors ordre : le curseur persistant n’avance que sur le préfixe contigu, reprise intègre',async t=>{
  const blocks=4 // 16 MiB
  const payload=new Uint8Array(blocks*PART)
  for(let i=0;i<blocks;i++){
    payload[i*PART]=i+10
    payload[i*PART+1024]=i+20
  }
  const file={
    name:'video.bin',size:payload.length,lastModified:200,type:'application/octet-stream',
    slice(start,end){ return new Blob([payload.subarray(start,end)]) }
  }
  // Fail block 1 on first attempt while concurrency=4 lets block 0 and block 2 succeed
  const env=await setup(t,15,1)
  await assert.rejects(
    env.session.upload('',[file],undefined,{uploadConcurrency:4,retry:fn=>fn()})
  )
  // File must NOT be published when a block failed
  assert.equal(env.session.entries.length,0)

  // Re-open and resume the same file: must succeed and verify already-uploaded blocks
  const reopened=await open(config,password)
  await reopened.upload('',[file],undefined,{uploadConcurrency:4})
  assert.equal(reopened.entries.length,1)
  const entry=reopened.entries[0]
  assert.equal(entry.name,'video.bin')
  assert.equal(entry.size,payload.length)
  const downloaded=new Uint8Array(await (await reopened.read(entry.id)).arrayBuffer())
  assert.equal(downloaded.length,payload.length)
  for(let i=0;i<blocks;i++){
    assert.equal(downloaded[i*PART],i+10)
    assert.equal(downloaded[i*PART+1024],i+20)
  }
})
