import test from 'node:test'
import assert from 'node:assert/strict'
import {createBoard,validateBoard,milestoneProgress} from '../../portable/team/board.mjs'
import {createProject,addTask,updateTask} from '../../portable/team/tasks.mjs'

function fixture(){
  const project=createProject()
  addTask(project,{title:'Préparer'})
  addTask(project,{title:'Publier',status:'done'})
  const milestone={id:'a'.repeat(32),title:'Livraison',due:'2028-02-29',tasks:project.tasks.map(t=>t.id)}
  const board=createBoard()
  board.milestones.push(milestone)
  return {project,board,milestone}
}

test('Ordre indépendant, progression liée aux tâches actives et restauration',()=>{
  const {project,board,milestone}=fixture()
  board.columns.reverse()
  assert.equal(validateBoard(board,project),board)
  assert.deepEqual(createBoard(),{columns:['todo','doing','done'],milestones:[]})
  assert.deepEqual(milestoneProgress(project,milestone),{done:1,total:2})
  const [id]=milestone.tasks
  updateTask(project,id,1,{archived:true})
  validateBoard(board,project)
  assert.deepEqual(milestoneProgress(project,milestone),{done:1,total:1})
  updateTask(project,id,2,{archived:false,status:'done'})
  assert.deepEqual(milestoneProgress(project,milestone),{done:2,total:2})
  milestone.tasks=[]
  validateBoard(board,project)
  assert.deepEqual(milestoneProgress(project,milestone),{done:0,total:0})
})

test('Champs inconnus, calendriers invalides, doublons et références absentes',()=>{
  const {project,board,milestone}=fixture()
  const reject=patch=>assert.throws(()=>validateBoard({...board,...patch},project),{status:400})
  reject({extra:true})
  for(const columns of [['todo','todo','done'],['todo','doing'],['todo','doing','later']]) reject({columns})
  reject({milestones:[milestone,{...milestone}]})
  for(const patch of [{id:'a'},{title:' '},{title:'\ud800'},{title:'a'.repeat(513)},{unknown:true},
    {tasks:[...milestone.tasks,milestone.tasks[0]]},{tasks:['f'.repeat(32)]},{due:''},{due:'2029-02-29'},
    {due:'0000-01-01'},{due:'2027-12-01T00:00:00Z'}])
    reject({milestones:[{...milestone,...patch}]})
})

test('Plafond en octets UTF-8 distinct du nombre de caractères',()=>{
  const {project,board,milestone}=fixture()
  board.milestones=Array.from({length:40},(_,i)=>({...milestone,id:i.toString(16).padStart(32,'0'),
    tasks:[],title:'界'.repeat(400)}))
  assert(JSON.stringify(board).length<45000)
  assert(Buffer.byteLength(JSON.stringify(board))>45000)
  assert.throws(()=>validateBoard(board,project))
  for(const item of board.milestones) item.title='a'.repeat(400)
  validateBoard(board,project)
})

test('Suppression par exclusion sans effacer les tâches et années séculaires',()=>{
  const {project,board,milestone}=fixture()
  const before=structuredClone(project)
  const second={...milestone,id:'b'.repeat(32),due:'2000-02-29'}
  board.milestones.push(second)
  validateBoard(board,project)
  second.due='2100-02-29'
  assert.throws(()=>validateBoard(board,project))
  board.milestones=board.milestones.filter(item=>item.id!==second.id)
  assert.deepEqual(validateBoard(board,project).milestones,[milestone])
  assert.deepEqual(project,before)
})
