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
test('réutilisation et invalidation ciblées par voisin, annexe, nom et tag',()=>{
  const files=['Ciel.S01E01','Ciel.S01E03','Ciel.S01E04','02'].map((name,i)=>({id:String(i),name:name+'.mkv',parent:'p'}))
  files.push({id:'p',folder:true,name:'Boîte'},{id:'a',name:'01.mp3'})
  const rows=analyze(files).rows
  const reuse=new Map(rows.map(({id,signature})=>[id,{signature}]))
  const delta=()=>[...analyzeSteps(files,null,2,reuse)]
  assert.equal(delta().at(-1).counts.reused,3)
  assert.deepEqual(delta().flatMap(p=>p.rows.map(r=>r.id)),['3','a'])
  files.push({id:'s',name:'Ciel.S01E01.fr.srt',parent:'p'})
  assert.deepEqual(delta().flatMap(p=>p.rows.map(r=>r.id)),['0','3','a'])
  files.push({id:'4',name:'Ciel.S01E02.mkv',parent:'p'})
  assert.ok(delta().flatMap(p=>p.rows).some(r=>r.id==='3'&&!r.suggestion))
  files[4].name='Autre'
  assert.equal(delta().at(-1).counts.reused,0)
  files[5].knownTags={artist:'A'}
  assert.equal(delta().at(-1).counts.reused,0)
})
test('émissions datées, parties de livre et rôles',()=>{
  const entries=['Podcasts','Ondes','2024-02-29 - Nuit.mp3'].map((name,i)=>({id:String(i),name,folder:i<2,parent:i?String(i-1):''}))
  const show=analyze(entries).rows[0]
  assert.deepEqual([show.type,show.album,show.date,show.title],['podcast','Ondes','2024-02-29','Nuit'])
  entries[2].name='2025-02-29 - Nuit.mp3'
  assert.equal(analyze(entries).rows[0].review,true)
  entries[0].name='Livres audio'
  entries[2]={...entries[2],name:'Partie 2',folder:true}
  entries.push({name:'Chapitre 03 - Jour.m4b',id:'book',parent:'2',knownTags:{author:'A',narrator:'B'}})
  const book=analyze(entries).rows[0]
  assert.deepEqual([book.type,book.album,book.disc,book.track,book.author,book.narrator],['audiobook','Ondes',2,3,'A','B'])
})
test('éditions de compilation séparées',()=>{
  const files=['standard','deluxe'].map(edition=>({id:edition,name:'01 - A - Un.mp3',knownTags:{album:'Mix',albumArtist:'Various Artists',edition}}))
  const {rows}=analyze(files)
  assert.ok(rows.every(r=>r.compilation&&r.artist==='A'))
  assert.equal(groups(rows),2)
})
test('dates explicites, calendrier, numérotations contradictoires',()=>{
  const scan=name=>analyze([{id:'p',folder:true,name:'Journal'},{id:'a',parent:'p',name}]).rows[0]
  const dated=scan('Journal.2024-02-29.mkv')
  assert.equal(dated.date,'2024-02-29')
  assert.equal(dated.type,'series')
  assert.equal(dated.episodes,undefined)
  assert.ok(scan('Journal.2023-02-29.mkv').review)
  assert.ok(scan('Journal.S01E02.S02E03.mkv').review)
  assert.ok(scan('La.Rive.1999.2003.mkv').review)
})
test('arcs et parties triés sans conversion de numéros',()=>{
  const dirs=[{id:'p',folder:true,name:'Soleil'},{id:'a',parent:'p',folder:true,name:'Arc Hiver'}]
  const list=analyze([...dirs,...['112','09'].map(id=>({id,parent:'a',name:id+'.mkv'}))]).rows
  assert.deepEqual(list.map(r=>[r.arc,r.absolute,r.season]),[['Hiver',9,undefined],['Hiver',112,undefined]])
  const parts=analyze(['B','A'].map(id=>({id,name:'Vent.2020.Part.'+id+'.mkv'}))).rows
  assert.deepEqual(parts.map(r=>r.part),['A','B'])
  assert.equal(groups(parts),1)
  assert.equal(analyze([{id:'a',name:'CD2 04 - Soleil.mp3'}]).rows[0].disc,2)
})
test('alias local réversible et indications positionnées',()=>{
  const name='[www.example.com] AmÃ©lie.2001.HDR10+.DTS.5.1 (copie).mkv'
  const [row]=analyze([{id:'a',name}]).rows
  assert.equal(row.name,name)
  assert.equal(row.title,'AmÃ©lie')
  assert.deepEqual(row.aliases,['Amélie'])
  assert.equal(row.score,row.evidence.length)
  assert.equal(row.indications.length,3)
  for(const {value,offset} of row.indications) assert.ok(name.startsWith(value,offset))
})
