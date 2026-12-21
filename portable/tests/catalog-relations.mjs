import test from 'node:test'
import assert from 'node:assert/strict'
import {linkWork,separate,canLink,memberships,setEdition,unlinkWork} from '../catalog-relations.js'

const song={id:'a',group:'album-one',type:'music',title:'Dawn',artist:'Blue',album:'One',parent:'A',edition:'Original'}
const target={id:'b',group:'album-two',type:'music',title:'Noon',album:'Two',parent:'B',edition:'Deluxe'}

test('one recording may belong to multiple confirmed editions without copying the target',()=>{
  const linked=linkWork(song,target,{additional:true})
  assert.deepEqual(memberships(linked),[{group:'album-one',edition:'Original'},{group:'album-two',edition:'Deluxe'}])
  assert.equal(linked.album,'One')
  assert.equal(linked.title,'Dawn')
  assert.equal(linked.id,'a')
  assert.equal(linked.parent,'A')
  assert.equal(canLink(linked,target),false)
  const removed=unlinkWork(linked,target.group)
  assert.equal(canLink(removed,target),false)
  assert.deepEqual(memberships(removed),memberships(song))
  assert.equal(canLink(song,target),true)
})
test('explicit cross-folder grouping, isolation and editions',()=>{
  const linked=linkWork(song,target)
  assert.equal(linked.album,'Two')
  assert.equal(linked.title,'Dawn')
  assert.equal(linked.artist,'Blue')
  assert.equal(linked.group,target.group)
  const split=separate(linked)
  assert.equal(split.group,song.id)
  assert.equal(canLink(split,target),false)
  assert.equal(setEdition(split,'  Live ').edition,'Live')
  assert.equal(canLink(song,{...target,removed:true}),false)
  assert.throws(()=>linkWork(song,{...target,type:'film'}))
})

import {displayKey,groupStats,relatedSources,parentMedia} from '../catalog-relations.js'
import {analyze,compareRows} from '../catalog-engine.js'

const confirmed={id:'a',parent:'p',group:'work1',type:'series',title:'Nord',manual:true,
  season:1,episodes:[1,2],editorial:{provider:'TVmaze',id:123,selectedAt:12345}}
const other={...confirmed,id:'b',parent:'q',group:'work2',season:0,episodes:[1]}

test('editorial confirmation across folders, no silent veto bypass',()=>{
  assert.equal(displayKey(confirmed),displayKey(other))
  assert.equal([confirmed,other].sort(compareRows)[0],other)
  for(const patch of [{edition:'Longue'},{review:true},{manual:false},{rejectedGroups:['work1']},
    {conflicts:[{}]},{group:'b'},{editorial:{provider:'TVmaze',id:123}},{removed:true}]){
    assert.notEqual(displayKey(confirmed),displayKey({...other,...patch}))
  }
  assert.notEqual(displayKey(confirmed),displayKey(separate(other)))
  assert.equal(confirmed.group,'work1')
})
test('distinct sources and episodes; technical duration counted once per source',()=>{
  const file={...confirmed,size:0,media:{duration:42}}
  assert.deepEqual(groupStats([file,file,other,{...other,id:'c',removed:true}]),
    {sources:2,bytes:0,sizesKnown:1,duration:42,durationsKnown:1,seasons:2,episodes:3,discs:0,tracks:0})
})
test('bonus hints require a unique local work and ambiguous subtitles are surfaced',()=>{
  const files=['Orbite.2000.mkv','Orbite.2000.mp4','Orbite.2000.fr.srt','Orbite.trailer.mp4','Orbite.2000.teaser.mp4']
  const scan=()=>analyze(files.map((name,i)=>({name,id:String(i)}))).rows
  const list=scan(), k=displayKey(list.find(r=>r.type==='film'))
  const {bonuses,ambiguous}=relatedSources(list)
  assert.deepEqual(ambiguous,new Set(['0','1']))
  assert.equal(bonuses.get(k).length,2)
  files.push('Orbite.2020.mp4')
  assert.deepEqual(relatedSources(scan()).bonuses.get(k).map(r=>r.id),['4'])
})
import {isVerified} from '../catalog-relations.js'
test('RC30 · identités automatiques et explicites compatibles, veto conservé',()=>{
  const auto={...other,manual:false,editorial:{provider:'TVmaze',id:123,automatic:true}}
  assert.equal(isVerified(auto),true)
  assert.equal(displayKey(auto),displayKey(confirmed))
  for(const patch of [{veto:true},{review:true},{rejectedGroups:['a']},{personal:true},
    {editorial:{...auto.editorial,id:'123'}},{editorial:{...auto.editorial,automatic:false}}]){
    assert.equal(isVerified({...auto,...patch}),false)
    assert.equal(displayKey({...auto,...patch}),auto.group)
  }
  const album={...auto,type:'music',albumArtist:'A',year:2022,editorial:{automatic:true,provider:'Wikidata',id:'Q432'}}
  assert.notEqual(displayKey(album),displayKey({...album,albumArtist:'B'}))
  assert.equal(displayKey({...album,compilation:true}),album.group)
  const release={...album,compilation:true,editorial:{automatic:true,provider:'MusicBrainz',id:'12345678-9999-4444-8888-0123456789ab'}}
  assert.equal(displayKey(release),displayKey({...release,group:'other'}))
  assert.notEqual(displayKey(release),displayKey({...release,edition:'live'}))
})

