// Shared board metadata. Tasks remain the sole source of status and progress.
const columns=['todo','doing','done']
const encoder=new TextEncoder()
function check(ok){
  if(!ok) throw Object.assign(Error('Tableau ou jalon invalide, ou limite dépassée.'),{status:400})
}
function fields(item,names){
  check(item && Object.getPrototypeOf(item)===Object.prototype &&
    Reflect.ownKeys(item).length===names.length && names.every(name=>Object.hasOwn(item,name)))
}
function list(items,max){
  check(Array.isArray(items) && items.length<=max && Reflect.ownKeys(items).length===items.length+1)
}
function identifier(id){
  check(typeof id==='string' && /^[a-f0-9]{32}$/.test(id))
}

export function createBoard(){
  return {columns:[...columns],milestones:[]}
}

export function validateBoard(board,project){
  fields(board,['columns','milestones'])
  list(board.columns,3)
  check(board.columns.length===3 && columns.every(status=>board.columns.includes(status)))
  list(board.milestones,128)
  check(Array.isArray(project?.tasks) && project.tasks.length<=1024)
  const tasks=new Set()
  for(const task of project.tasks){
    identifier(task.id)
    check(!tasks.has(task.id))
    tasks.add(task.id)
  }
  const seen=new Set()
  for(const milestone of board.milestones){
    fields(milestone,['id','title','due','tasks'])
    const {id,title,due,tasks:refs}=milestone
    identifier(id)
    check(!seen.has(id))
    seen.add(id)
    check(typeof title==='string' && title.trim() && title.length<=512 &&
      title.isWellFormed() && !/[\x00-\x1f\x7f]/.test(title))
    check(typeof due==='string' && /^\d{4}-\d\d-\d\d$/.test(due) && !due.startsWith('0000'))
    const date=new Date(due+'T00:00:00Z')
    check(Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===due)
    list(refs,1024)
    check(new Set(refs).size===refs.length)
    for(const ref of refs) check(tasks.has(ref))
  }
  check(encoder.encode(JSON.stringify(board)).length<=45000)
  return board
}

export function milestoneProgress(project,milestone){
  // Keep the reference when a task is archived so restoring it also restores
  // its membership. Match the project counters by counting active tasks only.
  const refs=new Set(milestone.tasks)
  let done=0,total=0
  for(const task of project.tasks){
    if(task.archived || !refs.has(task.id)) continue
    total++
    if(task.status==='done') done++
  }
  return {done,total}
}
