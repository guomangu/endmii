import test from 'node:test'
import assert from 'node:assert/strict'
import {createJob} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {automaticIdentity} from '../catalog-batch.js'
import {projectEditorial,seriesDetails} from '../catalog-editorial.js'
import {artworkView} from '../catalog-art.js'

// Reproduction RC38 avec cache et coffre en mémoire.
test('Horizon — second passage stable puis ajout de la source E02',async t=>{
  const db=createMemoryIndexBackend(),key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const files=[{id:'d',name:'Séries',parent:'',folder:true}]
  const add=n=>files.push({id:String(n),name:'Horizon.S01E0'+n+'.mkv',parent:'d'})
  add(1)
  const session={access:'owner',revision:1,signal:new AbortController().signal,entries:files,hasEntry:id=>files.some(f=>f.id===id),
   openMediaCatalog:()=>createCatalog(session,key,{profileId:'audit',prefix:'a',origin:'local'},null,db)}
  let view
  const job=createJob(session,{onChange:v=>view=v,onError:e=>{throw e}})
  t.after(()=>job.close())
  async function scan(){
   await job.start(['d'])
   assert.equal(view.progress.status,'done')
  }
  await scan()
  assert.equal(view.rows.length,1)
  await scan()
  assert.equal(view.progress.counts.reused,1)
  add(2);session.revision++
  await scan()
  assert.equal(view.rows.length,2)
  await scan()
  assert.equal(view.progress.counts.reused,2)
  assert.deepEqual(view.rows.map(row=>row.id).sort(),['1','2'])
})

test('Horizon — enrichissement partiel et séparation des images de fichier et de série',async t=>{
  const a={id:'1',type:'series',group:'g',title:'Horizon',year:2011,season:1,episodes:[1]}
  const b={...a,id:'2',episodes:[2]}
  const item={provider:'TVmaze',id:123,name:'Horizon',year:2011,automatic:true,schema:3,
    coverage:'partial',poster:'example.jpg',episodes:[{season:1,number:1,title:'Pilot'}]}
  const [x,y]=projectEditorial([a,b],item)
  assert.ok(automaticIdentity(y))
  assert.equal(y.editorial.episodes.length,0)
  const [updated]=projectEditorial([x],{...item,episodes:[]})
  assert.equal(updated.editorial.episodes[0].title,'Pilot')
  const medium='https://static.tvmaze.com/uploads/images/medium_landscape/1/12.jpg'
  const details=seriesDetails({id:123,name:'Horizon',_embedded:{
    episodes:[{id:12,season:1,number:1,image:{medium}}]}})
  assert.equal(details.episodes[0].image,medium)

  let reads=0
  const session={signal:new AbortController().signal,hasEntry:()=>true,
    openCatalogArt:async()=>({read:async()=>{reads++;return new Blob(['poster'])}})}
  const original=globalThis.Image
  globalThis.Image=class {style={};async decode(){}}
  t.after(()=>{if(original===undefined) delete globalThis.Image;else globalThis.Image=original})
  const art=artworkView(session,undefined,row=>row.id==='1'?async()=>new Blob(['miniature']):undefined)
  t.after(()=>art.clear())
  const card=()=>({tagName:'B',isConnected:true,prepend(img){this.url=img.src}})
  const work=card(),first=card(),second=card()
  art.show(work,x,'work')
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(work.url)
  assert.equal(reads,1)
  art.show(first,x,'source')
  art.show(second,y,'source')
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(first.url)
  assert.notEqual(first.url,work.url)
  assert.equal(second.url,undefined)
  assert.equal(reads,1)
})
