import {test} from 'node:test'
import assert from 'node:assert/strict'
import {projectTrash,trashSelection,validateTrash} from '../trash.js'
import {projectMoves} from '../clipboard.js'

const id=n=>n.toString(16).padStart(64,'0')
const item=(n,parent,size)=>({id:id(n),name:'homonyme',parent:parent?id(parent):'',folder:size===undefined,size:size??0})
const tree=[item(1),item(2,1),item(3,2,7),item(4,1,8),item(5,0,9),item(6,0)]
const event=(n,target,restore)=>({v:1,op:'profile',clock:n,id:id(n),target:id(n),value:null,
  trash:restore?{id:id(target),restore:id(restore)}:{id:id(target)}})
const ids=items=>items.map(row=>row.id)

test('sélection unique, descendants compris, homonymes et dossiers vides',()=>{
  const selected=[3,1,2,1,6].map(id)
  const expected={ids:[id(1),id(6)],count:5,files:2,folders:3,bytes:15}
  assert.deepEqual(trashSelection(tree,selected),expected)
  assert.deepEqual(trashSelection(tree,new Set(selected)),expected)
  for(const invalid of [[],[id(8)],[id(1),id(8)],null]) assert.throws(()=>trashSelection(tree,invalid))
  assert.throws(()=>trashSelection([...tree,tree[0]],selected))
  assert.throws(()=>trashSelection([item(1,2),item(2,1)],[id(1)]))
  const large=Array.from({length:4096},(_,i)=>item(i+1,0,2**41))
  assert.throws(()=>trashSelection(large,ids(large)))
})

test('restauration causale idempotente et suppression concurrente conservée',()=>{
  const events=[event(10,1),event(11,1),event(12,1,10),event(13,1,10)]
  const before=structuredClone(tree)
  const pending=projectTrash(tree,events)
  assert.deepEqual(projectTrash(tree,[...events].reverse()),pending)
  assert.deepEqual(ids(pending.entries),[id(5),id(6)])
  assert.deepEqual(pending.trash,[{...tree[0],deletionIds:[id(11)],count:4,files:2,folders:2,bytes:15}])
  assert.deepEqual(projectTrash(tree,[...events,event(14,1,11)]),{entries:tree,trash:[]})
  assert.deepEqual(tree,before)
})

test('sous-arbre supprimé séparément et déplacements appliqués avant la corbeille',()=>{
  const events=[event(11,2),event(12,1)]
  const pending=projectTrash(tree,events)
  assert.deepEqual(ids(pending.entries),[id(5),id(6)])
  assert.deepEqual(pending.trash,[{...tree[0],deletionIds:[id(12)],count:2,files:1,folders:1,bytes:8}])
  const restored=projectTrash(tree,[...events,event(13,1,12)])
  assert.deepEqual(ids(restored.entries),[1,4,5,6].map(id))
  assert.deepEqual(ids(restored.trash),[id(2)])
  const moved=projectMoves(tree,[{id:id(2),parent:id(6),name:'déplacé'}])
  assert.deepEqual(ids(projectTrash(moved,[event(11,1)]).entries),ids(moved.filter(e=>![id(1),id(4)].includes(e.id))))
})

test('refus des extensions ambiguës, références absentes et restaurations croisées',()=>{
  const original=event(10,1)
  for(const fields of [{target:id(2)},{move:{}},{value:{}},{trash:{id:id(1),other:false}},
    {op:'add'},{trash:{id:id(1),restore:null}},{trash:{id:id(10)}}])
    assert.throws(()=>validateTrash({...original,...fields}))
  for(const events of [[original,original],[event(12,1,9)],[event(10,7)],[event(1,2)],
    [original,event(12,2,10)],[original,event(9,1,10)],[original,event(12,1,10),event(13,1,12)]])
    assert.throws(()=>projectTrash(tree,events))
})

test('10 000 choix imbriqués résolus en une racine',()=>{
  const entries=[item(1),...Array.from({length:9999},(_,i)=>item(i+2,1,1))]
  assert.deepEqual(trashSelection(entries,ids(entries)),{ids:[id(1)],count:10000,files:9999,folders:1,bytes:9999})
  assert.equal(projectTrash(entries,[event(10001,1)]).trash[0].count,10000)
})

test('un ancien client ne peut pas extraire un descendant après suppression',async()=>{
  const {projection}=await import('../engine.js')
  const adds=tree.map((entry,i)=>({...entry,v:1,clock:i+1,op:'add',type:'',modified:0,secret:entry.folder?'':id(100+i)}))
  const move=(n,target,parent)=>{
    const {trash,...record}=event(n,target)
    return {...record,move:{id:id(target),parent:id(parent),name:'déplacé'}}
  }
  const visible=(...events)=>ids(projection([...adds,...events].reverse())).sort()
  const deletion=event(10,1)
  assert.deepEqual(visible(move(9,2,6),deletion),[2,3,5,6].map(id))
  assert.deepEqual(visible(deletion,move(11,2,6),move(12,4,6)),[5,6].map(id))
  assert.deepEqual(visible(move(8,2,6),move(9,2,1),deletion,move(11,3,6)),[5,6].map(id))
  const second=event(11,1),restore=event(12,1,10)
  assert.deepEqual(visible(deletion,second,restore,move(13,2,6)),[5,6].map(id))
  assert.deepEqual(visible(deletion,restore,move(13,2,6),event(14,1)),[2,3,5,6].map(id))
})
