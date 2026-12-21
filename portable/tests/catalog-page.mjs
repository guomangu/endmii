import test from 'node:test'
import assert from 'node:assert/strict'
import {projectPage} from '../catalog-page.js'

const film=i=>({type:'film',id:String(i),title:'Film '+i,group:'f'+i,genre:'Thème '+i%13})
const all=p=>p.families.flatMap(f=>f.groups)
const displayed=p=>all(p).flatMap(g=>g.visible).flat()
const check=p=>{
  const cards=displayed(p)
  assert.equal(new Set(cards.map(row=>row.id)).size,cards.length)
  assert.equal(new Set(all(p).map(g=>g.id)).size,all(p).length)
}

test('V4 · tailles et extensions, les groupes complets restent accessibles',()=>{
  for(const size of [0,1,25,3000,3001,50000]){
    const lists=Array.from({length:size},(_,i)=>[film(i)])
    const page=projectPage(lists)
    assert.equal(page.items.length,size)
    assert.equal(all(page).find(g=>g.id==='film:all')?.total||0,size)
    check(page)
    if(size) assert.ok(displayed(page).length)
    const expanded=projectPage(lists,undefined,{limits:{film:20},reserved:page.reserved})
    check(expanded)
    for(const [id,group] of page.reserved) assert.equal(expanded.reserved.get(id),group)
    if(size>=3000) assert.equal(expanded.families[0].groups.length,14)
  }
})
test('V4 · facettes complètes, homonymes, exclusions et révocation',()=>{
  const lists=[1,2].map(i=>[{...film(i),saga:'Suite',universe:'Monde',director:'Lina',quality:'4K',genre:'Drame',
    editorial:{facts:[{property:'P57',id:'Q'+i,value:'Lina'}]}}])
  const p=projectPage(lists)
  check(p)
  assert.equal(displayed(p).length,2)
  assert.equal(p.families.find(f=>f.id==='director').groups.length,2)
  assert.equal(all(p).filter(g=>g.items.flat().includes(lists[0][0])).length,6)
  assert.equal(projectPage(lists,undefined,{query:'lina',filter:'resolution:4k'}).items.length,2)
  const next=projectPage(lists,r=>r.id==='1'?r:null,{reserved:p.reserved})
  assert.deepEqual(displayed(next).map(r=>r.id),['1'])
  lists[0][0].exclusions={genre:['DRAME']}
  assert.equal(projectPage(lists,undefined,{filter:'genre:drame'}).items.length,1)
  assert.deepEqual(projectPage(lists,()=>null,{reserved:p.reserved}).families,[])
})
test('V4 · une adaptation par carte, compilation et sous-genres attestés seulement',()=>{
  const show={type:'series',anime:true,title:'Hunter × Hunter',group:'2011'}
  const pack=Array.from({length:148},(_,i)=>({...show,id:'ep'+i,absolute:i+1}))
  const lists=[pack,[{...show,id:'old',group:'1999'}],[{...show,id:'m',type:'manga',group:'manga'}],
    [{...show,id:'b',title:'Bleach',group:'bleach',resume:37,arc:'Est'}],
    ...[1,2,3,4].map(i=>[1,2].map(j=>({type:'music',id:i+'-'+j,group:'album'+i,compilation:true,
      artist:'Artiste '+j,genre:'Rap',scene:i<3?'Rap français':undefined,title:'El día'})))]
  const p=projectPage(lists)
  assert.equal(p.items.length,8)
  assert.equal(p.families[0].id,'resume')
  assert.equal(projectPage(lists,undefined,{query:'hunter x hunter',filter:'anime'}).items.length,2)
  assert.equal(projectPage(lists,undefined,{query:'el dia',filter:'music'}).items.length,4)
  assert.equal(all(p).find(g=>g.label==='Rap').total,4)
  assert.equal(all(p).find(g=>g.label==='Rap français').total,2)
  assert.ok(!all(p).some(g=>g.label==='Rap espagnol'))
  check(p)
})
test('V4 · une reprise par œuvre prime sur les groupes concurrents',()=>{
  const lists=Array.from({length:6},(_,i)=>[{...film(i),resume:1,saga:'Cycle'}])
  const p=projectPage(lists)
  assert.equal(p.families[0].groups[0].visible.length,6)
  assert.equal(p.families[1].groups[0].visible.length,0)
  assert.equal(p.families[1].groups[0].total,6)
  check(p)
})
test('V4 · une saga reste visible face aux facettes de qualité et pays',()=>{
  const lists=Array.from({length:3},(_,i)=>[{...film(i),year:2024-i,saga:'Cycle',quality:'4K',country:'France'}])
  const p=projectPage(lists)
  assert.ok(p.families[0].groups[0].visible.length>0)
  assert.equal(p.families[0].groups[0].items[0][0].year,2022)
  check(p)
})
test('V4 · Tous les titres reste complet mais réserve uniquement les œuvres sans rangée',()=>{
  const themed=Array.from({length:14},(_,i)=>[{...film(i),genre:'Drame'}])
  const general=p=>all(p).find(g=>g.id==='film:all')
  const page=projectPage(themed)
  assert.equal(general(page).total,14)
  assert.equal(general(page).visible.length,0)
  assert.equal(displayed(page).length,10)
  const mixed=projectPage([...themed,[film(14)],[{...film(15),genre:null}]])
  assert.equal(general(mixed).items.length,16)
  assert.deepEqual(general(mixed).visible.map(([row])=>row.id),['14','15'])
  assert.equal(general(projectPage([[film(0)]])).visible.length,1)
  check(mixed)
})
