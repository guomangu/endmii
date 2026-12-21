import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'
import {projectPage} from '../catalog-page.js'

const titles=['Aube','Zénith','Crépuscule']
function tree(kind='normal',root='a',container='Sagas'){
  const files=[]
  function add(id,name,parent='',folder=true){
    files.push({id:root+id,name,parent:parent?root+parent:'',folder})
  }
  add('base',container)
  add('anchor','Les Astres','base')
  titles.forEach((title,i)=>{
    const rank=i+1,year=[2019,2011,2022][i]
    if(kind==='numeric') return add('f'+i,'0'+rank+'.mkv','anchor',false)
    const name=title+' ('+year+')'
    add('d'+i,(kind==='roman'?['I','II','III'][i]:'0'+rank)+' - '+name,'anchor')
    add('tech'+i,'1080p','d'+i)
    add('f'+i,kind==='generic'?'video.mkv':title+'.'+year+'.mkv','tech'+i,false)
    add('sub'+i,'video.fr.srt','tech'+i,false)
  })
  return analyze(files).rows
}
const groups=(rows,query='')=>projectPage(rows.map(r=>[r]),r=>r,{query}).families.find(f=>f.id==='saga')?.groups||[]
for(const [id,kind] of [['S01','normal'],['S02','generic'],['S03','numeric'],['S04','roman']]){
  test(id+' · ordre physique sans métadonnées publiques',()=>{
    const rows=tree(kind).reverse()
    if(kind==='roman') for(const row of rows) row.tags={saga:['Les Astres']}
    const g=groups(rows)
    assert.equal(g.length,1)
    assert.equal(g[0].total,3)
    assert.deepEqual(g[0].items.map(([r])=>r.title),kind==='numeric'?['Volet 1','Volet 2','Volet 3']:titles)
    if(kind==='numeric'||kind==='generic') assert.ok(rows.every(r=>r.folderOnly))
    assert.equal(groups(rows,'zenith')[0]?.total,kind==='numeric'?undefined:1)
  })
}
test('S05 · rapprochement sans transfert d’identifiant',()=>{
  const rows=tree()
  rows[0].editorial={sagaRelations:[{id:'Q1',label:'Les Astres'}]}
  rows[1].saga='Les Astres'
  assert.equal(groups(rows).length,1)
  assert.equal(rows[1].editorial,undefined)
})
test('S06 · aucun faux positif numérique ni regroupement arbitraire',()=>{
  assert.equal(groups(tree('numeric','a','Films')).length,0)
  assert.equal(groups(tree('normal','a','Films')).length,1)
  const files=[{id:'p',name:'Films',folder:true},...titles.map((title,i)=>({id:String(i),parent:'p',name:title+'.2020.mkv'}))]
  assert.equal(groups(analyze(files).rows).length,0)
})
test('S07 · ordre invariant si les dates coïncident',()=>{
  const rows=tree().map(({sagaHint,...r})=>({...r,saga:'Cycle',year:2020}))
  assert.deepEqual(groups(rows),groups([...rows].reverse()))
})
test('S08 et S12 · langue locale et entités homonymes',()=>{
  const rows=tree().map(({sagaHint,...r},i)=>({...r,editorial:{sagaRelations:[
    {id:i===2?'Q2':'Q1',label:i===0?'Stars':'Astres',language:i===0?'en':'fr'}]}}))
  const g=groups(rows)
  assert.equal(g.length,2)
  assert.ok(g.every(x=>x.label==='Astres'&&x.disambiguate))
})
test('S11 · deux branches homonymes et étiquette transversale',()=>{
  const rows=[...tree(),...tree('normal','b')]
  assert.equal(groups(rows).length,2)
  assert.deepEqual(groups(rows.map(r=>({...r,tags:{saga:['Les Astres']}}))).map(g=>g.total),[6,3,3])
})
test('S12 · deux homonymes dans une même branche restent identifiables',()=>{
  const rows=tree()
  rows.slice(0,2).forEach((row,i)=>row.editorial={sagaRelations:[{id:'Q'+(i+1),label:'Les Astres'}]})
  const g=groups(rows)
  assert.deepEqual(g.map(x=>x.total),[3,1,1])
  assert.ok(g.every(x=>x.disambiguate))
})
test('Priorité du rang manuel et séparation des indices incompatibles',()=>{
  const rows=tree().sort((a,b)=>a.sagaHint.rank-b.sagaHint.rank)
  rows.forEach((row,i)=>row.editorial={sagaRelations:[{id:'Q42',label:'Les Astres',rank:3-i}]})
  rows[0].collectionIndex=10
  delete rows[1].sagaHint.rank
  assert.deepEqual(groups(rows)[0].items.map(([r])=>r.title),['Crépuscule','Aube','Zénith'])
  rows[1].exclusions={saga:['Les Astres']}
  assert.equal(groups(rows)[0].total,2)
})
test('Un ordre manuel et un retrait ne concernent que la saga choisie',()=>{
  const rows=tree().sort((a,b)=>a.sagaHint.rank-b.sagaHint.rank)
  rows.forEach((row,i)=>{row.editorial={sagaRelations:[{id:'Q42',label:'Autre',rank:3-i}]}})
  const folder=groups(rows).find(g=>g.local)
  assert.ok(folder)
  const order=()=>Object.fromEntries(groups(rows).map(g=>[g.label,g.items.map(([r])=>r.title)]))
  assert.deepEqual(order().Autre,titles.slice().reverse())
  rows[0].sagaOrders={[folder.id]:4}
  assert.deepEqual(order()['Les Astres'],[titles[1],titles[2],titles[0]])
  rows[0].sagaOrders[folder.id]=false
  assert.deepEqual(order()['Les Astres'],titles.slice(1))
  assert.deepEqual(order().Autre,titles.slice().reverse())
})
test('Effectifs des familles et sagas, épingles et ordre des films',()=>{
  const lists=Array.from({length:6},(_,i)=>[{
    id:String(i),group:String(i),type:'film',title:'Film '+i,year:2020-i,
    saga:i<2?'Alpha':i<5?'Zénith':undefined
  }])
  const page=projectPage(lists)
  const sagas=page.families.find(f=>f.id==='saga')
  assert.equal(page.families[0].id,'film')
  assert.deepEqual(sagas.groups.map(g=>g.total),[3,2])
  const pinned=projectPage(lists,undefined,{pinned:[sagas.groups[1].id]})
  assert.equal(pinned.families[0].id,'saga')
  assert.deepEqual(pinned.families[0].groups.map(g=>g.total),[2,3])
  assert.deepEqual(pinned.families[0].groups[1].items.map(([r])=>r.year),[2016,2017,2018])
})

