import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {analyze,analyzeSteps,project,compareRows} from '../catalog-engine.js'

const cases=JSON.parse(readFileSync(new URL('../../MEDIA_CENTER.md',import.meta.url),'utf8').split('```json')[1].split('```')[0])
const groups=rows=>new Set(rows.map(r=>r.group)).size
for(const c of cases) test(c.id,()=>{
  const byPath=new Map()
  for(const path of c.paths){
    let parent=''
    for(const name of path.split('/')){
      const id=parent?parent+'/'+name:name
      byPath.set(id,{id,name,parent,folder:path!==id,knownTags:c.tags,
        get secret(){throw Error('lecture')}, get blob(){throw Error('lecture')}})
      parent=id
    }
  }
  const input=[...byPath.values()].map(project)
  const {rows,counts}=analyze(input,c.selection)
  for(const list of [input.slice().reverse(),input.slice().sort(()=>Math.random()-.5)]){
    assert.deepEqual(analyze(list,c.selection).rows,rows)
    assert.deepEqual([...analyzeSteps(list,c.selection,2)].flatMap(p=>p.rows).sort(compareRows),rows)
  }
  const [a,b,d]=c.paths.map(id=>rows.find(r=>r.id===id))
  switch(c.id){
    case 'M01': assert.equal(groups(rows.filter(r=>r.type==='series')),2); assert.equal(rows.find(r=>r.name==='02.mkv').type,'unknown'); break
    case 'M02': assert.ok(rows.every(r=>r.season===2&&r.title==='Nord')); assert.deepEqual(rows.flatMap(r=>r.episodes),[1,2,10]); break
    case 'M03': assert.equal(rows.length,1); assert.deepEqual(a.episodes,[1,2,3]); assert.ok(!a.offsets); break
    case 'M04': assert.equal(a.season,0); assert.equal(d.type,'bonus'); break
    case 'M05': assert.equal(a.title,'1917'); assert.equal(b.title,'1984'); assert.equal(a.indications[0].value,'2160p'); assert.ok(!a.media); break
    case 'M06': assert.equal(groups(rows),2); break
    case 'M07': assert.equal(rows.length,3); assert.equal(a.group,b.group); assert.notEqual(a.group,d.group); break
    case 'M08': assert.equal(groups(rows),1); assert.deepEqual(rows.map(r=>[r.disc,r.track]),[[1,1],[2,1]]); break
    case 'M09': assert.ok(rows.every(r=>!r.album&&r.review)); break
    case 'M10': assert.equal(groups(rows),2); break
    case 'M11': assert.equal(groups(rows),1); assert.deepEqual([a.artist,b.artist],['A','B']); break
    case 'M12': assert.equal(rows.length,1); assert.equal(counts.auxiliary,3); break
    case 'M13': assert.ok(rows.every(r=>r.type==='unknown'&&r.review)); break
    case 'M14': assert.ok(rows.every(r=>r.season===undefined)); break
    case 'M15': assert.equal(a.season,2); assert.deepEqual(a.episodes,[3]); break
    case 'M16': assert.equal(a.artist,'2Pac'); assert.notEqual(a.title,b.title); break
    case 'M17': assert.equal(groups(rows),1); assert.notEqual(a.id,b.id); break
    case 'M18': assert.ok(a.review); break
    case 'M19': assert.deepEqual(rows,[a]); break
    case 'M20': assert.ok(rows.every(r=>r.review&&!r.episodes)); break
    default: assert.fail(c.id)
  }
})
test('cycles, branches absentes, noms longs, projet minimal',()=>{
  const a={id:'a',folder:true,parent:'b'},b={id:'b',folder:true,parent:'a'}
  const file={id:'f',name:'x'.repeat(10000),size:0,secret:'private'}
  const result=analyze([a,b,file,{id:'x',parent:'z',name:'x.mp3'}])
  assert.equal(result.partial,true)
  assert.equal(result.rows.length,1)
  assert.ok(result.rows[0].review)
  assert.equal(project(file).secret,undefined)
  assert.equal(project(file).size,0)
  assert.equal(project(a).size,undefined)
})
test('voisins hors sélection, sans mutation ni propagation de suggestion',()=>{
  const files=['Ciel.S01E01','Ciel.S01E03','Ciel.S01E04','02','05'].map((name,i)=>({id:String(i),name:name+'.mkv'}))
  files.push({id:'secret',name:'Autre.S01E01.mkv',excluded:true})
  const {rows}=analyze(files,['3'])
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].suggestion,{title:'Ciel',season:1,episode:2})
  assert.equal(rows[0].review,true)
  assert.ok(!analyze(files.slice(1)).rows.find(r=>r.id==='3').suggestion)
  files.push({id:'dup',name:'Ciel.S01E01.720p.mp4'})
  assert.ok(analyze(files).rows.filter(r=>r.episodes?.[0]===1).every(r=>r.review))
})
test('annexes candidates par base complète et accès autorisé',()=>{
  const files=['Lune.mkv','Lune.fr.forced.srt','Lune2.srt','poster.jpg','Lune.nfo'].map((name,i)=>({id:String(i),name,excluded:i===4}))
  assert.deepEqual(analyze(files.reverse(),['0']).rows[0].sidecarCandidates,['1'])
})
test('album explicite à la racine, numéros filtrés et contradictions',()=>{
  const files=['A - Nuit - 03 - Eau','A - Nuit - 04 - Feu','03 - Air'].map((name,i)=>({name:name+'.mp3',id:String(i)}))
  files[2].knownTags={album:'Nuit',albumArtist:'A',track:'4/12',disc:'NaN'}
  const {rows}=analyze(files)
  assert.equal(groups(rows),2)
  const conflict=rows.find(r=>r.id==='2')
  assert.equal(conflict.track,4)
  assert.equal(conflict.disc,1)
  assert.equal(conflict.review,true)
})