import {resolveWorks} from '../catalog-relations.js'

test('36 racines sous Animés, deux saisons, sept fiches partielles et 36 cartes',()=>{
  const files=[{name:'Animés',id:'root',folder:true}]
  for(let i=0;i<36;i++){
    const parent='p'+i
    files.push({parent:'root',id:parent,name:'Étoile '+String.fromCharCode(65+i%26)+(i<26?' bleue':' verte'),folder:true})
    for(const n of [1,2]){
      const season=parent+'s'+n
      files.push({id:season,parent,name:'Saison '+n,folder:true})
      for(const e of [1,2,3]) files.push({id:season+'e'+e,parent:season,name:'0'+e+'.mkv'})
    }
  }
  const {rows}=analyze(files)
  assert.equal(rows.length,216)
  for(const row of rows){
    assert.equal(row.type,'series')
    const i=Number(row.id.match(/^p(\d+)/)[1])
    if(i<7&&row.id.endsWith('s1e1')) row.editorial={provider:'TVmaze',id:i+1,automatic:true}
  }
  const keys=new Map()
  for(const row of resolveWorks(rows).values()){
    const k=displayKey(row)
    if(!keys.has(k)) keys.set(k,[])
    keys.get(k).push(row)
  }
  assert.equal(keys.size,36)
  for(const list of keys.values()){
    assert.equal(list.length,6)
    assert.equal(new Set(list.map(r=>r.id.split('s')[0])).size,1)
  }
})

test('Un alias inter-dossiers expire si une preuve est retirée du périmètre',()=>{
  const first={...confirmed,seriesRoot:'p'}
  const second={...other,seriesRoot:'q'}
  const bare={...second,id:'c',editorial:undefined,manual:false}
  const cards=resolveWorks([first,second,bare])
  assert.equal(new Set([...cards.values()].map(displayKey)).size,1)
  assert.equal(resolveWorks(cards.values()).get('a'),cards.get('a'))
  const remaining=resolveWorks([cards.get('a'),cards.get('c')])
  assert.notEqual(displayKey(remaining.get('a')),displayKey(remaining.get('c')))
})

