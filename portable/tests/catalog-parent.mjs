import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../catalog-engine.js'

const folder=(id,parent,name)=>({id,parent,name,folder:true})
const file=(id,parent,name)=>({id,parent,name:name+'.mkv',size:500})
const tree=[folder('show','','Bleach (2004)'),folder('a','show','Bleach S01 [720p]'),
  folder('b','show','Saison 02 - 1080p'),folder('q','b','720p')]

test('Saisons et variantes techniques partagent la série datée du parent',()=>{
  const {rows}=analyze([...tree,file('1','a','01'),file('2','a','Bleach - 02 - Arrivée'),
    file('3','q','Bleach S02E03'),file('4','b','E04')])
  assert.equal(rows.length,4)
  assert.equal(new Set(rows.map(r=>r.group)).size,1)
  assert.deepEqual(rows.map(r=>[r.title,r.year,r.season,...r.episodes]),[1,2,3,4].map(n=>['Bleach',2004,n<=2?1:2,n]))
  assert.equal(rows[1].episodeTitle,'Arrivée')
})

test('Un parent ne remplace ni une série explicite ni une saison contradictoire',()=>{
  const {rows}=analyze([...tree,file('x','a','Autre S01E01'),file('y','a','Bleach S02E01'),file('z','a','Autre - 03')])
  assert.equal(rows.find(r=>r.id==='x').title,'Autre')
  assert.ok(rows.filter(r=>r.id!=='x').every(r=>r.review))
})
