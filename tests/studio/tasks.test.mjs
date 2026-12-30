import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  createProject,moveTask,addTask,updateTask,viewTasks,progress,commentTask,archiveProject,
  stringifyProject,parseProject
} from './tasks.js'

test('Une tâche, trois vues, nouvelle date et ordre stable sans doublon',()=>{
  const p=createProject()
  const first=addTask(p,{title:'Relire',assignee:'Alice',due:'2028-02-29',priority:'high'})
  const next=addTask(p,{title:'Valider',assignee:'Bob',due:'2028-03-01'})
  assert.deepEqual(viewTasks(p,'list','Alice'),[first])
  assert.deepEqual(viewTasks(p,'calendar'),[first,next])
  const edited=updateTask(p,first.id,1,{due:'2028-03-02',status:'doing',order:2})
  for(const view of ['list','board','calendar']){
    const tasks=viewTasks(p,view)
    assert.equal(tasks.length,2)
    assert.equal(tasks[1],edited)
    assert.equal(tasks[1].id,first.id)
  }
  const before=stringifyProject(p)
  assert.throws(()=>updateTask(p,first.id,1,{assignee:'Bob'}),{status:409})
  assert.throws(()=>updateTask(p,first.id,2,{due:'2029-02-29'}),{status:400})
  assert.throws(()=>updateTask(p,first.id,2,{status:'unknown'}),{status:400})
  assert.equal(stringifyProject(p),before)
})

test('Fil append-only, rôles simulés et archivage réversible',()=>{
  const p=createProject()
  const a=addTask(p,{title:'A',status:'done'})
  const b=addTask(p,{title:'B'})
  assert.throws(()=>addTask(p,{title:'C'},'reader'),{status:403})
  assert.throws(()=>updateTask(p,a.id,1,{due:''},'commenter'),{status:403})
  assert.throws(()=>commentTask(p,a.id,1,'Note','reader'),{status:403})
  const note=commentTask(p,a.id,1,'Note','commenter')
  assert.deepEqual(note.comments,['Note'])
  assert.throws(()=>note.comments.pop())
  assert.throws(()=>updateTask(p,a.id,2,{comments:[]}))
  assert.deepEqual(progress(p),{done:1,total:2})
  updateTask(p,b.id,1,{archived:true})
  assert.deepEqual(progress(p),{done:1,total:1})
  assert.throws(()=>archiveProject(p,p.revision,true,'editor'),{status:403})
  assert.throws(()=>archiveProject(p,p.revision-1,true,'admin'),{status:409})
  archiveProject(p,p.revision,true,'admin')
  assert.throws(()=>commentTask(p,a.id,2,'Suite','editor'),{status:409})
  archiveProject(p,p.revision,false,'admin')
  updateTask(p,b.id,2,{archived:false})
  assert.deepEqual(progress(p),{done:1,total:2})
})

test('Sous-tâches et dépendances sans cycle, même entre types de lien',()=>{
  const p=createProject()
  const a=addTask(p,{title:'A'})
  const b=addTask(p,{title:'B',parent:a.id})
  const deps=[b.id]
  const c=addTask(p,{title:'C',depends:deps})
  deps.length=0
  assert.deepEqual(c.depends,[b.id])
  const before=stringifyProject(p)
  for(const patch of [{depends:[a.id]},{depends:[c.id]},{parent:b.id},{depends:['absent']}]){
    assert.throws(()=>updateTask(p,b.id,1,patch))
    assert.equal(stringifyProject(p),before)
  }
})

test('JSON v1 indépendant, quotas, références et refus des droits importés',()=>{
  const p=createProject('Plan : "test"')
  addTask(p,{title:'Vérifier 🌻'})
  const source=stringifyProject(p)
  assert.deepEqual(parseProject(source),p)
  for(const mutate of [
    d=>d.role='admin',d=>d.tasks[0].rights=['editor'],d=>d.v=2,d=>d.tasks.push(d.tasks[0]),
    d=>d.tasks[0].title='a'.repeat(513),d=>d.tasks[0].parent='inconnu',d=>d.tasks[0].revision=0
  ]){
    const copy=JSON.parse(source)
    mutate(copy)
    assert.throws(()=>parseProject(JSON.stringify(copy)))
  }
  assert.throws(()=>parseProject(source.replace('"v":1','"v":2,"v":1')))
  assert.throws(()=>parseProject(' '.repeat(2097152)+source))
  assert.equal(stringifyProject(p),source)
})

test('Déplacement atomique au clavier ou par dépôt',()=>{
  const project=createProject()
  const a=addTask(project,{title:'A'})
  const b=addTask(project,{title:'B'})
  assert.throws(()=>moveTask(project,b.id,1,'todo',a.id,'reader'),{status:403})
  moveTask(project,b.id,1,'todo',a.id,'editor')
  assert.deepEqual(viewTasks(project,'board').map(t=>t.title),['B','A'])
  assert.throws(()=>moveTask(project,a.id,1,'done',null,'editor'),{status:409})
  moveTask(project,a.id,2,'done',null,'editor')
  assert.equal(progress(project).done,1)
})
