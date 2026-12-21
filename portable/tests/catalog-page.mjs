import test from 'node:test'
import assert from 'node:assert/strict'
import {projectPage,allocate} from '../catalog-page.js'

const film=i=>({type:'film',id:String(i),title:'Film '+i,group:'f'+i,genre:'Thème '+i%13})
const all=p=>p.families.flatMap(f=>f.groups)
const displayed=p=>all(p).flatMap(g=>g.visible).flat()
const genre=g=>g.id.startsWith('["film",')
const check=p=>{
  for(const g of all(p)){
    if(g.visible.length) assert.deepEqual(g.visible,g.items)
    assert.equal(new Set(g.visible).size,g.visible.length)
    assert.equal(new Set(g.items.flat().map(row=>row.id)).size,g.items.flat().length)
  }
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
    if(size>=3000) assert.equal(page.families[0].groups.length,14)
  }
})
test('V4 · facettes complètes, homonymes, exclusions et révocation',()=>{
  const lists=[1,2].map(i=>[{...film(i),saga:'Suite',universe:'Monde',director:'Lina',media:{width:3840},genre:'Drame',
    editorial:{facts:[{property:'P57',id:'Q'+i,value:'Lina'}]}}])
  const p=projectPage(lists)
  check(p)
  assert.equal(new Set(displayed(p)).size,2)
  assert.equal(p.families.find(f=>f.id==='director').groups.length,2)
  assert.equal(all(p).filter(g=>g.items.flat().includes(lists[0][0])).length,6)
  assert.equal(projectPage(lists,undefined,{query:'lina',filter:'resolution:4k'}).items.length,2)
  const next=projectPage(lists,r=>r.id==='1'?r:null)
  assert.deepEqual([...new Set(displayed(next).map(r=>r.id))],['1'])
  lists[0][0].exclusions={genre:['DRAME']}
  assert.equal(projectPage(lists,undefined,{filter:'genre:drame'}).items.length,1)
  assert.deepEqual(projectPage(lists,()=>null).families,[])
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
test('V4 · une reprise par œuvre préserve les autres groupes',()=>{
  const lists=Array.from({length:6},(_,i)=>[{...film(i),resume:1,saga:'Cycle'}])
  const p=projectPage(lists)
  assert.ok(p.families[0].groups[0].visible.length)
  assert.equal(new Set(displayed(p)).size,6)
  assert.equal(p.families[1].groups[0].total,6)
  check(p)
})
test('V4 · une saga conserve son ordre face aux facettes de qualité et pays',()=>{
  const lists=Array.from({length:3},(_,i)=>[{...film(i),year:2024-i,saga:'Cycle',media:{width:3840},country:'France'}])
  const p=projectPage(lists)
  assert.equal(p.families[0].groups[0].total,3)
  assert.equal(p.families[0].groups[0].items[0][0].year,2022)
  check(p)
})
test('V4 · Tous les titres complète le genre sans répéter ses œuvres',()=>{
  const themed=Array.from({length:14},(_,i)=>[{...film(i),genre:'Drame'}])
  const general=p=>all(p).find(g=>g.id==='film:all')
  const page=projectPage(themed)
  assert.equal(general(page).total,14)
  check(page)
  assert.equal(displayed(page).length,14)
  const mixed=projectPage([...themed,[film(14)],[{...film(15),genre:null}]])
  assert.equal(general(mixed).items.length,16)
  check(mixed)
})
test('V4 · une œuvre seule en 720p reste accessible sur une autre page',()=>{
  const page=projectPage([[{...film(1),media:{width:1280},saga:'Cycle'}]])
  check(page)
  assert.equal(new Set(displayed(page)).size,1)
  const quality=page.families.find(f=>f.id==='resolution').groups
  allocate(quality)
  assert.equal(quality[0].visible[0][0].id,'1')
})

test('Dossiers · retrouver des œuvres distinctes par leur parent, sans réunir les homonymes',()=>{
  const folders=new Map([['a',{name:'Cycle',folder:true}],['b',{name:'Cycle',folder:true}],
    ['s',{name:'Saison 1',parent:'a',folder:true}],['x',{name:'Privé',folder:true,excluded:true}]])
  const lists=['a','s','b','x'].map((parent,i)=>[{...film(i),parent}])
  const page=projectPage(lists,undefined,{folderById:id=>folders.get(id),query:'Cycle'})
  const cycle=page.families.find(f=>f.id==='folder').groups.filter(g=>g.label==='Cycle')
  assert.deepEqual(cycle.map(g=>g.items.flat().map(r=>r.id)),[['0','1'],['2']])
  assert.equal(page.items.length,3)
})

test('Rangées complètes après extension puis réallocation de l’annuaire',()=>{
  const lists=Array.from({length:250},(_,i)=>[{...film(i),tags:{saga:['Cycle '+i%24,'Ensemble']}}])
  const p=projectPage(lists)
  check(p)
  const groups=p.families.find(f=>f.id==='saga').groups
  assert.ok(groups.slice(10).every(g=>!g.visible.length))
  allocate(all(p))
  check(p)
  assert.ok(groups.slice(10).every(g=>g.visible.length===g.total))
  allocate(groups)
  check({families:[{groups}]})
})

test('Images · accès par année, format et dossier sans répéter de photo',()=>{
  const lists=['a.JPG','b.png','c.jpg'].map((name,i)=>[{type:'image',title:name,name,id:String(i),group:name,year:2025,parent:'album'}])
  const options={folderById:id=>({id,folder:true,name:'Voyage'})}
  const page=projectPage(lists,undefined,options)
  check(page)
  assert.equal(new Set(displayed(page)).size,3)
  for(const [id,label,total] of [['image','Tous les titres',3],['folder','Voyage',3],['format','JPG',2],['year','2025',3]]){
    assert.equal(page.families.find(f=>f.id===id).groups.find(g=>g.label===label).total,total)
  }
  assert.equal(projectPage(lists,undefined,{...options,filter:'format:jpg'}).items.length,2)
})

test('36 animés dont 7 enrichis restent accessibles sans doublon par rangée',()=>{
  const works=Array.from({length:36},(_,i)=>[1,2].map(n=>({
    type:'series',anime:true,id:i+'-'+n,group:'local'+i,title:'Série '+i,
    season:1,episodes:[n],...(i<7?{editorial:{provider:'TVmaze',id:i+1,name:'Série '+i}}:{})
  })))
  const page=projectPage(works)
  const anime=page.families.find(f=>f.id==='anime')
  assert.equal(anime.titles,36)
  assert.equal(anime.catalogue.items.length,36)
  const cards=all(page).flatMap(g=>g.visible)
  check(page)
  assert.equal(anime.catalogue.visible.length,36)
  assert.equal(new Set(cards.map(([r])=>r.group)).size,36)
  assert.ok(cards.every(list=>list.length===2))
})

test('Les séries ont une rangée complète même sous de nombreuses facettes et au-delà de 48 titres',()=>{
  const works=Array.from({length:252},(_,i)=>[{
    id:'v'+i,group:'series'+i,type:'series',title:'Série '+i,season:1,episodes:[1],
    genre:'Genre '+i%24,media:{width:1280},year:2022,resume:20,saga:'Cycle '+i%25
  }])
  const page=projectPage(works)
  const rail=page.families.find(f=>f.id==='series').catalogue
  assert.equal(rail.visible.length,252)
  check(page)
  assert.equal(page.families.find(f=>f.id==='resolution').groups[0].visible.length,252)
  assert.equal(new Set(displayed(page).map(row=>row.id)).size,252)
  assert.equal(page.families.find(f=>f.id==='saga').groups.length,25)
})

test('Deux genres entièrement superposés conservent leurs 140 films et leurs exclusions',()=>{
  const works=Array.from({length:140},(_,i)=>[{...film(i),genre:['Comédie dramatique','Comédie'],resume:20}])
  const project=()=>projectPage(works).families.find(f=>f.id==='film')
  const family=project()
  for(const g of family.groups.filter(genre)){
    assert.equal(g.total,140)
    assert.deepEqual(g.visible,g.items)
  }
  assert.equal(family.catalogue.visible.length,0)
  works[0][0].exclusions={genre:['Comédie']}
  const filtered=project()
  assert.equal(filtered.groups.find(g=>g.label==='Comédie').visible.length,139)
  assert.equal(filtered.groups.find(g=>g.label==='Comédie dramatique').visible.length,140)
})

test('Synthèse de saga limitée aux œuvres visibles et liens de groupes réels',()=>{
  const rows=[1,2,3].map(i=>[{...film(i),year:2000+i,editorial:{
    sagaRelations:[{id:'Q42',label:'Astres',summary:i===2?'Cycle de films':undefined},
      {id:'Q99',label:'Autre',summary:'Autre description'}],
    studios:['Studio'],directors:['Nom '+i],genres:['Drame']
  }}])
  const page=query=>all(projectPage(rows,r=>r.id==='3'?null:r,{query}))
  const summary=groups=>groups.find(g=>g.label==='Astres').summary
  const groups=page(''),s=summary(groups)
  assert.equal(s.description,'Cycle de films')
  assert.equal(s.source,'https://www.wikidata.org/wiki/Q42')
  assert.equal(s.directors.length,2)
  assert.equal(s.studios.length,1)
  assert.ok(s.genres.some(g=>g.label==='Drame'))
  for(const link of [...s.directors,...s.studios,...s.genres])
    assert.equal(groups.find(g=>g.id===link.id).label,link.label)
  const local=summary(page('Film 1'))
  assert.equal(local.source,null)
  assert.equal(local.description,'1 œuvre dans la médiathèque (2001).')
  assert.deepEqual(local.directors.map(d=>d.label),['Nom 1'])
})

test('Pays · 39 titres, 8 groupes et les 22 films américains disponibles dès l’accueil',()=>{
  const countries=['France','Italie','Belgique','Espagne','Allemagne','Japon','Canada']
  const lists=Array.from({length:39},(_,i)=>[{
    ...film(i),title:i===21?'Scary Movie 5':'Film '+i,year:2013,genre:'Comédie',
    // RC44 reserved 21 cards for these other groups, leaving only Scary Movie 5.
    editorial:{countries:[i<22?'États-Unis':countries[i%7]],
      ...(i<7?{studios:['Studio '+i]}:i<14?{directors:['Réalisateur '+i]}:
        i<21?{universes:['Univers '+i]}:{})}
  }])
  const page=projectPage(lists)
  const family=page.families.find(f=>f.id==='country')
  assert.equal(family.titles,39)
  assert.equal(family.groups.length,8)
  const us=family.groups[0]
  assert.equal(us.label,'États-Unis')
  assert.equal(us.total,22)
  assert.deepEqual(us.visible.map(([r])=>r.id),lists.slice(0,22).map(([r])=>r.id))
  for(const g of family.groups) assert.deepEqual(g.visible,g.items)
  allocate(family.groups)
  assert.deepEqual(us.visible,us.items)
})
