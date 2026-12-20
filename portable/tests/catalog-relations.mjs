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

import {displayKey,groupStats,relatedSources} from '../catalog-relations.js'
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
