import Sortable from 'sortablejs'
import {createProject,moveTask,addTask,updateTask,commentTask,viewTasks,progress,parseProject,stringifyProject} from './tasks.js'
import {parseCalendar,exportCalendar,expandCalendar} from './calendar.js'

const el = id => document.getElementById(id)
const role = () => el('role').value
const editable = () => role() === 'editor' && !project.archived
const states = {todo:'À faire',doing:'En cours',done:'Terminé'}
const views = ['list','board','calendar']
const lanes = []
let project = createProject(), events = [], view = 'list'
el('month').value = new Date().toISOString().slice(0,7)

function make(tag,text) {
  const item = document.createElement(tag)
  item.textContent = text
  return item
}
function notice(message,error=false) {
  el('status').textContent = message
  el('status').classList.toggle('error',error)
}
function run(action) {
  return async event => {
    event?.preventDefault()
    try {
      await action()
    } catch (error) {
      notice(error.status === 409 ? 'Conflit de versions. Relisez la tâche avant de réessayer.' : error.message,true)
      render()
    }
  }
}
function refresh(message='Projet modifié en mémoire.') {
  render()
  notice(message)
}
function change(task,patch) {
  updateTask(project,task.id,task.revision,patch,role())
  refresh()
}

function card(task) {
  const article = make('article','')
  article.dataset.id = task.id
  const heading = make('div','')
  const title = make('strong',task.title)
  if (view === 'board' && editable()) title.className = 'grip'
  heading.append(title,make('small',task.assignee || 'Non attribuée'))
  const status = make('select','')
  status.setAttribute('aria-label','Statut de '+task.title)
  for (const [value,label] of Object.entries(states)) status.add(new Option(label,value))
  status.value = task.status
  status.onchange = run(() => change(task,{status:status.value}))
  const due = make('input','')
  due.type = 'date'
  due.value = task.due
  due.setAttribute('aria-label','Échéance de '+task.title)
  due.onchange = run(() => change(task,{due:due.value}))
  due.disabled = status.disabled = !editable()
  article.append(heading,status,due)
  if (view === 'board' && editable()) {
    const arrows = make('div','')
    for (const [step,label] of [[-1,'Monter'],[1,'Descendre']]) {
      const button = make('button',label)
      button.onclick = run(() => {
        const neighbor = step<0 ? article.previousElementSibling : article.nextElementSibling
        if (!neighbor) return
        const before = step<0 ? neighbor : neighbor.nextElementSibling
        moveTask(project,task.id,task.revision,task.status,before?.dataset.id ?? null,role())
        refresh()
      })
      arrows.append(button)
    }
    article.append(arrows)
  }
  for (const comment of task.comments) article.append(make('p',comment))
  const comment = make('button','Commenter')
  comment.disabled = role() === 'reader' || project.archived
  comment.onclick = run(() => {
    const text = prompt('Commentaire sur « '+task.title+' »')
    if (!text?.trim()) return
    commentTask(project,task.id,task.revision,text.trim(),role())
    refresh()
  })
  article.append(comment)
  return article
}

function board(tasks) {
  for (const [value,label] of Object.entries(states)) {
    const column = make('section','')
    const lane = make('div','')
    lane.dataset.status = value
    const subset = tasks.filter(t => t.status === value)
    lane.append(...subset.map(card))
    column.append(make('h2',label+' · '+subset.length),lane)
    el('tasks').append(column)
    if (editable()) lanes.push(new Sortable(lane,{
      group:'tasks',handle:'.grip',sort:true,
      onEnd(event) {
        const task = tasks.find(t => t.id === event.item.dataset.id)
        const status = event.to.dataset.status
        const before = event.item.nextElementSibling?.dataset.id ?? null
        if (task) queueMicrotask(run(() => {
          moveTask(project,task.id,task.revision,status,before,role())
          refresh()
        }))
      }
    }))
  }
}
function nextDate(date,month=false) {
  const d = new Date(date+'T00:00:00Z')
  if (month) d.setUTCMonth(d.getUTCMonth()+1)
  else d.setUTCDate(d.getUTCDate()+1)
  return d.toISOString().slice(0,10)
}
function agenda(tasks,match) {
  const start = el('month').value+'-01'
  const end = nextDate(start,true)
  const participants = new Map(events.filter(e=>e.participants && !e.rule && !e.recurrenceId)
    .map(e=>[e.uid,e.participants]))
  const entries = tasks.filter(t => !t.due || (t.due >= start && t.due < end))
    .map(t => {
      const item = card(t)
      const devices = participants.get('task-'+t.id+'@guuu.local')
      if (devices) item.append(make('small','Participants · '+devices.join(', ')))
      return {date:t.due || 'Sans échéance',item}
    })
  const known = new Set(project.tasks.map(task=>'task-'+task.id+'@guuu.local'))
  for (const event of expandCalendar(events,start,end)) {
    if (known.has(event.uid) && !event.rule && !event.recurrenceId) continue
    if (!match(event.title)) continue
    const item = make('article',event.title)
    item.className = 'event'
    if (event.participants) item.append(make('small','Participants · '+event.participants.join(', ')))
    if (!event.allDay) item.prepend(make('small',event.start.slice(11,16)+' · '+event.zone))
    entries.push({date:event.start.slice(0,10),item})
  }
  let last
  for (const {date,item} of entries.sort((a,b) => a.date.localeCompare(b.date))) {
    if (last !== date) el('tasks').append(make('h2',date))
    el('tasks').append(item)
    last = date
  }
}
function render() {
  while (lanes.length) lanes.pop().destroy()
  const {done,total} = progress(project)
  el('progress').textContent = done+' / '+total+' terminées'
  el('project').value = project.title
  el('project').disabled = !editable()
  for (const field of el('entry').elements) field.disabled = !editable()
  for (const id of ['import','ics-file']) el(id).disabled = role() !== 'editor'
  for (const id of views) el(id).setAttribute('aria-pressed',String(id === view))
  el('month').hidden = view !== 'calendar'
  el('schedule').hidden = view !== 'calendar' || !editable()
  el('tasks').replaceChildren()
  el('tasks').className = view
  const query = el('filter').value.trim().toLowerCase()
  const match = text => text.toLowerCase().includes(query)
  const tasks = viewTasks(project,view).filter(t => match(t.title+' '+t.assignee))
  if (view === 'board') board(tasks)
  else if (view === 'calendar') {
    try { agenda(tasks,match) } catch (error) { notice(error.message,true) }
  } else el('tasks').append(...tasks.map(card))
  if (!el('tasks').childElementCount) el('tasks').append(make('p','Aucun élément dans cette vue.'))
}

