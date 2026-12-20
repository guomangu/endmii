import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createIndex,queue,planPage} from '../catalog-views.js'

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
test('La résolution mesurée et les langues déclarées priment sur les indices du nom',()=>{
  const {rows}=analyze([{id:'v',name:'Orbite (2020) 2160p VOSTFR.mkv',media:{width:1280,height:720,duration:31}}])
  const index=createIndex([rows],()=>({languages:['de','en']}))
  assert.deepEqual(index.values('resolution'),['720p'])
  assert.deepEqual(index.values('language'),['de','en'])
  assert.deepEqual(index.values('hint'),['2160p','VOSTFR'])
  assert.deepEqual(index.view({filters:{resolution:'4K'}}),[])
  const hints=createIndex([[{id:'a',indications:[{value:'4K'}],audioLanguageHint:'Français'}]])
  assert.deepEqual(hints.values('resolution'),[])
  assert.deepEqual(hints.values('language'),[])
})
test('Faits multiples, indices animés et exclusion persistante',()=>{
  const row={id:'i',anime:true,animeEvidence:'folder',editorial:{facts:[
    {property:'P1080',value:'Confins'},{property:'P1080',value:'B'},
    {property:'P57',value:'Lina'},{property:'P161',value:'Camille'},
    {property:'P364',value:'Anglais'}],universes:['Confins','B']},
    exclusions:{universe:['b']},artist:'X, Y',artists:['X','Y']}
  const index=createIndex([[row]])
  assert.deepEqual(index.values('anime'),['Oui'])
  assert.deepEqual(index.evidence('i','anime','Oui'),['folder'])
  assert.deepEqual(index.values('universe'),['Confins'])
  assert.deepEqual(index.values('actor'),['Camille'])
  assert.deepEqual(index.values('director'),['Lina'])
  assert.deepEqual(index.values('originalLanguage'),['Anglais'])
  assert.deepEqual(index.values('artist'),['X','Y'])
  assert.deepEqual(index.values('language'),[])
})
test('Refus de fusion et retrait depuis un index antérieur',()=>{
  const rows=['a','b'].map(id=>({id,group:'X',type:'film',title:'Orbite',tag:id}))
  rows[0].rejectedGroups=['X']
  const index=createIndex([rows])
  assert.equal(index.view()[0].lists.length,2)
  assert.equal(queue([rows]).length,2)
  index.update({...rows[1],removed:true})
  assert.deepEqual(index.values('tag'),['a'])
})
import {customAxis,axisLabel,isAxis,AXES} from '../catalog-views.js'
test('Axes libres · canonisation et isolation des profils',()=>{
  const mood=customAxis(' AMBIANCE '), project=customAxis('Projet')
  assert.equal(mood,'custom:ambiance')
  assert.equal(customAxis('Éｔé  calme'),customAxis('e\u0301té calme'))
  assert.equal(axisLabel(mood),'Ambiance')
  for(const name of ['','../','__proto__','<b>','a\u202Eb','a'.repeat(49),'a\nb']) assert.equal(customAxis(name),'')
  for(const axis of ['constructor','__proto__','custom:Ambiance','custom:','custom:../']) assert.equal(isAxis(axis),false)
  const row=JSON.parse(JSON.stringify({id:'s',tags:{[mood]:['Calme','calme','Nuit'],[project]:'Été',genre:'Rap'},
    exclusions:{[mood]:['NUIT']}}))
  const a=createIndex([[row]]), b=createIndex([[row]],()=>null)
  assert.deepEqual(b.axes,AXES)
  assert.equal(a.axes[mood],'Ambiance')
  assert.deepEqual(a.values(mood),['Calme'])
  const [g]=a.view({groupBy:mood,subgroupBy:project,filters:{[project]:'été'}})
  assert.equal(g.label,'Ambiance · Calme')
  assert.ok(g.manual&&g.children[0].manual)
  assert.equal(g.children[0].label,'Projet · Été')
  assert.equal(a.view({groupBy:'genre'})[0].manual,true)
  a.remove('s')
  assert.deepEqual(a.axes,AXES)
  assert.deepEqual(a.view({groupBy:project}),[])
})
test('Axes libres · limites, étiquettes exclues et révocation',()=>{
  const tags=Object.fromEntries(Array.from({length:70},(_,i)=>[customAxis('Projet '+i),['a']]))
  const axis=customAxis('Projet 0')
  tags[axis]=Array.from({length:150},(_,i)=>String(i))
  const row={id:'a',tags}, index=createIndex([[row]])
  assert.equal(index.values(axis).length,128)
  assert.equal(Object.keys(index.axes).length,Object.keys(AXES).length+64)
  index.update({id:'a',tags:{[axis]:'Privé'},exclusions:{[axis]:['privé']}})
  assert.deepEqual(index.axes,AXES)
})
test('Axes privés par profil et ET intra-axe sur une même version',()=>{
  const mood=customAxis('Ambiance')
  const rows=[[{id:'a',genre:['Action','Aventure'],tags:{[mood]:'Partagé'}},{id:'b',genre:'Action'}]]
  const privateTags={a:{tags:{[mood]:['Douce','Zen']},exclusions:{[mood]:['Zen']}}}
  const index=createIndex(rows,undefined,privateTags)
  assert.deepEqual(index.values(mood),['Douce'])
  assert.deepEqual(createIndex(rows,undefined,{}).values(mood),[])
  const require={genre:['Action','Aventure']}
  assert.deepEqual(index.view({require})[0].lists,[[rows[0][0]]])
  assert.deepEqual(index.view({require,exclude:{[mood]:'Douce'}}),[])
})
import {matchesFacets} from '../catalog-plan.js'
test('Axes locaux issus des noms et des dossiers',()=>{
  const {rows}=analyze([{id:'f',folder:true,name:'Vacances'},{id:'a',parent:'f',name:'VID_20240229_120000.MP4'},
    {id:'m',folder:true,name:'Module 1'},{id:'l',parent:'m',name:'Leçon 07.mkv'}])
  const index=createIndex(rows.map(r=>[r]))
  for(const [axis,value] of Object.entries({lesson:'7',module:'1',date:'2024-02-29',event:'Vacances'}))
    assert.deepEqual(index.values(axis),[value])
  assert.deepEqual(index.values('extension'),['mkv','mp4'])
  const lost={[customAxis('Projet')]:'Ancien'}
  assert.equal(index.view({exclude:lost})[0].lists.length,2)
  assert.deepEqual(index.view({require:lost}),[])
})
test('Genres et pays · filtres classiques et vues concordent après refus',()=>{
  const row={id:'a',tags:{genre:['Jazz'],country:['Italie']},editorial:{genres:['Rap'],countries:['Japon','France']},
    exclusions:{genre:['rap'],country:['france']}}
  const index=createIndex([[row]])
  for(const [axis,value] of [['genre','Jazz'],['genre','Rap'],['country','France'],['country','Japon'],['country','Italie']])
    assert.equal(matchesFacets(row,{},[[axis,[value]]]),index.values(axis).includes(value))
})
test('RC30 · album vérifié réparti, genres et sagas, cache invalidé',()=>{
  const editorial={automatic:true,provider:'Wikidata',id:'Q432',name:'Éclipse',genres:['Jazz','Rap'],sagas:['Nuit','Aube']}
  const rows=['a','b'].map((id,i)=>({id,group:id+'album',album:'Éclipse CD '+i,albumArtist:'A',year:2022,
    disc:i+1,track:1,type:'music',editorial}))
  const index=createIndex([rows])
  assert.deepEqual(index.values('album'),['Éclipse'])
  assert.deepEqual(index.view({groupBy:'genre',subgroupBy:'saga',missing:false}).map(g=>g.children.length),[2,2])
  assert.equal(queue([rows]).length,2)
  index.remove('a')
  index.remove('b')
  assert.deepEqual(index.values('album'),[])
})
test('RC30 · 16 000 titres, rangées complètes sans relecture des sources',()=>{
  const lists=Array.from({length:16000},(_,i)=>[{id:String(i),title:String(i),type:'film',genre:'Genre '+(i%8),saga:'Saga '+(i%100)}])
  let reads=0
  const started=performance.now()
  const index=createIndex(lists,row=>{reads++;return row})
  const built=performance.now()
  for(const groupBy of ['genre','saga','actor','country','studio','director']){
    const groups=index.view({groupBy,missing:false})
    assert.equal(groups.reduce((sum,g)=>sum+g.lists.length,0),['genre','saga'].includes(groupBy)?16000:0)
  }
  assert.equal(reads,16000)
  console.log({buildMs:built-started,railsMs:performance.now()-built})
})