test('RC37 · dossiers de diffusion distincts, une seule fiche sans réécriture des décisions',()=>{
  const folders=new Map()
  const folder=(id,name,parent='')=>folders.set(id,{id,name,parent,folder:true})
  const get=id=>folders.get(id)
  folder('library','Séries')
  folder('show','Inside No. 9','library')
  const rows=[]
  for(let season=1;season<=3;season++){
    folder('s'+season,'Saison '+season,'show')
    for(let n=1;n<=6;n++){
      const id=season+'-'+n, root='release'+id
      folder(root,'Inside.No.9.S0'+season+'E0'+n+'.MULTi.1080p.WEB-DL.x264','s'+season)
      rows.push(Object.freeze({id,group:JSON.stringify(['series','inside no 9',root]),
        type:'series',title:'Inside No 9',season,episodes:[n],seriesRoot:root,parent:root}))
    }
  }
  const keys=(rows,lookup=get)=>new Set([...resolveWorks(rows,lookup).values()].map(displayKey))
  assert.equal(keys(rows).size,1)
  assert.equal(keys(resolveWorks(rows,get).values(),()=>undefined).size,1)
  assert.equal(keys(rows,()=>undefined).size,18)
  for(const patch of [{manual:true},{rejectedGroups:['old']},{year:2009},{edition:'US'},{season:4},{veto:true}]){
    assert.equal(keys([{...rows[0],...patch},...rows.slice(1)]).size,2)
  }
  const edited=rows.slice(0,2).map((row,i)=>({...row,editorial:{id:5+i,provider:'TVmaze',automatic:true}}))
  assert.equal(keys(edited).size,2)
  folder('alt','Inside No 9','library')
  folder('s3','Saison 3','alt')
  assert.equal(keys(rows).size,2)
})

test('Une fiche isolée retrouve sa série ou son album sans élargir les droits',()=>{
  for(const type of ['series','music']){
    const first={...song,type}, next={...first,id:'2'}, hidden={...first,id:'3'}
    const list=[first,next,next,hidden,{...first,id:'4',removed:true},{...first,id:'5',excluded:true}]
    const groups=new Map([[displayKey(first),list]])
    const source=row=>row.id!=='3'
    const {siblings}=parentMedia(first,groups,source)
    assert.deepEqual(siblings,[first,next])
    assert.equal(list.length,6)
    assert.deepEqual(parentMedia(hidden,groups,source),{siblings:[],sagas:[]})
    assert.deepEqual(parentMedia(first,new Map(),source).siblings,[first])
  }
})

test('Saga parente · œuvre courante à sa place, sans doublon ni groupe révoqué',()=>{
  const film=id=>({id,type:'film',group:id})
  const first=film('a'), a=[first], b=[film('b')], c=[film('c')], d=[film('d')], stale=[film('e')]
  const groups=new Map([a,b,c,d].map(list=>[displayKey(list[0]),list]))
  const saga={id:'s',label:'Saga',items:[c,a,d,stale,b,c]}
  const result=parentMedia(first,groups,row=>row.id!=='d',[saga,{...saga,items:[b,c]}])
  assert.deepEqual(result,{siblings:a,sagas:[{id:'s',label:'Saga',items:[c,a,b]}]})
})

test('Dossier direct · ordre naturel, variantes, déplacements, révocation et priorité à la saga',()=>{
  const movie=(id,title)=>({id,title,group:title,type:'film',parent:'d'})
  const a=[movie('a','Film 10')], b=[movie('b','Film 2'),movie('v','Film 2')]
  const c=[movie('c','Autre')], d=[{...movie('s','Série'),type:'series'}]
  const groups=new Map([a,b,c,d].map(work=>[displayKey(work[0]),work]))
  const files=new Map([...groups.values()].flat().map(row=>[row.id,{...row}]))
  files.set('d',{id:'d',name:'Films',folder:true})
  files.get('c').parent='elsewhere'
  const project=(sagas=[])=>parentMedia(a[0],groups,row=>files.get(row.id),sagas).sagas
  assert.deepEqual(project(),[{id:'["folder","d"]',label:'Films',items:[b,a],folder:true}])
  files.get('v').trashed=true
  assert.deepEqual(project()[0].items,[[b[0]],a])
  const saga={id:'saga',label:'Collection',items:[a,c]}
  assert.deepEqual(project([saga]),[saga])
  files.delete('d')
  assert.deepEqual(project(),[])
})
