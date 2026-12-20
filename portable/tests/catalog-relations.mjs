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
