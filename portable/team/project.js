import {agendaPanel} from './agenda.js'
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

export function projectPanel(root,{device,devices,save,description:readDescription,saveDescription,saveCalendar}){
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
    if(!busy && task && confirm('Remplacer les champs par la version distante ? La description en cours sera conservée.')) open(task,true)
  })
  remote.append(difference,copy,reload)
  const publish=node('button','save','Enregistrer')
  publish.type='submit'
  const cancel=button('cancel','Fermer',()=>{
    if(!busy && (!dirty() || confirm('Abandonner cette saisie non enregistrée ?'))) reset()
  })
  const warning=node('p','warning','Lecture seule. Copiez votre saisie avant de fermer ce formulaire.')
  const details=node('div','description-panel')
  const label=node('label',null,'Description collaborative')
  const text=node('textarea','description')
  text.autocomplete='off'
  text.spellcheck=false
  text.setAttribute('aria-describedby','project-description-help project-description-status')
  label.append(text)
  const hint=node('p','description-help','Enregistrement séparé, limité à 12 000 caractères. Après fusion, jusqu’à 36 000 caractères peuvent être affichés. Réduisez le texte si nécessaire. Toute saisie non publiée sera perdue à la fermeture.')
  const state=node('p','description-status')
  state.setAttribute('role','status')
  const incoming=node('p','description-remote')
  incoming.setAttribute('role','status')
  const send=button('description-save','Enregistrer la description',publishDescription)
  details.append(label,hint,incoming,send,state)
  form.append(heading,fields,warning,remote,publish,cancel,details)
  let base,composing=false
  text.oncompositionstart=()=>{composing=true;descriptionControls()}
  text.oncompositionend=()=>{composing=false;descriptionControls()}
  text.oninput=()=>{
    state.textContent=text.value.length>12000
      ? 'Limite dépassée de '+(text.value.length-12000)+' caractères.'
      : text.value.length+' / 12 000 caractères'
    descriptionControls()
  }
  form.onsubmit=event=>{event.preventDefault();void submit(false)}
  const mine=node('div','mine'), board=node('div','board'), calendar=node('div','calendar')
  root.classList.add('project-panel')
  root.replaceChildren(title,create,message,form,node('h3',null,'Mes tâches · '+device),mine,
    node('h3',null,'Tableau'),board,node('h3',null,'Agenda'),calendar)

  const agenda=agendaPanel(calendar,{cards,save:saveCalendar,device,devices})

  function values(){
    return Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]))
  }
  function descriptionDirty(){
    return !!base && (composing || text.value!==base.text)
  }
  function descriptionControls(){
    text.readOnly=busy || !editable
    send.hidden=!editable
    send.disabled=busy || composing || !descriptionDirty() || text.value.length>12000
  }
  function refreshDescription(force=false){
    details.hidden=!editing?.id || !readDescription
    if(details.hidden) return
    const next=readDescription(editing.id)
    if(force || !descriptionDirty()){
      base=next
      if(text.value!==next.text){
        const start=text.selectionStart,end=text.selectionEnd
        text.value=next.text
        text.setSelectionRange(start,end)
      }
    }
    incoming.hidden=next.text===base.text
    incoming.textContent=incoming.hidden ? '' :
      'La description distante a changé. Votre saisie sera fusionnée avec cette version lors de l’enregistrement.\n'+next.text
    descriptionControls()
  }
  async function publishDescription(){
    if(closed || busy || !editing?.id || !editable || send.disabled || !descriptionDirty()) return
    busy=true
    controls()
    state.textContent='Enregistrement de la description…'
    try{
      await saveDescription(editing.id,base.state,text.value)
      if(closed) return
      refreshDescription(true)
      state.textContent='Description enregistrée. Version fusionnée affichée · '+text.value.length+' caractères.'
    }catch{
      if(!closed) state.textContent='Enregistrement non confirmé. Votre saisie reste disponible dans cet onglet.'
    }finally{
      busy=false
      if(!closed) controls()
    }
  }
  function dirty(){
    return busy || descriptionDirty() || !!editing && JSON.stringify(values())!==editing.original
  }
  function latest(){
    return project?.tasks.find(task=>task.id===editing?.id)
  }
  function reset(){
    editing=null
    base=null
    composing=false
    text.value=incoming.textContent=state.textContent=''
    details.hidden=true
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
    if(!replace){
      base=null
      text.value=incoming.textContent=state.textContent=''
      composing=false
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
    refreshDescription()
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
      if(descriptionDirty()){
        // A copy only duplicates task fields. Keep the draft on its original ID.
        const task=latest()
        if(task){
          for(const [key,el] of Object.entries(inputs)) el.value=task[key]
          editing={id:task.id,revision:task.revision,original:JSON.stringify(values())}
          conflict=false
        }
        message.textContent=asCopy
          ? 'Copie créée. La description non publiée reste sur la tâche d’origine.'
          : 'Champs enregistrés. La description reste à enregistrer séparément.'
        return
      }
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
  function render(next,writable,events){
    if(closed) return
    project=next
    editable=!!writable && !!project && !project.archived
    controls()
    if(!project) return
    agenda.render(viewTasks(project,'calendar'),events,editable)
    if(revision===project.revision) return
    revision=project.revision
    title.textContent=project.title
    for(const group of [mine,board]) group.replaceChildren()
    cards(mine,viewTasks(project,'list',device))
    const tasks=viewTasks(project,'board')
    for(const [key,name] of Object.entries(statuses)){
      const column=node('div')
      column.append(node('h4',null,name))
      cards(column,tasks.filter(task=>task.status===key))
      board.append(column)
    }
  }
  function clear(){
    closed=true
    busy=false
    project=null
    agenda.clear()
    reset()
    root.replaceChildren()
  }
  return {render,clear,remind:agenda.remind,dirty:()=>dirty() || agenda.dirty()}
}