test('Le genre TVmaze confirme ou corrige un indice de diffusion local',()=>{
  const row={id:'a',title:'Rivages',type:'series',anime:true,animeEvidence:'release',
    editorial:{provider:'TVmaze',genres:['Drama']}}
  const index=createIndex([[row]])
  assert.deepEqual(index.values('anime'),[])
  index.update({...row,anime:false,editorial:{provider:'TVmaze',genres:['Anime','Action']}})
  assert.deepEqual(index.evidence('a','anime','Oui'),['editorial'])
})

test('Une réservation par œuvre et source, complément au-delà des douze premiers et nouvelle destination',()=>{
  const works=Array.from({length:14},(_,i)=>[{id:String(i),group:'g'+i,title:'Homonyme'}])
  const groups=works.slice(0,12).map((list,i)=>({id:i,priority:0,items:[list]}))
  const other={id:'genre',priority:1,items:[[{id:'no'}],...works]}
  const allowed=row=>row.id!=='no'
  const page=planPage([...groups,other,other],allowed)
  assert.equal(page.length,13)
  assert.deepEqual(page.at(-1).visible,works.slice(12))
  assert.equal(planPage([other],allowed)[0].visible.length,12)
  const versions={id:1,priority:0,items:[[{id:'a',group:'film'}],[{id:'b',group:'film'}]]}
  assert.equal(planPage([versions],allowed)[0].visible.length,1)
  assert.equal(planPage([versions],allowed,true)[0].visible.length,2)
})
