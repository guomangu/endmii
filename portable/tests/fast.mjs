// Exécuter dans un processus Node dédié. Aucun accès réseau ou stockage réel.
import assert from 'node:assert/strict'
import {open,accountId} from '../engine.js'
import {createKeys,seal,randomId,sha256} from '../crypto.js'
import {S3} from '../s3.js'

const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:randomId()}
const password=randomId(),prefix='guuu-portable-v1/'+await accountId(config)+'/'
const objects=new Map(),tags=new Map()
let requests=0,bytes=0
globalThis.fetch=async()=>assert.fail('Réseau interdit')
S3.prototype.list=async (base,visit,onPage)=>{
  requests++
  const paths=[...objects.keys()].filter(k=>k.startsWith(base)).sort()
  onPage?.(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>tags.get(k)))
  return paths
}
S3.prototype.get=async path=>{
  requests++
  const data=objects.get(path)
  bytes+=data?.length??0
  return data?.slice()
}
S3.prototype.put=async(path,data)=>{
  assert.ok(!objects.has(path))
  objects.set(path,data.slice())
  tags.set(path,await sha256(data))
}
const snapshot=s=>({view:s.view(),trash:s.trash,access:s.access,revision:s.revision})
async function prepare(count,size){
  objects.clear()
  tags.clear()
  const {key,envelope}=await createKeys(password,prefix)
  const put=S3.prototype.put
  await put('account.key',envelope)
  async function add(parent,name,folder){
    const id=randomId(),path='journal/'+id
    const event={v:1,op:'add',clock:objects.size,id,parent,name,folder,modified:123,
      size:folder?0:size,type:folder?'':'application/octet-stream',secret:folder?'':randomId()}
    await put(path,await seal(key,new TextEncoder().encode(JSON.stringify(event)),prefix+path))
    return id
  }
  const parent=await add('','Fichiers',true)
  for(let i=0;i<count;i++) await add(parent,'Objet '+i,false)
  const removed=await add('','Retiré',true)
  const writer=await open(config,password,{skipIndex:true})
  await writer.trashEntries([removed],()=>true)
  await writer.buildJournalIndex()
  writer.lock()
  const full=await open(config,password,{skipIndex:true})
  const reference=snapshot(full)
  assert.ok(reference.trash.length)
  assert.equal(reference.view.entries.length,count+1)
  full.lock()
  return reference
}
function summary(rows){
  const out={}
  for(const name of Object.keys(rows[0]??{})){
    const a=rows.map(r=>r[name]).sort((a,b)=>a-b)
    const mid=Math.floor(a.length/2)
    out[name]=[(a[mid]+a[Math.floor((a.length-1)/2)])/2,a[Math.ceil(a.length*.95)-1]]
  }
  return out
}
Object.defineProperty(S3.prototype,'syntheticUniformIndex',{value:true,configurable:true})
process.on('exit',()=>{delete S3.prototype.syntheticUniformIndex})
let failures=0
for(const [count,size] of [[5,512],[500,512],[4,4_000_000_000]]){
  const reference=await prepare(count,size)
  const results=[[],[],[],[]]
  for(let i=0;i<20;i++) for(const mode of [i%2,1-i%2]){
    let session,first,stats
    try{
      requests=bytes=0
      const start=performance.now()
      session=await open(config,password,{skipIndex:!mode,onDiagnostics:m=>stats=m,
        onFolder:()=>{first??=Math.round(performance.now()-start)}})
      const synced=Math.round(performance.now()-start)
      session.folderView()
      const complete=Math.round(performance.now()-start)
      assert.equal(session.indexedEvents,mode?reference.revision:0)
      assert.deepEqual(snapshot(session),reference)
      assert.ok(Number.isFinite(first))
      results[mode].push({account:stats.accountMs,key:stats.keyReadyMs-stats.accountMs,first,synced,complete,requests,bytes})
      requests=bytes=0
      const warm=performance.now()
      await session.refresh()
      session.folderView()
      const elapsed=Math.round(performance.now()-warm)
      assert.deepEqual(snapshot(session),reference)
      results[mode+2].push({elapsed,requests,bytes})
    }catch(error){
      failures++
      console.error({count,i,mode,error:error.name,line:error.stack.split('\n').find(l=>l.includes('fast.mjs:'))})
      if(failures>=3) throw Error('Banc interrompu')
    }finally{session?.lock()}
  }
  results.forEach((rows,mode)=>console.log(JSON.stringify({count,size,mode,errors:20-rows.length,maxRSS:process.resourceUsage().maxRSS,metrics:summary(rows)})))
}
if(failures) process.exitCode=1
