import test from 'node:test'
import assert from 'node:assert/strict'
import {historyState} from './history-state.mjs'
import {createProject,addTask,commentTask} from '../../portable/team/tasks.mjs'
import {createBoard} from '../../portable/team/board.mjs'

const hidden='KIT-PRIVÉ'
const id='a'.repeat(32),hash='b'.repeat(64)
const link={space:'c'.repeat(64),revision:'d'.repeat(64),id:hash}
function fixture(){
  const project=createProject('Projet')
  addTask(project,{title:'Écrire'},'editor',id)
  commentTask(project,id,1,'Idem')
  commentTask(project,id,2,'Idem')
  const board=createBoard()
  board.milestones.push({id:'e'.repeat(32),title:'Livraison',due:'2028-02-29',tasks:[id]})
  return {project,board,calendar:{revision:1,events:[]},privateKey:hidden,
    description:()=>({text:'Description',state:Buffer.from(hidden)}),
    taskComments:()=>['alice','bob'].map(author=>({author,text:'Idem'})),taskLink:()=>link}
}

test('Texte, blocs riches et annotations sans PDF ni secrets',()=>{
  assert.equal(historyState({text:'Texte',token:hidden}),null)
  const rich={v:2,title:'Titre',blocks:[{id,type:'table',rows:[['A','B'],['C','D']]}]}
  assert.deepEqual(historyState({rich:{...rich,keys:hidden}}),{kind:'rich',rich})
  const source={name:'Origine.guuu.json',format:'rich',revision:hash}
  const imported=historyState({rich,source:{...source,privateKey:hidden,token:hidden}})
  assert.deepEqual(imported,{kind:'rich',rich,source})
  assert(!JSON.stringify(imported).includes(hidden))
  for(const patch of [{format:'md'},{name:'../erreur.guuu.json'},{revision:'invalide'}])
    assert.throws(()=>historyState({rich,source:{...source,...patch}}))
  assert.throws(()=>historyState({rich:{...rich,title:undefined},source}))
  const pdf={hash,pages:[[0,0,10,20]],notes:[{hash,page:1,x:1,y:2,text:'Avis'}],authors:['alice']}
  const state=historyState({pdf:{...pdf,bytes:Buffer.from(hidden),token:hidden}})
  assert.deepEqual(state,{kind:'pdf',pdf})
  state.pdf.notes[0].text='Changé'
  assert.equal(pdf.notes[0].text,'Avis')
  assert.throws(()=>historyState({pdf:{...pdf,authors:[]}}))
  assert.throws(()=>historyState({pdf,rich}))
})

test('Projet, chronologie des auteurs et indépendance de la projection',()=>{
  const client=fixture()
  const result=historyState(client)
  assert.equal(result.kind,'project')
  assert.equal(result.project.tasks[0].comments,undefined)
  assert.deepEqual(result.details,[{id,description:'Description',comments:client.taskComments(),link}])
  assert.equal(client.project.tasks[0].comments.length,2)
  assert.deepEqual(result.calendar,client.calendar)
  assert.deepEqual(result.board,client.board)
  assert(!JSON.stringify(result).includes(hidden))
  result.board.milestones[0].tasks.pop()
  result.details[0].link.id='test'
  assert.equal(client.taskLink(id).id,hash)
  assert.deepEqual(client.board.milestones[0].tasks,[id])
})

test('Refus des données incohérentes ou hors limites, marge de fusion respectée',()=>{
  const client=fixture()
  for(const patch of [{description:()=>({text:'x'.repeat(36001)})},{taskLink:()=>({...link,token:hidden})},
    {taskComments:()=>[]},{project:{...client.project,privateKey:hidden}},{calendar:{revision:-1,events:[]}}])
    assert.throws(()=>historyState({...client,...patch}))
  assert.equal(historyState({...client,description:()=>({text:'x'.repeat(36000)})}).details[0].description.length,36000)
  const rich={v:1,blocks:[{id,type:'paragraph',text:'x'.repeat(192000)}]}
  assert.deepEqual(historyState({rich}).rich,rich)
  rich.blocks[0].text+='x'
  assert.throws(()=>historyState({rich}))
})
