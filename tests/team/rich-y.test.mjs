import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from '../../portable/team/yjs.mjs'
import {readRich,createRich,changeRich,checkRichUpdate} from '../../portable/team/rich-y.mjs'

function replica(t){
  const doc=new Y.Doc()
  t.after(()=>doc.destroy())
  return doc
}
function sync(a,b){
  const delta=Y.encodeStateAsUpdate(a,Y.encodeStateVector(b))
  checkRichUpdate(delta)
  Y.applyUpdate(b,delta)
  return readRich(b)
}

test('Départ déterministe, ajouts concurrents et édition de cellules indépendantes',t=>{
  const a=replica(t),b=replica(t)
  a.getText('text')
  assert.equal(readRich(a),null)
  const {id}=createRich(a).blocks[0]
  createRich(b)
  assert.deepEqual(Y.encodeStateAsUpdate(a),Y.encodeStateAsUpdate(b))
  for(const [doc,type,value] of [[a,'table','A'],[b,'list','B']]){
    changeRich(doc,{add:type})
    changeRich(doc,{id,index:0,length:0,value})
  }
  sync(a,b)
  const state=sync(b,a)
  assert.deepEqual(state,readRich(b))
  assert.match(state.blocks[0].text,/^(AB|BA)$/)
  const table=state.blocks.find(x=>x.type==='table')
  const list=state.blocks.find(x=>x.type==='list')
  const edit=(doc,block,row,value,extra={})=>changeRich(doc,{id:block.id,index:0,length:0,row,value,...extra})
  edit(a,table,0,'A',{column:1})
  edit(b,table,1,'B',{column:0})
  edit(b,list,2,'C')
  sync(b,a)
  const final=sync(a,b)
  assert.deepEqual(final,readRich(a))
  assert.deepEqual(final.blocks.find(x=>x.type==='table').rows,[['','A'],['B','']])
  assert.deepEqual(final.blocks.find(x=>x.type==='list').items,['','','C'])
  const c=replica(t)
  assert.deepEqual(sync(a,c),final)
})

test('Remplacement UTF-16, suppression, bornes et conservation en cas de refus',t=>{
  const a=replica(t),b=replica(t)
  createRich(a)
  const {id}=changeRich(a,{add:'heading'}).blocks[1]
  const edit=(index,length,value)=>changeRich(a,{id,index,length,value})
  const prior=edit(0,0,'🌿abc')
  sync(a,b)
  for(const bad of [()=>edit(1,1,''),()=>edit(0,0,'x'.repeat(64000)),()=>edit(0,0,'\0'),
    ()=>edit(0,0,'\udfff'),()=>edit(0,20,''),()=>changeRich(a,{add:'image'}),()=>createRich(a)])
    assert.throws(bad)
  assert.deepEqual(readRich(a),prior)
  edit(2,2,'Z')
  assert.equal(sync(a,b).blocks[1].text,'🌿Zc')
  edit(0,4,'')
  assert.equal(sync(a,b).blocks[1].text,'')
  checkRichUpdate(Y.encodeStateAsUpdate(a))
})

test('Refus de mélange TXT, métadonnées, corps tronqués et queues parasites',t=>{
  const plain=replica(t)
  plain.getText('text').insert(0,'secret')
  assert.equal(readRich(plain),null)
  assert.throws(()=>createRich(plain))
  assert.throws(()=>checkRichUpdate(Y.encodeStateAsUpdate(plain)))
  const rich=replica(t)
  createRich(rich)
  const bytes=Y.encodeStateAsUpdate(rich)
  for(const bad of [bytes.slice(0,-1),Uint8Array.of(...bytes,0),Uint8Array.of(0,0)])
    assert.throws(()=>checkRichUpdate(bad))
  for(const mutate of [
    d=>d.getArray('rich').delete(0),
    d=>d.getArray('rich').push(['paragraph:'+'0'.repeat(32)]),
    d=>d.getText('rich:'+'f'.repeat(32)+':0').insert(0,'caché'),
    d=>d.getMap('hidden').set('x',true),
    d=>Y.applyUpdate(d,Y.encodeStateAsUpdate(plain)),
    d=>d.getText('rich:'+'0'.repeat(32)+':0').insert(0,'caché',{bold:true})
  ]){
    const candidate=replica(t)
    Y.applyUpdate(candidate,bytes)
    mutate(candidate)
    assert.throws(()=>readRich(candidate))
  }
})

test('Trois éditions au plafond fusionnent et restent réductibles',t=>{
  const docs=[replica(t),replica(t),replica(t)]
  for(const doc of docs){
    const {id}=createRich(doc).blocks[0]
    changeRich(doc,{id,index:0,length:0,value:'a'.repeat(64000)})
  }
  sync(docs[1],docs[0])
  const {id,text}=sync(docs[2],docs[0]).blocks[0]
  assert.equal(text.length,192000)
  assert.throws(()=>changeRich(docs[0],{id,index:0,length:0,value:'x'}))
  changeRich(docs[0],{id,index:0,length:1,value:''})
  changeRich(docs[0],{id,index:0,length:128000,value:''})
  assert.equal(sync(docs[0],docs[1]).blocks[0].text.length,63999)
})