test('James Bond · 26 films dans une intégrale, deux sous-ensembles Wikidata de 13 et 12 titres',()=>{
  const labels=['film de James Bond','film de James Bond produit par EON Productions']
  const rows=Array.from({length:26},(_,i)=>{
    const n=i<13?0:1
    return {id:String(i),group:'film'+i,type:'film',title:'Film '+i,year:1962+i,
      sagaHint:{anchor:'bond',label:'james bond',rank:i+1,explicit:true},
      editorial:i===25?undefined:{sagaRelations:[{id:'Q'+(n+1),label:labels[n],rank:26-i}],sagas:[labels[n]]}}
  })
  const before=structuredClone(rows)
  const result=groups(rows.slice().reverse())
  assert.deepEqual(result.map(g=>[g.label,g.total]),[['james bond',26]])
  assert.deepEqual(result[0].items.map(([r])=>r.id),rows.map(r=>r.id))
  assert.deepEqual(rows,before)
  const outside=rows.map(({sagaHint,...r})=>r)
  assert.deepEqual(groups(outside).map(g=>g.total),[13,12])
  const publicId=groups(outside)[0].id
  const pinned=projectPage(rows.map(r=>[r]),undefined,{pinned:[publicId]})
  assert.equal(pinned.families.find(f=>f.id==='saga').groups[0].id,publicId)
  rows[25].exclusions={saga:['James Bond']}
  rows[0].sagaOrders={[result[0].id]:30}
  const local=groups(rows).find(g=>g.local)
  assert.equal(local.total,25)
  assert.equal(local.items.at(-1)[0].id,'0')
})

test('Une collection mixte chiffrée conserve ses œuvres et dépend des dossiers accessibles',async()=>{
  const {createCatalog}=await import('../catalog-store.js')
  const {createMemoryIndexBackend}=await import('../local-index.js')
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const db=createMemoryIndexBackend()
  const controller=new AbortController()
  const session={access:'owner',signal:controller.signal,hasEntry:()=>true}
  const open=()=>createCatalog(session,key,{profileId:'device',prefix:'vault',origin:'localhost'},null,db)
  const sagaHint={mixed:true,explicit:true,anchor:'pack',label:'Ghost in the Shell'}
  const rows=['film','ova','SAC','SAC','Arise'].map((group,i)=>({
    id:String(i),parent:group,group,title:group,sagaHint,type:i<2?'film':'series',episodes:i<2?[]:[i]
  }))
  const write=await open()
  await write.load()
  await write.save(rows,{})
  write.close()
  const read=await open()
  const restored=(await read.load()).rows
  const tree=new Map(rows.map(r=>[r.parent,{folder:true,parent:'middle'}]))
  tree.set('middle',{folder:true,parent:'pack'})
  tree.set('pack',{folder:true,parent:''})
  const project=()=>projectPage(restored.map(r=>[r]),r=>r,{folderById:id=>tree.get(id)})
  const saga=()=>project().families.find(f=>f.id==='saga')?.groups[0]
  assert.equal(saga().total,4)
  assert.equal(saga().items.find(([r])=>r.group==='SAC').length,2)
  tree.get('SAC').parent='other'
  assert.equal(saga().total,3)
  tree.get('middle').excluded=true
  assert.equal(saga(),undefined)
  assert.equal(project().items.length,4)
  read.close()
  controller.abort()
})
