import test from 'node:test'
import assert from 'node:assert/strict'
import {describeFormat} from '../catalog-format.js'
import {guestCategory} from '../guest-selection.js'
import {centerGroups} from '../catalog-centers.js'
import {projectPage,homeGroups} from '../catalog-page.js'

test('Le format physique ne vaut pas capacité de lecture',()=>{
  for(const extension of ['M2TS','MPG','MPEG','WMV','FLV','AIFF','M4B']){
    const entry={name:'Titre.'+extension}
    const format=describeFormat(entry)
    assert.equal(guestCategory(entry),['AIFF','M4B'].includes(extension)?'Musique':'Vidéos')
    assert.equal(format.extension,extension.toLowerCase())
    assert.equal(format.source,'extension')
    assert.equal(format.classifiable,true)
    assert.equal(format.playable,false)
  }
  for(const key of ['mime','type']) assert.equal(guestCategory({name:'Titre',[key]:'VIDEO/MP4'}),'Vidéos')
  assert.equal(describeFormat({name:'Extrait.mp4'}).playable,true)
  const conflict=describeFormat({name:'Titre.mp4',mime:'audio/mpeg'})
  assert.equal(conflict.conflict,true)
  assert.equal(conflict.playable,false)
  assert.equal(describeFormat({name:'Titre.mkv',mime:'application/pdf'}).conflict,true)
  assert.equal(describeFormat({name:'Titre.mkv',mime:'application/octet-stream'}).classifiable,true)
  for(const name of ['S01E01.srt','S01E01.mp4.tmp','S01E01.exe.mp4','S01E01.srt.mkv']){
    assert.equal(describeFormat({name,mime:'video/mp4'}).classifiable,false)
  }
})

test('Centre vidéo · conserver bonus et décisions, réévaluer les observations périmées, compter par œuvre',async()=>{
  const files=new Map(['a','b','c','d','e','f'].map((id,n)=>[id,{id,name:'Exemple S01E0'+(n+1)+'.m2ts'}]))
  files.set('g',{id:'g',name:'Indéterminé.mp4'})
  const saved=new Map([
    ['a',{id:'a',group:'bonus',type:'bonus',signature:'classified:old'}],
    ['b',{id:'b',group:'autre',type:'unknown',reason:'Doute',manual:true}],
    ['c',{id:'c',group:'ancien',type:'unknown',signature:'unknown:old'}],
    ...['d','e'].map(id=>[id,{id,group:'ensemble',type:'series',review:true}])
  ])
  const groups=await centerGroups('Vidéos',files,saved,[],file=>file.id!=='f',()=>true)
  const items=[...groups.values()].flat()
  assert.equal(items.length,6)
  assert.equal(groups.get('bonus')[0],saved.get('a'))
  assert.equal(groups.get('autre')[0],saved.get('b'))
  assert.equal(items.find(row=>row.id==='c').type,'series')
  assert.equal(saved.get('c').type,'unknown')
  assert.equal(items.find(row=>row.id==='g').type,'unknown')
  const plan=projectPage(groups.values())
  assert.equal(plan.families.find(f=>f.id==='bonus').groups[0].total,1)
  assert.equal(plan.pending,3)
  assert.equal(plan.families.find(f=>f.id==='unknown').groups[0].total,3)
})

test('Priorité éditoriale, appartenance physique et provenance des facettes',()=>{
  const folders={a:{name:'VF',folder:true,parent:'b'},b:{name:'Mon Drive',folder:true},c:{name:'Rap',folder:true}}
  const episode={id:'a',parent:'a',type:'series',anime:true,group:'Bleach',audioLanguageHint:'Français',
    subtitleLanguageHint:'Français',indications:[{value:'1080p'}]}
  const project=r=>projectPage([[r]],undefined,{folderById:id=>folders[id]})
  const plan=project(episode)
  const folder=plan.families.find(f=>f.id==='folder')
  assert.equal(folder.groups.length,2)
  assert.equal(homeGroups(folder).length,0)
  assert.equal(plan.families.find(f=>f.id==='anime').groups[0].visible.length,1)
  const rails=plan.families.flatMap(homeGroups)
  assert.equal(rails.length,1)
  for(const rail of rails) assert.deepEqual(rail.visible,[[episode]],rail.label)
  const labels=(p,id)=>p.families.find(f=>f.id===id).groups.map(g=>g.label)
  assert.ok(!plan.families.some(f=>['resolution','language'].includes(f.id)))
  assert.deepEqual(labels(project({...episode,media:{width:1280}}),'resolution'),['720p'])
  const measured=project({...episode,technical:{width:1920,audio:['fra','fr'],subtitles:['eng','und']}})
  assert.deepEqual(labels(measured,'resolution'),['1080p'])
  assert.deepEqual(labels(measured,'language'),['Audio · français','Sous-titres · anglais'])
  assert.ok(labels(project({id:'m',type:'music',parent:'c'}),'music').includes('Rap'))
})
