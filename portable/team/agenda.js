import {createReminders} from './reminders.mjs'
import {validateCalendar,expandCalendar,parseCalendar,exportCalendar} from './calendar.mjs'

function el(tag,id,text){
  const node=document.createElement(tag)
  if(id) node.id='agenda-'+id
  if(text!==undefined) node.textContent=text
  return node
}
function button(id,label,click){
  const node=el('button',id,label)
  node.type='button'
  node.onclick=click
  return node
}
const date=s=>s.slice(0,10).split('-').reverse().join('/')+s.slice(10).replace('T',' ')
const zone=e=>e.allDay?'Journée entière':e.zone==='floating'?'Heure flottante':e.zone
const summary=e=>e.title+' · '+date(e.start)+' → '+date(e.end)+' · '+zone(e)+
  (e.participants?.length?' · Participants · '+e.participants.join(', '):' · Aucun participant')
const key=e=>e.uid+'|'+(e.recurrenceId??'')
const today=()=>new Date().toISOString().slice(0,10)
function bounds(month){
  const first=month+'-01'
  const end=new Date(first+'T00:00:00Z')
  end.setUTCMonth(end.getUTCMonth()+1)
  return [first,end.toISOString().slice(0,10)]
}

export function agendaPanel(root,{cards,save,device,devices=[]}){
  let tasks=[],calendar={revision:0,events:[]},editable=false,closed=false,busy=false
  let draft,imported,stale=false
  const urls=new Set()
  const tools=el('div','tools')
  const period=el('label',null,'Mois des événements')
  const month=el('input','month')
  month.type='month'
  month.value=today().slice(0,7)
  month.onchange=draw
  period.append(month)
  const create=button('new','Nouvel événement',()=>open())
  const fileLabel=el('label',null,'Importer un fichier ICS · 1 Mio maximum')
  const file=el('input','file')
  file.type='file'
  file.accept='.ics,text/calendar'
  fileLabel.append(file)
  const download=button('export','Exporter les événements ICS en clair',exportFile)
  tools.append(period,create,fileLabel,download)
  const reminders=createReminders(device)
  const local=el('div','local')
  const toggle=el('input','reminders')
  toggle.type='checkbox'
  toggle.autocomplete='off'
  toggle.checked=false
  const label=el('label')
  label.append(toggle,' Rappels dans cet onglet pour '+device)
  const reminderStatus=el('p','reminder-status')
  reminderStatus.setAttribute('role','status')
  const alerts=el('div','alerts')
  alerts.setAttribute('aria-live','polite')
  const help=el('p',null,'Après activation, les rappels apparaissent à la synchronisation pour les événements auxquels vous participez. Début à 9 h pour les journées entières, heure de Paris pour les horaires flottants. Une heure flottante inexistante est avancée et la première occurrence est retenue en cas d’ambiguïté. Rattrapage limité à 24 h après activation. Aucune notification après fermeture.')
  local.append(label,help,reminderStatus,alerts)
  let lastAlerts
  function pause(){
    lastAlerts=null
    if(alerts.childElementCount) alerts.replaceChildren()
    alerts.hidden=true
    const status=toggle.checked?'Rappels en attente de synchronisation.':'Rappels désactivés.'
    if(reminderStatus.textContent!==status) reminderStatus.textContent=status
  }
  pause()
  toggle.onchange=()=>{
    if(closed) return
    if(toggle.checked) reminders.enable(Date.now())
    else reminders.disable()
    pause()
  }
  function remind(authorized){
    if(closed) return
    if(!authorized || !toggle.checked) return pause()
    try{
      const items=reminders.refresh(calendar,Date.now())
      const next=JSON.stringify(items)
      if(next===lastAlerts) return
      lastAlerts=next
      alerts.replaceChildren()
      for(const item of items){
        const row=el('div')
        row.className='agenda-alert'
        const when=item.allDay?date(item.start)+' à 9 h · Europe/Paris':
          date(item.start)+' · '+(item.zone==='floating'?'Europe/Paris':item.zone)
        const dismiss=button(null,'Masquer ce rappel',()=>{
          if(closed || !alerts.contains(row)) return
          reminders.dismiss(item.key)
          row.remove()
          items.splice(items.indexOf(item),1)
          lastAlerts=JSON.stringify(items)
          alerts.hidden=!alerts.childElementCount
          reminderStatus.textContent=alerts.hidden?'Aucun rappel en attente.':'Rappels en attente · '+alerts.childElementCount
        })
        dismiss.className='agenda-dismiss'
        row.append(el('p',null,item.title+' · '+when),dismiss)
        alerts.append(row)
      }
      alerts.hidden=!items.length
      reminderStatus.textContent=items.length?'Rappels en attente · '+items.length:'Aucun rappel en attente.'
    }catch{
      pause()
      reminderStatus.textContent='Rappels indisponibles pour ce calendrier.'
    }
  }
  const message=el('p','message')
  message.setAttribute('role','status')
  const form=el('form','form')
  form.autocomplete='off'
  const heading=el('h4')
  const fields=el('div','fields')
  function input(id,label,type){
    const wrap=el('label',null,label)
    const control=el(type==='select'?'select':'input',id)
    if(type!=='select') control.type=type
    wrap.append(control)
    fields.append(wrap)
    return control
  }
  const title=input('title','Titre','text')
  title.maxLength=512
  title.required=true
  const participants=input('participants','Participants · identifiants séparés par des virgules','text')
  participants.placeholder='alice,bob'
  participants.setAttribute('aria-describedby','agenda-participant-help')
  const participantHelp=el('p','participant-help','32 identifiants fictifs distincts maximum. Appareils du kit, activité non vérifiée · '+devices.join(', ')+'. Cette liste ne donne aucun droit et n’envoie aucune invitation.')
  const day=input('day','Journée entière','checkbox')
  const start=input('start','Début','datetime-local')
  const end=input('end','Fin exclusive','datetime-local')
  start.required=end.required=true
  const freq=input('freq','Répétition','select')
  for(const [value,label] of [['','Aucune'],['DAILY','Chaque jour'],['WEEKLY','Chaque semaine'],['MONTHLY','Chaque mois'],['YEARLY','Chaque année']])
    freq.add(new Option(label,value))
  const count=input('count','Nombre d’occurrences','number')
  const interval=input('interval','Intervalle','number')
  count.min=interval.min='1'
  count.max='512'
  interval.max='52'
  count.required=interval.required=true
  const info=el('p','zone')
  const publish=button('save','Enregistrer',()=>{})
  publish.type='submit'
  form.append(heading,fields,participantHelp,info,publish)
  form.onsubmit=event=>{ event.preventDefault();void submit(false) }
  const preview=el('div','preview')
  const confirmImport=button('import','Confirmer la fusion ICS',()=>submit(false))
  const conflict=el('div','conflict')
  conflict.setAttribute('role','alert')
  const difference=el('p')
  const copy=button('copy','Conserver les deux',()=>submit(true))
  const reload=button('reload','Recharger la version distante',()=>{
    if(busy || closed || !confirm('Abandonner la saisie et recharger le calendrier distant ?')) return
    const current=calendar.events.find(e=>draft && key(e)===key(draft.event))
    reset()
    if(current) open(current)
    else draw()
  })
  conflict.append(difference,copy,reload)
  const cancel=button('cancel','Annuler',()=>{if(!busy) reset()})
  const timeline=el('div','timeline')
  root.replaceChildren(tools,el('p',null,'Le fichier ICS expose les participants en clair dans X-GUUU-PARTICIPANTS. Aucun envoi automatique.'),local,el('p',null,'Toutes les tâches restent visibles. Les événements du mois sont classés selon l’heure affichée. La fin des journées entières est exclue. Les saisies non publiées restent dans cet onglet.'),message,form,preview,confirmImport,conflict,cancel,timeline)

  function dirty(){return !!(busy || draft || imported)}
  function reset(){
    draft=imported=null
    stale=false
    form.reset()
    preview.replaceChildren()
    file.value=message.textContent=difference.textContent=info.textContent=''
    controls()
  }
  function controls(){
    if(closed) return
    create.hidden=fileLabel.hidden=!editable
    create.disabled=file.disabled=dirty()
    download.disabled=!calendar.events.length
    form.hidden=!draft
    preview.hidden=!imported
    confirmImport.hidden=!imported || !editable || stale
    cancel.hidden=!draft && !imported
    cancel.disabled=busy
    confirmImport.disabled=busy || imported?.merged.length===calendar.events.length
    conflict.hidden=!stale
    reload.disabled=busy || !editable
    copy.hidden=!editable
    copy.disabled=busy
    publish.hidden=!editable || stale
    publish.disabled=busy
    for(const input of [title,participants,start,end,count,interval]) input.readOnly=!editable || busy
    day.disabled=!editable || busy || !!draft?.event.recurrenceId || !!draft?.fixed
    freq.disabled=!editable || busy || !!draft?.event.recurrenceId
    count.disabled=interval.disabled=!freq.value
    if(draft) info.textContent=(day.checked?'Journée entière':zone({...draft.event,allDay:false}))+
      (draft.event.recurrenceId?' · Déplacement de '+date(draft.event.recurrenceId):'')+
      (!editable?' · Lecture seule. Copiez votre saisie avant de quitter.':'')
    if(stale){
      const other=calendar.events.find(e=>draft && key(e)===key(draft.event))
      difference.textContent='Le calendrier distant a changé. '+(other?'Version distante · '+summary(other)+'. ':'')+
        (imported?'Vérifiez à nouveau la fusion avec le calendrier actuel.':'Conserver les deux crée un événement indépendant.')
      copy.textContent=imported?'Actualiser l’aperçu':'Conserver les deux'
    }
  }
  function dates(a,b){
    start.type=end.type=day.checked?'date':'datetime-local'
    start.step=end.step='1'
    start.value=a
    end.value=b
  }
  day.onchange=()=>{
    const a=start.value.slice(0,10), b=end.value.slice(0,10)
    if(day.checked){
      const next=new Date(a+'T00:00:00Z')
      next.setUTCDate(next.getUTCDate()+1)
      dates(a,b>a?b:a?next.toISOString().slice(0,10):'')
    }else dates(a+'T09:00',b+'T10:00')
    controls()
  }
  freq.onchange=controls
  function open(existing){
    if(closed || !editable || dirty()) return
    const base=month.value===today().slice(0,7)?today():(month.value||today().slice(0,7))+'-01'
    const event=existing ?? {uid:crypto.randomUUID(),title:'',start:base+'T09:00:00',end:base+'T10:00:00',zone:'Europe/Paris',allDay:false}
    draft={event,revision:calendar.revision,fixed:existing && !event.allDay && event.zone!=='Europe/Paris'}
    heading.textContent=event.recurrenceId?'Déplacer cette occurrence':existing?'Modifier l’événement':'Nouvel événement'
    title.value=event.title
    participants.value=(event.participants ?? []).join(',')
    day.checked=event.allDay
    dates(event.start,event.end)
    freq.value=event.rule?.freq ?? ''
    count.value=event.rule?.count ?? 2
    interval.value=event.rule?.interval ?? 1
    message.textContent=''
    controls()
    title.focus()
  }
  function participantIds(){
    return participants.value.trim()?participants.value.split(',').map(id=>id.trim()):[]
  }
  function read(){
    const local=input=>input.value.length===16?input.value+':00':input.value
    const source={...draft.event}
    delete source.participants
    const ids=participantIds()
    if(ids.length) source.participants=ids
    return {...source,title:title.value,start:local(start),end:local(end),allDay:day.checked,
      zone:day.checked?'floating':source.allDay?'Europe/Paris':source.zone,
      rule:freq.value?{freq:freq.value,count:count.valueAsNumber,interval:interval.valueAsNumber}:null}
  }
  function checked(events){
    const normalized=validateCalendar(events)
    if(new TextEncoder().encode(JSON.stringify(normalized)).length>45000) throw Error()
    expandCalendar(normalized,...bounds(month.value || today().slice(0,7)))
    return normalized
  }
  function review(events){
    if(!events.length) throw Error()
    // Both inputs are normalized independently before the combined 500-event cap.
    const combined=new Map(validateCalendar(calendar.events).map(e=>[key(e),e]))
    for(const item of events){
      const existing=combined.get(key(item))
      if(existing && JSON.stringify(existing)!==JSON.stringify(item)) throw Error()
      combined.set(key(item),item)
    }
    const merged=checked([...combined.values()])
    imported={events,merged,revision:calendar.revision}
    stale=false
    const added=merged.length-calendar.events.length
    preview.replaceChildren(el('h4',null,'Aperçu privé · '+added+' ajout(s) · '+(events.length-added)+' doublon(s)'))
    for(const item of events) preview.append(el('p',null,summary(item)+(item.rule?' · Série de '+item.rule.count:'')+(item.recurrenceId?' · Exception':'')))
    message.textContent=added?'Confirmez pour ajouter les événements.':'Aucun nouvel événement. Doublons ignorés.'
    controls()
    confirmImport.disabled=!added
  }
  file.onchange=async()=>{
    const source=file.files[0]
    file.value=''
    if(!source || closed || dirty() || !editable) return
    busy=true
    controls()
    try{
      if(!source.size || source.size>1048576) throw Error()
      const bytes=await source.arrayBuffer()
      if(closed) return
      busy=false
      review(parseCalendar(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))
    }catch{
      if(closed) return
      busy=false
      message.textContent='Import refusé. Vérifiez la présence d’événements, le format, la taille et les variantes d’un même UID et identifiant de récurrence.'
      controls()
    }
  }
  async function submit(alternate){
    if(closed || busy || !editable || (!draft && !imported) || (stale && !alternate)) return
    const ids=participantIds()
    if(draft && (ids.length>32 || new Set(ids).size!==ids.length ||
      ids.some(id=>!/^[a-zA-Z0-9_-]{1,128}$/.test(id)))){
      message.textContent='Participants invalides. Utilisez jusqu’à 32 identifiants distincts de 1 à 128 lettres latines sans accent, chiffres, tirets ou tirets bas.'
      participants.focus()
      return
    }
    if(draft && (!form.reportValidity() || !title.value.trim())){
      message.textContent='Vérifiez le titre, les dates et les paramètres de la série. Votre saisie est conservée.'
      return
    }
    try{
      let events,target
      if(imported){
        if(alternate) return review(imported.events)
        if(imported.merged.length===calendar.events.length) return
        events=imported.merged
        target=imported.events[0]
      }else{
        target=read()
        if(alternate) target={...target,uid:crypto.randomUUID(),recurrenceId:null}
        events=checked([...calendar.events.filter(e=>key(e)!==key(target)),target])
      }
      busy=true
      controls()
      message.textContent='Publication en cours…'
      await save(alternate?calendar.revision:(draft ?? imported).revision,events)
      if(closed) return
      busy=false
      reset()
      month.value=target.start.slice(0,7)
      draw()
      message.textContent='Agenda enregistré.'
    }catch(error){
      if(closed) return
      busy=false
      if(error?.code==='CALENDAR_CONFLICT') stale=true
      message.textContent=stale?'Conflit. Votre saisie est conservée.':'Publication refusée ou non confirmée. Vérifiez les dates, les changements d’heure, les exceptions et la limite de 45 000 octets.'
      controls()
    }
  }
  function exportFile(){
    if(closed) return
    try{
      const link=el('a')
      const url=URL.createObjectURL(new Blob([exportCalendar(calendar.events)],{type:'text/calendar;charset=utf-8'}))
      urls.add(url)
      link.href=url
      link.download='agenda.ics'
      link.click()
      setTimeout(()=>{if(urls.delete(url)) URL.revokeObjectURL(url)},30000)
    }catch{message.textContent='Export ICS impossible.'}
  }
  function eventCard(event){
    const item=el('div')
    item.className='agenda-event'
    item.dataset.uid=event.uid
    item.append(el('p',null,summary(event)))
    if(editable){
      const master=calendar.events.find(e=>e.uid===event.uid && !e.recurrenceId)
      const edit=button(null,master.rule?'Modifier la série':'Modifier',()=>open(master))
      edit.className='agenda-edit'
      item.append(edit)
      if(master.rule){
        const move=button(null,'Déplacer cette occurrence',()=>open({
          uid:event.uid,title:event.title,start:event.start,end:event.end,allDay:event.allDay,
          participants:event.participants,zone:event.zone,recurrenceId:event.recurrenceId ?? event.start
        }))
        move.className='agenda-move'
        item.append(move)
      }
    }
    return item
  }
  function draw(){
    timeline.replaceChildren()
    const items=tasks.map(task=>({task,start:task.due || '~'}))
    try{
      for(const event of expandCalendar(calendar.events,...bounds(month.value)))
        items.push({event,start:event.start})
    }catch{message.textContent='Mois invalide ou événement non représentable.'}
    items.sort((a,b)=>a.start.localeCompare(b.start))
    let group
    for(const item of items){
      const value=item.start.slice(0,10)
      if(group!==value) timeline.append(el('h4',null,value==='~'?'Sans échéance':date(value)))
      group=value
      if(item.task) cards(timeline,[item.task])
      else timeline.append(eventCard(item.event))
    }
    if(!items.length) timeline.append(el('p',null,'Aucune tâche ni événement ce mois-ci.'))
  }
  function render(nextTasks,next,writable){
    if(closed) return
    tasks=nextTasks
    calendar=next ?? {revision:0,events:[]}
    editable=!!writable
    if((draft || imported) && (draft ?? imported).revision!==calendar.revision) stale=true
    controls()
    draw()
  }
  function clear(){
    closed=true
    toggle.checked=false
    reminders.disable()
    pause()
    busy=false
    reset()
    tasks=[]
    calendar=null
    for(const url of urls) URL.revokeObjectURL(url)
    urls.clear()
    root.replaceChildren()
  }
  reset()
  return {render,dirty,clear,remind}
}
