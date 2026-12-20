import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createIndex,queue} from '../catalog-views.js'

const fixture=JSON.parse(readFileSync(new URL('orbite.json',import.meta.url)))
const works=()=>fixture.works.map(work=>fixture.sources.filter(s=>s.work===work.id).map(s=>({...work,...s,workId:s.work})))
const ids=g=>g.lists.map(([r])=>r.work).sort()
test('G01–05, G22 · six rangées, références partagées, version cohérente',()=>{
  const lists=works(), index=createIndex(lists)
  const rows=fixture.rows.map(([axis,value,expected])=>{
    const g=index.view({groupBy:axis}).find(g=>g.value===value)
    assert.deepEqual(ids(g),expected)
    return g
  })
  assert.equal(rows.reduce((n,g)=>n+g.lists.length,0),13)
  assert.equal(new Set(rows.map(g=>g.id)).size,6)
  lists[0][0].resume=37
  for(const g of rows) assert.equal(g.lists.find(([r])=>r.work==='F1')[0].resume,37)
  assert.deepEqual(ids(index.view({filters:{resolution:'4K',language:'fr'}})[0]),['F2'])
  for(const row of lists[0]) {row.favorite=[]; index.update(row)}
  assert.deepEqual(index.values('favorite'),['Oui'])
  assert.deepEqual(ids(index.view({groupBy:'favorite',missing:false})[0]),['F4'])
  for(const [groupBy,subgroupBy] of [['director','genre'],['genre','director']]){
    const query=JSON.parse(JSON.stringify({groupBy,subgroupBy,filters:{genre:['Aventure']}}))
    assert.deepEqual([...new Set(index.view(query).flatMap(g=>g.children.flatMap(ids)))].sort(),['F1','F2'])
  }
})
test('G06–08 · queue sans doublons, scènes explicites',()=>{
  const lists=Array.from({length:12},(_,i)=>[{id:i,type:'music',folderName:'Rap',parent:i%3+1,
    language:['fr','ar'],scene:i===0?['A','B']:['A']}])
  const index=createIndex(lists)
  const groups=index.view({groupBy:'genre',subgroupBy:'scene'})[0].children
  assert.equal(groups.flatMap(g=>g.lists).length,13)
  assert.equal(queue(groups.flatMap(g=>g.lists)).length,12)
  assert.deepEqual(index.values('language'),['ar','fr'])
  assert.deepEqual(index.values('scene'),['A','B'])
  assert.deepEqual(index.values('country'),[])
})
test('G16–18, G23 · preuves et exclusions, retrait des droits, rejeu',()=>{
  const row={id:'a',genre:'Rap',editorial:{genres:['Rap','Jazz','Pop'],countries:['A','B'],directors:['C','D']}}
  const index=createIndex([[row],[{id:'secret',genre:'secret'}]],r=>r.id==='a'?r:null)
  assert.deepEqual(index.values('country'),['A','B'])
  assert.deepEqual(index.values('director'),['C','D'])
  assert.deepEqual(index.values('genre'),['Jazz','Pop','Rap'])
  assert.deepEqual(index.evidence('a','genre','Rap'),['local','editorial'])
  row.genre=null
  row.exclusions={genre:['pop']}
  index.update(row);index.update(row)
  assert.deepEqual(index.evidence('a','genre','Rap'),['editorial'])
  assert.deepEqual(index.values('genre'),['Jazz','Rap'])
  assert.equal(index.view({filters:{scene:null},exclude:{genre:'Jazz'}}).length,0)
  index.remove('a')
  assert.deepEqual(index.values('genre'),[])
  assert.deepEqual(index.view(),[])
})
import {analyze} from '../catalog-engine.js'
test('Lecture de versions RC29 par position et édition',()=>{
  const {rows}=analyze(['Orbite (2020) 1080p.mkv','Orbite (2020) 720p.mkv','Orbite (2020) Extended.mkv',
    'Orbit S01E01.mkv','Orbit S01E02.mkv','Orbit S01E01 720p.mkv'].map((name,i)=>({id:String(i),name})))
  assert.equal(rows.length,6)
  assert.equal(queue([rows]).length,4)
  for(const [type,field] of [['series','absolute'],['music','track']]){
    const songs=[1,1,2].map((n,id)=>({type,group:'x',id,[field]:n}))
    assert.equal(queue([songs]).length,2)
  }
})
