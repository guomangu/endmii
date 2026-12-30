// Shared by the isolated studio and collaborative client. A role is supplied by the caller, never by imported data.
const statuses=['todo','doing','done']
const editable=['title','assignee','priority','status','due','parent','depends','order','archived']
const taskFields=['id','revision','comments',...editable]
const maxBytes=2*1024*1024

function check(ok,status=400){
  if(!ok) throw Object.assign(Error(status===409?'Révision périmée ou projet archivé.'
    :status===403?'Droits insuffisants.':'Projet invalide ou limite dépassée.'),{status})
}
function fields(value,allowed,partial=false){
  check(value && Object.getPrototypeOf(value)===Object.prototype)
  const keys=Object.keys(value)
  check((partial ? keys.length>0 : keys.length===allowed.length) && keys.every(key=>allowed.includes(key)))
}
function text(value,max,optional=false){
  check(typeof value==='string' && value.length<=max && (optional || value.trim()) &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(value))
}
function bounded(source){
  check(typeof source==='string' && source.length<=maxBytes && new TextEncoder().encode(source).length<=maxBytes)
  return source
}
function positive(value){
  check(Number.isSafeInteger(value) && value>0)
}
function validate(project){
  fields(project,['v','title','revision','archived','tasks'])
  check(project.v===1 && typeof project.archived==='boolean')
  positive(project.revision)
  text(project.title,512)
  check(Array.isArray(project.tasks) && project.tasks.length<=1024)
  const prerequisites=new Map()
  for(const task of project.tasks){
    fields(task,taskFields)
    const {id,title,assignee,priority,status,due,order,parent,depends,comments}=task
    check(typeof id==='string' && /^[a-f0-9]{32}$/.test(id) && !prerequisites.has(id))
    positive(task.revision)
    check(typeof task.archived==='boolean' && Number.isSafeInteger(order) && order>=0)
    text(title,512)
    text(assignee,128,true)
    check(statuses.includes(status) && ['low','normal','high'].includes(priority))
    if(due!==''){
      check(typeof due==='string' && /^\d{4}-\d\d-\d\d$/.test(due) && !due.startsWith('0000'))
      const date=new Date(due+'T00:00:00Z')
      check(Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===due)
    }
    check(parent===null || typeof parent==='string')
    check(Array.isArray(depends) && depends.length<=64 && new Set(depends).size===depends.length)
    check(Array.isArray(comments) && comments.length<=128)
    for(const comment of comments) text(comment,4096)
    prerequisites.set(id,[...depends])
  }
  // A parent waits for its children. Detect cycles crossing both edge types.
  for(const task of project.tasks){
    if(task.parent===null) continue
    check(prerequisites.has(task.parent))
    prerequisites.get(task.parent).push(task.id)
  }
  const visiting=new Set(), visited=new Set()
  function visit(id){
    if(visited.has(id)) return
    check(prerequisites.has(id) && !visiting.has(id))
    visiting.add(id)
    for(const target of prerequisites.get(id)) visit(target)
    visiting.delete(id)
    visited.add(id)
  }
  for(const id of prerequisites.keys()) visit(id)
  return project
}
function freezeTask(task){
  return Object.freeze({...task,depends:Object.freeze([...task.depends]),comments:Object.freeze([...task.comments])})
}

export function createProject(title='Projet'){
  return validate({v:1,title,revision:1,archived:false,tasks:[]})
}
export function stringifyProject(project){
  return bounded(JSON.stringify(validate(project)))
}
export function parseProject(source){
  const project=validate(JSON.parse(bounded(source)))
  // Reject duplicate properties, including escaped aliases silently merged by JSON.parse.
  let count=0, quoted=false
  for(let i=0;i<source.length;i++){
    if(quoted && source[i]==='\\') i++
    else if(source[i]==='"') quoted=!quoted
    else if(!quoted && source[i]===':') count++
  }
  check(count===5+taskFields.length*project.tasks.length)
  project.tasks=project.tasks.map(freezeTask)
  return project
}

function writable(project,role,comment=false){
  check(role==='editor' || role==='admin' || comment && role==='commenter',403)
  check(!project.archived,409)
}
function commit(project,index,task){
  const tasks=project.tasks.slice()
  tasks[index]=task
  const revision=project.revision+1
  stringifyProject({...project,tasks,revision})
  tasks[index]=freezeTask(task)
  Object.assign(project,{tasks,revision})
  return tasks[index]
}

export function addTask(project,input,role='editor',id=crypto.randomUUID().replaceAll('-','')){
  writable(project,role)
  fields(input,editable,true)
  return commit(project,project.tasks.length,{id,revision:1,status:'todo',assignee:'',priority:'normal',
    due:'',order:project.tasks.length,parent:null,depends:[],comments:[],archived:false,...input})
}
function current(project,id,revision){
  const index=project.tasks.findIndex(task=>task.id===id)
  check(index!==-1 && project.tasks[index].revision===revision,409)
  return index
}
export function updateTask(project,id,revision,patch,role='editor'){
  writable(project,role)
  fields(patch,editable,true)
  const index=current(project,id,revision)
  return commit(project,index,{...project.tasks[index],...patch,revision:revision+1})
}
export function commentTask(project,id,revision,comment,role='editor'){
  writable(project,role,true)
  const index=current(project,id,revision)
  const task=project.tasks[index]
  return commit(project,index,{...task,comments:[...task.comments,comment],revision:revision+1})
}
export function archiveProject(project,revision,archived,role='admin'){
  check(role==='admin',403)
  check(project.revision===revision,409)
  const next={...project,archived,revision:revision+1}
  stringifyProject(next)
  return Object.assign(project,next)
}

export function viewTasks(project,view='list',assignee){
  check(['list','board','calendar'].includes(view))
  const tasks=project.tasks.filter(t=>!t.archived && (assignee===undefined || t.assignee===assignee))
  return tasks.sort((a,b)=>{
    if(view==='board' && a.status!==b.status) return statuses.indexOf(a.status)-statuses.indexOf(b.status)
    if(view==='calendar' && a.due!==b.due) return (a.due||'~')<(b.due||'~')?-1:1
    return a.order-b.order
  })
}
export function progress(project){
  const tasks=viewTasks(project)
  return {done:tasks.filter(task=>task.status==='done').length,total:tasks.length}
}

// Change the position and status atomically. Only the affected tasks advance.
export function moveTask(project,id,revision,status,before,role){
  writable(project,role)
  const task=project.tasks[current(project,id,revision)]
  check(statuses.includes(status) && !task.archived)
  const lane=viewTasks(project,'board').filter(t=>t.id!==id && t.status===status)
  const index=before===null ? lane.length : lane.findIndex(t=>t.id===before)
  check(index>=0,409)
  lane.splice(index,0,task)
  const order=new Map(lane.map((item,i)=>[item.id,i]))
  const tasks=project.tasks.map(item=>{
    if(!order.has(item.id) || (item.status===status && item.order===order.get(item.id))) return item
    return freezeTask({...item,order:order.get(item.id),status,revision:item.revision+1})
  })
  const next={...project,tasks,revision:project.revision+1}
  stringifyProject(next)
  Object.assign(project,next)
}
