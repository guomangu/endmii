import Sortable from 'sortablejs'
import {viewTasks} from './tasks.mjs'
import {createBoard,milestoneProgress} from './board.mjs'

function node(tag,id,text){
  const el=document.createElement(tag)
  if(id) el.id=id
  if(text!==undefined) el.textContent=text
  return el
}
function button(kind,label,run){
  const el=node('button',null,label)
  el.className=kind
  el.type='button'
  el.onclick=run
  return el
}

export function boardPanel(root,{cards,statuses,moveTask,saveBoard}){
  let project,board,editable=false,closed=false,busy=false,drag,draft,revision
  const sorters=[]
  const status=node('p','board-status')
  status.setAttribute('role','status')
  status.dataset.ack='0'
  const help=node('p','board-help','Glissez une carte ou utilisez ses flèches. Les flèches horizontales déplacent la tâche en fin de colonne voisine.')
  root.before(help,status)
  const milestones=node('div','project-milestones')
  const create=button('','Nouveau jalon',()=>open())
  create.id='milestone-new'
  const form=node('form','milestone-form')
  form.autocomplete='off'
  form.hidden=true
  function field(id,label,tag='input'){
    const wrap=node('label',null,label)
    const el=node(tag,'milestone-'+id)
    wrap.append(el)
    form.append(wrap)
    return el
  }
  const title=field('title','Nom du jalon')
  title.required=true
  title.maxLength=512
  const due=field('due','Échéance')
  due.type='date'
  due.required=true
  due.min='0001-01-01'
  due.max='9999-12-31'
  const tasks=field('tasks','Tâches associées · sélection multiple','select')
  tasks.multiple=true
  tasks.size=5
  const publish=node('button','milestone-save','Enregistrer le jalon')
  publish.type='submit'
  const cancel=button('','Annuler',()=>{if(!busy) reset()})
  cancel.id='milestone-cancel'
  const conflict=node('p','milestone-conflict')
  conflict.setAttribute('role','alert')
  const list=node('div','milestone-list')
  form.append(conflict,publish,cancel)
  milestones.append(node('h3',null,'Jalons'),create,form,list)
  root.after(milestones)

  function reset(){
    draft=null
    form.reset()
    form.hidden=true
    tasks.replaceChildren()
    conflict.textContent=''
    status.textContent=''
    controls()
  }
  function open(item){
    if(closed || busy || !editable || draft) return
    draft={id:item?.id,revision:project.revision}
    title.value=item?.title ?? ''
    due.value=item?.due ?? ''
    tasks.replaceChildren()
    for(const task of project.tasks){
      tasks.add(new Option(task.title+' · '+task.id.slice(0,8),task.id,false,!!item?.tasks.includes(task.id)))
    }
    form.hidden=false
    status.textContent=''
    controls()
    title.focus()
  }
  function controls(){
    root.inert=busy
    root.setAttribute('aria-busy',String(busy))
    help.hidden=create.hidden=!editable
    create.disabled=busy || !!draft || board?.milestones.length>=128
    title.readOnly=due.readOnly=tasks.disabled=busy || !editable
    cancel.disabled=busy
    const stale=draft && draft.revision!==project.revision
    conflict.textContent=stale?'Le projet a changé. Copiez votre saisie avant d’annuler puis rouvrez le jalon.':
      draft && !editable?'Lecture seule. Votre saisie reste dans cet onglet.':''
    publish.disabled=busy || !editable || !!stale
    for(const el of list.querySelectorAll('button')) el.disabled=busy || !!draft
    for(const sorter of sorters) sorter.option('disabled',busy || !editable)
  }
  async function send(expected,work,focus){
    if(closed || busy) return
    if(!editable || expected!==project.revision){
      status.textContent='Conflit. Le projet a changé. Vérifiez le tableau avant de réessayer.'
      return
    }
    busy=true
    controls()
    status.textContent='Enregistrement en cours…'
    try{
      await work()
      if(closed) return
      if(focus==='milestone') reset()
      status.textContent='Modification enregistrée.'
      status.dataset.ack=String(Number(status.dataset.ack)+1)
    }catch{
      if(!closed) status.textContent='Conflit ou enregistrement non confirmé. Vérifiez la version partagée.'
    }finally{
      busy=false
      if(!closed){
        draw()
        if(focus==='milestone') create.focus()
        else if(focus) root.querySelector(focus)?.focus({preventScroll:true})
      }
    }
  }
  form.onsubmit=event=>{
    event.preventDefault()
    if(!draft || busy || !editable || !form.reportValidity()) return
    if(!title.value.trim()){
      status.textContent='Donnez un nom au jalon.'
      return
    }
    const next=structuredClone(board)
    const item={id:draft.id ?? crypto.randomUUID().replaceAll('-',''),title:title.value,due:due.value,
      tasks:Array.from(tasks.selectedOptions,option=>option.value)}
    if(draft.id) next.milestones[next.milestones.findIndex(m=>m.id===draft.id)]=item
    else next.milestones.push(item)
    if(new TextEncoder().encode(JSON.stringify(next)).length>45000){
      status.textContent='Tableau trop volumineux. Limite de 45 000 octets.'
      return
    }
    const expected=draft.revision
    void send(expected,()=>saveBoard(expected,next),'milestone')
  }
  function drawMilestones(){
    list.replaceChildren()
    const names=new Map(project.tasks.map(t=>[t.id,t.title]))
    for(const item of board.milestones){
      const entry=node('div')
      entry.className='milestone'
      entry.dataset.id=item.id
      const {done,total}=milestoneProgress(project,item)
      const progress=node('p',null,done+' / '+total+' tâches terminées · '+(total?Math.round(done/total*100):0)+' %')
      progress.dataset.progress=done+'/'+total
      entry.append(node('h4',null,item.title),node('time',null,item.due.split('-').reverse().join('/')),progress)
      if(total) entry.append(node('p',null,item.tasks.map(id=>names.get(id)).join(' · ')))
      if(editable) entry.append(button('milestone-edit','Modifier le jalon',()=>open(item)))
      list.append(entry)
    }
  }
  function move(expected,id,status,before){
    return send(expected,()=>moveTask(expected,id,status,before),'button[data-id="'+id+'"]')
  }
  function arrow(kind,glyph,label,allowed,run){
    const control=button(kind,glyph,run)
    control.title=label
    control.setAttribute('aria-label',label)
    control.disabled=!allowed
    return control
  }
  function row(task,lane,index,column){
    const item=node('div')
    item.className='project-row'
    item.dataset.task=task.id
    cards(item,[task])
    if(!editable) return item
    const expected=project.revision
    const tools=node('div')
    tools.className='project-moves'
    const grip=node('span',null,'⠿')
    grip.className='project-drag'
    grip.setAttribute('aria-hidden','true')
    tools.append(grip)
    for(const [kind,delta,icon,label] of [['left',-1,'←','Colonne précédente'],['right',1,'→','Colonne suivante']]){
      const target=board.columns[column+delta]
      tools.append(arrow('project-'+kind,icon,label+' · '+task.title,!!target,()=>move(expected,task.id,target,null)))
    }
    tools.append(arrow('project-up','↑','Monter · '+task.title,index>0,
      ()=>move(expected,task.id,task.status,lane[index-1].id)),
      arrow('project-down','↓','Descendre · '+task.title,index<lane.length-1,
        ()=>move(expected,task.id,task.status,lane[index+2]?.id ?? null)))
    item.append(tools)
    return item
  }
  function enableDrag(lane){
    const sorter=new Sortable(lane,{
      group:'project',draggable:'.project-row',handle:'.project-drag, .project-card',
      delay:120,delayOnTouchOnly:true,animation:0,ghostClass:'project-ghost',
      onStart(){drag={revision:project.revision}},
      onEnd(event){
        if(closed || !drag) return
        const expected=drag.revision
        drag=null
        const id=event.item.dataset.task
        const target=event.to.dataset.lane
        const before=event.item.nextElementSibling?.dataset.task ?? null
        const moved=event.from!==event.to || event.oldIndex!==event.newIndex
        // Sortable mutates both lanes. Restore the authoritative order immediately.
        event.item.remove()
        event.from.insertBefore(event.item,event.from.children[event.oldIndex] ?? null)
        queueMicrotask(()=>{
          if(closed) return
          draw()
          if(moved) void move(expected,id,target,before)
        })
      }
    })
    sorters.push(sorter)
  }
  function destroySorters(){
    for(const sorter of sorters.splice(0)) sorter.destroy()
  }
  function draw(){
    if(closed || drag) return
    destroySorters()
    root.replaceChildren()
    const all=viewTasks(project,'board')
    const expected=project.revision
    board.columns.forEach((key,column)=>{
      const group=node('div')
      group.dataset.status=key
      group.append(node('h4',null,statuses[key]))
      if(editable){
        for(const [kind,delta,glyph] of [['left',-1,'←'],['right',1,'→']]){
          const to=column+delta
          group.append(arrow('column-'+kind,glyph,'Déplacer '+statuses[key]+(delta<0?' à gauche':' à droite'),
            !!board.columns[to],()=>{
              const next=structuredClone(board)
              next.columns[column]=board.columns[to]
              next.columns[to]=key
              void send(expected,()=>saveBoard(expected,next),'[data-status="'+key+'"] .column-'+(delta<0?'right':'left'))
            }))
        }
      }
      const lane=node('div')
      lane.className='project-lane'
      lane.dataset.lane=key
      const filtered=all.filter(t=>t.status===key)
      filtered.forEach((task,index)=>lane.append(row(task,filtered,index,column)))
      group.append(lane)
      root.append(group)
      if(editable) enableDrag(lane)
    })
    drawMilestones()
    controls()
  }
  function render(next,layout,writable){
    if(closed) return
    project=next
    board=layout ?? createBoard()
    const changed=revision!==project.revision || editable!==writable
    editable=writable
    revision=project.revision
    if(changed) draw()
    controls()
  }
  function clear(){
    closed=true
    root.inert=false
    root.removeAttribute('aria-busy')
    busy=false
    drag=null
    destroySorters()
    reset()
    project=board=null
    root.replaceChildren()
    milestones.remove()
    status.remove()
    help.remove()
  }
  return {render,clear,dirty:()=>!!draft || busy || !!drag}
}