el('entry').onsubmit = run(() => {
  const due = el('due').value
  addTask(project,{title:el('title').value.trim(),assignee:el('assignee').value.trim(),due,status:'todo',parent:null,depends:[]},role())
  if (due) el('month').value = due.slice(0,7)
  el('title').value = ''
  el('filter').value = ''
  refresh('Tâche ajoutée.')
})
el('project').onchange = run(() => {
  if (!editable()) throw new Error('Modification refusée.')
  project = parseProject(stringifyProject({...project,revision:project.revision+1,title:el('project').value.trim()}))
  refresh()
})
for (const id of views) el(id).onclick = () => { view = id; render() }
el('role').onchange = render
el('filter').oninput = render
el('month').onchange = render

function download(name,mime,text) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(new Blob([text],{type:mime}))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),60000)
  notice('Export en clair demandé.')
}
el('json').onclick = run(() => download('projet.json','application/json',stringifyProject(project)))
el('ics').onclick = run(() => {
  const dated = viewTasks(project,'list').filter(t => t.due).map(t => ({
    uid:'task-'+t.id+'@guuu.local',title:t.title,start:t.due,end:nextDate(t.due),allDay:true,zone:'floating'
  }))
  const ids = new Set(dated.map(e => e.uid))
  // A task deadline wins over its imported all-day copy, but never discard
  // participants assigned to a particular occurrence of a recurring event.
  for (const event of events) if (ids.has(event.uid) && event.participants) {
    if (event.rule || event.recurrenceId)
      throw Error('Une série avec participants partage l’identifiant d’une tâche. Export annulé.')
    dated.find(task=>task.uid===event.uid).participants=event.participants
  }
  download('agenda.ics','text/calendar',exportCalendar([...events.filter(e => !ids.has(e.uid)),...dated]))
})
for (const id of ['import','ics-file']) el(id).onchange = run(async () => {
  const file = el(id).files[0]
  el(id).value = ''
  if (!file) return
  const calendar = id === 'ics-file'
  if (file.size > (calendar ? 1 : 2)*1024**2) throw new Error('Fichier trop volumineux.')
  const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
  if (role() !== 'editor') throw new Error('Import réservé aux éditeurs.')
  if (calendar) {
    const next = parseCalendar(text)
    if (events.length && !confirm('Remplacer les événements importés ?')) return
    events = next
    if (events.length) el('month').value = events.map(e => e.start).sort()[0].slice(0,7)
    view = 'calendar'
  } else {
    const next = parseProject(text)
    if (project.tasks.length && !confirm('Remplacer le projet en mémoire ?')) return
    project = next
    view = 'list'
  }
  el('filter').value = ''
  refresh(calendar ? 'Agenda importé.' : 'Projet importé.')
})
render()

el('event-day').onchange = () => {
  el('event-time').disabled = el('event-end').disabled = el('event-day').checked
}
el('appointment').onsubmit = run(() => {
  if (!editable()) throw new Error('Édition refusée.')
  const title = el('event-title').value.trim()
  const date = el('event-date').value
  const allDay = el('event-day').checked
  const freq = el('event-repeat').value
  if (!title) throw new Error('Objet requis.')
  const event = {
    uid:crypto.randomUUID()+'@guuu.local',title,allDay,zone:allDay?'floating':'Europe/Paris',
    start:allDay?date:date+'T'+el('event-time').value+':00',
    end:allDay?nextDate(date):date+'T'+el('event-end').value+':00',
    rule:freq?{freq,interval:1,count:el('event-count').valueAsNumber}:null
  }
  const next = parseCalendar(exportCalendar([...events,event]))
  expandCalendar(next,date,nextDate(date))
  events = next
  el('month').value = date.slice(0,7)
  el('event-title').value = el('filter').value = ''
  el('schedule').open = false
  refresh('Événement ajouté. Exportez l’ICS pour le conserver.')
})
