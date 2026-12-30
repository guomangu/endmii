import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from '../../portable/team/yjs.mjs'
import {descriptionText,editDescription,mergeDescription} from '../../portable/team/task-description.mjs'

const id='a'.repeat(32),other='b'.repeat(32)
const read=s=>descriptionText(s,id)
const edit=(s,v)=>editDescription(s,id,v)
const merge=(s,u)=>mergeDescription(s,id,u)
const initial=v=>merge(null,edit(null,v))

test('Convergence, ajouts hors ligne et rejeu après suppression',()=>{
  assert.equal(read(null),'')
  const base=initial('Bonjour 🌱')
  const a=edit(base,'👋 Bonjour 🌱'),b=edit(base,'Bonjour 🌻')
  const left=merge(merge(base,a),b),right=merge(merge(base,b),a)
  assert.equal(read(left),'👋 Bonjour 🌻')
  assert.deepEqual(left,right)
  assert.deepEqual(merge(left,b),left)
  const clear=edit(left,'')
  const blank=merge(left,clear)
  assert.equal(read(blank),'')
  assert.deepEqual(merge(blank,a),blank)
  assert.deepEqual(merge(blank,clear),blank)
  assert.equal(read(base),'Bonjour 🌱')
})

test('Racines et suppressions propres à chaque tâche, dépendances, limites',()=>{
  const state=initial('abcdef')
  assert.throws(()=>descriptionText(state,other))
  assert.throws(()=>descriptionText(null,'invalide'))
  for(const value of ['','abc','abc!def']){
    const update=edit(state,value)
    assert.throws(()=>mergeDescription(state,other,update))
    assert.throws(()=>mergeDescription(null,other,update))
    assert.throws(()=>merge(null,update))
    assert.throws(()=>merge(state,Uint8Array.of(...update,0)))
    assert.throws(()=>merge(state,update.slice(0,-1)))
  }
  assert.throws(()=>edit(null,'x'.repeat(12001)))
  assert.throws(()=>edit(null,'界'.repeat(12000)))
  assert.throws(()=>edit(null,'\ud800'))
  assert.throws(()=>edit(null,'\0'))
  assert.throws(()=>read(new Uint8Array(256*1024+1)))
  assert.throws(()=>merge(state,new Uint8Array(32001)))
})

test('Refus attributs, cartes, contenus imbriqués et autres racines',()=>{
  const path='description:'+id
  for(const manipulate of [
    doc=>doc.getText(path).insert(0,'texte',{bold:true}),
    doc=>doc.getText(path).insertEmbed(0,{html:'<script>'}),
    doc=>doc.getMap(path).set('texte','non'),
    doc=>doc.getArray(path).insert(0,[new Y.Map()]),
    doc=>doc.getText('text').insert(0,'hors tâche')
  ]){
    const doc=new Y.Doc()
    manipulate(doc)
    const state=Y.encodeStateAsUpdate(doc)
    doc.destroy()
    assert.throws(()=>read(state))
    assert.throws(()=>merge(null,Buffer.concat([Buffer.from(id,'hex'),state])))
  }
})

test('Trois clients au plafond, réduction et refus de croissance',()=>{
  const updates=['a','b','c'].map(c=>edit(null,c.repeat(12000)))
  const state=updates.reduce(merge,null)
  assert.equal(read(state).length,36000)
  assert.throws(()=>merge(state,edit(null,'d')))
  assert.throws(()=>edit(state,read(state)+'d'))
  const next=read(state).slice(1)
  assert.equal(read(merge(state,edit(state,next))),next)
  assert.equal(read(merge(state,edit(state,'court'))),'court')
})

test('Relecture des fragments de milieu et des horloges non nulles',()=>{
  let state=initial('abcdef')
  for(const value of ['abc🌿def','ab🌿ef','ab🌳ef','abxy🌳ef','ay🌳f','af']){
    state=merge(state,edit(state,value))
    assert.equal(read(state),value)
    assert(Y.decodeUpdate(state).structs.some(item=>item.id.clock>0))
  }
})
