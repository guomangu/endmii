// G19. Count encrypted bytes, excluding the backing store's own record overhead.
import assert from 'node:assert/strict'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

const entries=Array.from({length:100000},(_,i)=>({id:String(i),parent:'',name:'Orbite '+i+'.2020.mp4',size:1e9}))
const db=createMemoryIndexBackend()
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const session={entries,signal:new AbortController().signal,revision:1,access:'owner',hasEntry:id=>!!entries[id],
  openMediaCatalog:()=>createCatalog(session,key,{profileId:'synthetic',origin:'localhost',prefix:'test'},null,db)}
let view
const job=createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
const bytes=()=>[...db._raw.values()].reduce((n,r)=>n+r.active.cipher.length,0)
for(const pass of ['cold','warm','delta']){
  if(pass==='delta'){
    for(let i=0;i<entries.length;i+=100) entries[i].name='Nouvelle '+i+'.2021.mp4'
    session.revision++
  }
  const expected=view?.rows.filter(row=>row.signature.startsWith('classified:')&&row.name===entries[row.id].name).length||0
  const start=performance.now()
  await job.start()
  assert.equal(view.progress.status,'done')
  assert.equal(view.rows.length,entries.length)
  assert.equal(view.progress.counts.reused,expected)
  console.log(pass,{ms:Math.round(performance.now()-start),reused:expected,bytes:bytes()})
}
const before=bytes(), records=db._raw.size
const savedViews=Array.from({length:100},(_,i)=>({title:'Sélection '+i,organization:{groupBy:'genre',filters:{year:[1900+i]}}}))
await job.save([],{savedViews})
assert.equal(records,db._raw.size)
const added=bytes()-before
assert.ok(added>0 && added<32000)
console.log({added,records,peakKiB:process.resourceUsage().maxRSS})
job.close()
const catalog=await session.openMediaCatalog()
const data=await catalog.load({onPage:()=>{}})
assert.deepEqual(data.state.savedViews,savedViews)
catalog.close()
