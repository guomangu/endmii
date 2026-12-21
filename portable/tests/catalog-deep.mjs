import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,analyzeSteps} from '../catalog-engine.js'
import {projectPage} from '../catalog-page.js'
import {deepFiles} from './deep-fixture.mjs'
import {createJob,legacySource} from '../catalog-job.js'
import {createCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'

test('Coffret mixte dans les deux ordres, OVA autonome et série distincte',()=>{
  for(const files of [deepFiles(),deepFiles().reverse()]){
    const {rows}=analyze(files,['pack'])
    assert.equal(rows.length,5)
    for(const row of rows) assert.equal(row.sagaHint?.anchor,'pack',row.id)
    const ova=rows.find(row=>row.id==='ova')
    assert.equal(ova.type,'film')
    assert.match(ova.title,/the laughing man/i)
    assert.equal(Number(ova.year),2005)
    assert.equal(new Set(rows.map(r=>r.group)).size,3)
    assert.equal(rows.filter(row=>row.type==='series').length,3)
  }
})
test('Le scan du seul sous-dossier ne révèle pas le coffret parent',()=>{
  const {rows}=analyze(deepFiles(),['sac'])
  assert.equal(rows.length,4)
  assert.ok(rows.every(row=>row.sagaHint?.anchor!=='pack'))
})

test('Films datés du coffret mixte sans faux épisode ni reclassement des bandes-annonces',()=>{
  const files=deepFiles().filter(row=>row.folder)
  const films=[
    ['Ghost in the Shell - Innocence',2004],
    ['Ghost in the Shell',1995],
    ['Ghost in the Shell Arise - Border 1 - Ghost Pain',2013]
  ]
  for(const [title,year] of films){
    for(const suffix of ['',' - Trailer']){
      files.push({id:String(year)+suffix,parent:'films',name:title+suffix+' ('+year+' - 720p dual audio).mkv'})
    }
  }
  const {rows}=analyze(files,['pack'])
  const works=rows.filter(row=>row.type==='film')
  assert.equal(works.length,3)
  assert.equal(new Set(works.map(row=>row.group)).size,3)
  assert.ok(!rows.some(row=>row.type==='series'))
  for(const [title,year] of films){
    const row=works.find(row=>row.id===String(year))
    assert.equal(row?.sagaHint?.anchor,'pack',title)
    assert.equal(Number(row.year),year)
    assert.ok(!row.episodes?.length&&row.absolute==null)
    assert.ok(!rows.find(row=>row.id===year+' - Trailer')?.sagaHint)
  }
})

test('RC46 · sortie des bonus sans perdre la reprise, les mesures ni une décision manuelle',async()=>{
  const db=createMemoryIndexBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const entries=deepFiles(),file=entries.find(e=>e.id==='ova')
  const session={access:'owner',revision:1,entries,signal:new AbortController().signal,
    hasEntry:id=>entries.some(e=>e.id===id),
    openMediaCatalog:()=>createCatalog(session,key,{profileId:'device',prefix:'a',origin:'local'},null,db)}
  const technical={version:1,width:1280,height:720,audio:['jpn'],subtitles:['fra']}
  const previous={...file,type:'bonus',title:'Avant',signature:'classified:[20,1]',resume:2367,technical}
  assert.ok(legacySource(previous))
  const store=await session.openMediaCatalog()
  await store.save([previous,{...entries.find(e=>e.id==='film'),type:'film',title:'Titre choisi',manual:true,signature:'classified:[20,1]'}],{})
  store.close()
  let view
  const job=createJob(session,{onError:assert.fail,onChange:data=>{view=data}})
  await job.start(['pack'])
  const ova=view.rows.find(r=>r.id==='ova')
  assert.deepEqual([ova.type,ova.year,ova.resume,ova.sagaHint?.anchor],['film',2005,2367,'pack'])
  assert.deepEqual(ova.technical,technical)
  assert.ok(!legacySource(ova))
  assert.equal(view.rows.find(r=>r.id==='film').title,'Titre choisi')
  await job.start(['pack'])
  assert.equal(view.progress.counts.reused,5)
  job.close()
})

for(const depth of [0,1,3,9,24,48]) test('Coffret de 4 films, 2 séries et 4 OVA · profondeur '+depth,()=>{
  const entries=deepFiles().filter(e=>['drive','anime','pack'].includes(e.id))
  let parent='pack'
  for(let i=0;i<depth;i++){
    const id='n'+i
    entries.push({name:'Étage '+i,id,parent,folder:true})
    parent=id
  }
  const video=(name,p=parent)=>entries.push({name,id:'f'+entries.length,parent:p})
  for(let i=0;i<4;i++){
    video('Ghost in the Shell - Movie '+(i+1)+' ('+(1995+i)+' - 720p dual audio).mkv')
    video('Ghost in the Shell (S.A.C) - Special '+(i+1)+' OVA ('+(2005+i)+' - 720p dual audio).mkv')
  }
  for(const show of ['Stand Alone Complex','Arise']){
    entries.push({name:show,id:show,parent,folder:true})
    for(let i=1;i<=26;i++)video('Ghost in the Shell '+show+' S01E'+String(i).padStart(2,'0')+'.mkv',show)
  }
  entries.reverse()
  const index=new Map(entries.map(e=>[e.id,e]))
  const {rows}=analyze(entries,['pack'])
  const {families}=projectPage([rows],row=>index.get(row.id),{folderById:id=>index.get(id)})
  const groups=families.find(f=>f.id==='saga')?.groups
  const reuse=new Map(rows.map(r=>[r.id,r]))
  const count=[...analyzeSteps(entries,['pack'],25,reuse)].at(-1).counts
  assert.equal(groups?.length,1)
  assert.equal(groups[0].total,10)
  assert.equal(groups[0].items.filter(list=>list.length===26).length,2)
  assert.equal(count.reused,60)
})
