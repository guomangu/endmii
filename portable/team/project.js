import {viewTasks} from './tasks.mjs'

const statuses={todo:'À faire',doing:'En cours',done:'Terminée'}
const priorities={low:'Basse',normal:'Normale',high:'Haute'}
const date=value=>value ? value.split('-').reverse().join('/') : 'Sans échéance'

function node(tag,id,text){
  const el=document.createElement(tag)
  if(id) el.id='project-'+id
  if(text!==undefined) el.textContent=text
  return el
}
function button(id,text,click){
  const el=node('button',id,text)
  el.type='button'
  el.onclick=click
  return el
}
function description(task){
  return [task.assignee || 'Non attribuée',statuses[task.status],date(task.due),
    'Priorité '+priorities[task.priority].toLowerCase(),'Ordre '+task.order].join(' · ')
}

export function projectPanel(root,{device,save}){
  let project,editable=false,editing,busy=false,conflict=false,closed=false,revision
  const title=node('h2','heading')
  const message=node('p','message')
  message.setAttribute('role','status')
  const create=button('new','Nouvelle tâche',()=>open())
  const form=node('form','form')
  form.autocomplete='off'
  form.hidden=true
  const heading=node('h3')
  const fields=node('div','fields')
  function field(id,label,choices){
    const wrapper=node('label',null,label)
    const input=node(choices?'select':'input',id)
    if(choices) for(const [key,value] of Object.entries(choices)) input.add(new Option(value,key))
    wrapper.append(input)
    fields.append(wrapper)
    return input
  }
  const inputs={
    title:field('title','Titre'),
    assignee:field('assignee','Appareil responsable'),
    priority:field('priority','Priorité',priorities),
    status:field('status','État',statuses),
    due:field('due','Échéance'),
    order:field('order','Ordre')
  }
  inputs.title.required=true
  inputs.title.maxLength=512
  inputs.assignee.maxLength=128
  inputs.due.type='date'
  inputs.due.max='9999-12-31'
  inputs.order.type='number'
  inputs.order.min='0'
  inputs.order.max=String(Number.MAX_SAFE_INTEGER)
  inputs.order.required=true
  const remote=node('div','conflict')
  remote.setAttribute('role','alert')
  const difference=node('p','remote')
  const copy=button('copy','Conserver les deux tâches',()=>submit(true))
  const reload=button('reload','Charger la version distante',()=>{
    const task=latest()
    if(!busy && task && confirm('Remplacer votre saisie par la version distante ?')) open(task,true)
  })
  remote.append(difference,copy,reload)
  const publish=node('button','save','Enregistrer')
  publish.type='submit'
  const cancel=button('cancel','Fermer',()=>{
    if(!busy && (!dirty() || confirm('Abandonner cette saisie non enregistrée ?'))) reset()
  })
  const warning=node('p','warning','Lecture seule. Copiez votre saisie avant de fermer ce formulaire.')
  form.append(heading,fields,warning,remote,publish,cancel)
  form.onsubmit=event=>{event.preventDefault();void submit(false)}
  const mine=node('div','mine'), board=node('div','board'), calendar=node('div','calendar')
  root.classList.add('project-panel')
  root.replaceChildren(title,create,message,form,node('h3',null,'Mes tâches · '+device),mine,
    node('h3',null,'Tableau'),board,node('h3',null,'Agenda'),calendar)

  function values(){
    return Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]))
  }
  function dirty(){
    return busy || !!editing && JSON.stringify(values())!==editing.original
  }
  function latest(){
    return project?.tasks.find(task=>task.id===editing?.id)
  }
  function reset(){
    editing=null
    conflict=false
    form.hidden=true
    form.reset()
    difference.textContent=''
    message.textContent=''
  }
  function open(task,replace=false){
    if(closed || busy || !project || (!task && !editable)) return
    if(!replace && dirty()){
      message.textContent='Enregistrez ou fermez la saisie en cours avant de changer de tâche.'
      return
    }
    const source=task ?? {title:'',assignee:device,priority:'normal',status:'todo',due:'',order:project.tasks.length}
    for(const [key,el] of Object.entries(inputs)) el.value=source[key]
    editing={id:task?.id,revision:task?.revision,original:JSON.stringify(values())}
    heading.textContent=task?'Détails de la tâche':'Nouvelle tâche'
    conflict=false
    message.textContent=''
    form.hidden=false
    controls()
    inputs.title.focus()
  }
  function controls(){
    create.hidden=!editable
    create.disabled=busy
    if(!editing) return
    const current=latest()
    const stale=editing.id && (!current || current.revision!==editing.revision)
    remote.hidden=!stale && !conflict
    if(!remote.hidden){
      difference.textContent=stale && current
        ? 'Version distante '+current.revision+' · '+current.title+' · '+description(current)
        : 'Modification concurrente. Votre saisie est conservée. Attendez la version distante ou créez une autre tâche.'
    }
    reload.disabled=busy || !stale || !current
    copy.disabled=busy || !editable
    publish.hidden=!remote.hidden || !editable
    publish.disabled=cancel.disabled=busy
    warning.hidden=editable
    for(const input of Object.values(inputs)){
      if(input.tagName==='SELECT') input.disabled=busy || !editable
      else input.readOnly=busy || !editable
    }
  }
  async function submit(asCopy){
    if(closed || busy || !editing || !editable || (!asCopy && !remote.hidden)) return
    if(!form.reportValidity()) return
    const input={...values(),order:inputs.order.valueAsNumber}
    if(!input.title.trim()){
      message.textContent='Saisissez un titre.'
      return
    }
    const request=asCopy || !editing.id ? {input} : {id:editing.id,revision:editing.revision,input}
    busy=true
    controls()
    message.textContent='Enregistrement en cours…'
    try{
      await save(request)
      if(closed) return
      reset()
      message.textContent=asCopy?'Les deux tâches sont conservées.':'Tâche enregistrée.'
    }catch(error){
      if(closed) return
      conflict=error?.code==='TASK_CONFLICT'
      message.textContent=conflict?'Conflit de versions.':'Enregistrement non confirmé. Votre saisie est conservée.'
    }finally{
      busy=false
      if(!closed) controls()
    }
  }
  function cards(parent,tasks){
    if(!tasks.length) parent.append(node('p',null,'Aucune tâche'))
    for(const task of tasks){
      const card=button(null,task.title,()=>open(task))
      card.dataset.id=task.id
      card.className='project-card'
      card.append(node('small',null,description(task)))
      parent.append(card)
    }
  }
  function render(next,writable){
    if(closed) return
    project=next
    editable=!!writable && !!project && !project.archived
    controls()
    if(!project || revision===project.revision) return
    revision=project.revision
    title.textContent=project.title
    for(const group of [mine,board,calendar]) group.replaceChildren()
    cards(mine,viewTasks(project,'list',device))
    const tasks=viewTasks(project,'board')
    for(const [key,name] of Object.entries(statuses)){
      const column=node('div')
      column.append(node('h4',null,name))
      cards(column,tasks.filter(task=>task.status===key))
      board.append(column)
    }
    let previous
    for(const task of viewTasks(project,'calendar')){
      if(previous!==task.due) calendar.append(node('h4',null,date(task.due)))
      previous=task.due
      cards(calendar,[task])
    }
    if(!calendar.children.length) cards(calendar,[])
  }
  function clear(){
    closed=true
    busy=false
    project=null
    reset()
    root.replaceChildren()
  }
  return {render,clear,dirty}
}
