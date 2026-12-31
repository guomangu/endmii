import {boardPanel} from './board-panel.js'
import {agendaPanel} from './agenda.js'
import {viewTasks,progress,stringifyProject} from './tasks.mjs'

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

export function projectPanel(root,{device,devices,role,restrictAssignees=false,links,saveBoard,moveTask,taskComments,commentTask,archiveProject,save,description:readDescription,saveDescription,saveCalendar}){
  let project,editable=false,editing,busy=false,conflict=false,closed=false,revision
  let available=false,canComment=false
  const meter=node('p','progress')
  const archive=node('button','archive','Archiver le projet')
  archive.type='button'
  archive.onclick=toggleArchive
  const archiveStatus=node('p','archive-status')
  archiveStatus.setAttribute('role','status')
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
    assignee:field('assignee','Appareil responsable',restrictAssignees?{}:null),
    priority:field('priority','Priorité',priorities),
    status:field('status','État',statuses),
    due:field('due','Échéance'),
    order:field('order','Ordre')
  }
  const parent=field('parent','Tâche parente',{})
  const depends=field('depends','Dépendances · sélection multiple',{})
  depends.multiple=true
  depends.size=4
  inputs.title.required=true
  inputs.title.maxLength=512
  if(!restrictAssignees) inputs.assignee.maxLength=128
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
  const discussion=node('div','discussion')
  const thread=node('ol','comments')
  const reply=node('textarea','comment')
  reply.setAttribute('aria-label','Commentaire sur la tâche')
  reply.autocomplete='off'
  reply.spellcheck=false
  reply.maxLength=4096
  const post=button('comment-send','Publier le commentaire',sendComment)
  const result=node('p','comment-status')
  result.setAttribute('role','status')
  discussion.append(node('h4',null,'Discussion'),thread,reply,post,result)
  const ready=node('div','link-ready')
  const discard=button('link-discard','Abandonner la liaison',()=>{
    if(!busy && !closed){
      links.discard()
      controls()
    }
  })
  ready.append(node('p',null,'Référence personnelle prête. Ouvrez une tâche pour y associer la version choisie. Aucun accès au document n’est accordé.'),discard)
  const linkBox=node('div','link-panel')
  const linkStatus=node('p','link-status')
  const linkResult=node('p','link-result')
  linkResult.setAttribute('role','status')
  const attach=button('link-attach','Associer la version',()=>changeLink(false))
  const remove=button('link-remove','Retirer la liaison',()=>changeLink(true))
  const localFile=links?.localFile
  const file=node('input','link-file')
  file.type='file'
  file.onchange=()=>{
    linkResult.textContent=file.files[0]?.size>2*1024*1024?'Fichier trop volumineux. Limite de 2 Mio.':''
    controls()
  }
  const follow=button('link-open',localFile?'Vérifier le fichier':'Ouvrir dans mes notes',async()=>{
    if(!available || closed || busy || !editing?.id || follow.disabled) return
    linkResult.textContent=''
    try{
      if(localFile){
        busy=true
        controls()
        try{
          const same=await links.open(editing.id,editing.revision,links.read(editing.id),file.files[0])
          if(!closed) linkResult.textContent=same?'Fichier identique.':'Fichier différent.'
        }finally{
          file.value=''
          busy=false
          if(!closed) controls()
        }
      }else await links.open(editing.id,editing.revision,links.read(editing.id))
    }catch(error){
      if(!closed) linkResult.textContent=error.code==='SPACE_MISMATCH'
        ? 'Cette référence appartient à un autre espace personnel.'
        : error.code==='LINK_STORAGE' ? 'Stockage de session indisponible. La session d’équipe reste ouverte.'
        : 'Ouverture refusée. Vérifiez la connexion, les droits et la version de la tâche.'
    }
  })
  linkBox.append(node('h4',null,localFile?'Fichier local':'Document personnel'),linkStatus)
  if(localFile){
    const label=node('label',null,'Choisir une copie locale (TXT, MD ou binaire, 2 Mio maximum)')
    label.append(file)
    linkBox.append(label,node('p',null,'Seule l’empreinte SHA-256 est partagée dans le journal chiffré. Conservez le fichier séparément. Son nom et son contenu restent sur ce poste.'))
  }
  linkBox.append(follow,attach,remove,linkResult)
  ready.hidden=linkBox.hidden=true
  form.append(heading,fields,warning,remote,publish,cancel,linkBox,details,discussion)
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
  root.replaceChildren(title,meter,archive,archiveStatus,create,ready,message,form,node('h3',null,'Mes tâches · '+device),mine,
    node('h3',null,'Tableau'),board,node('h3',null,'Agenda'),calendar)

  const lanes=boardPanel(board,{cards,statuses,moveTask,saveBoard})
  const agenda=agendaPanel(calendar,{cards,save:saveCalendar,device,devices})

  function values(){
    return {...Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value])),
      parent:parent.value || null,depends:Array.from(depends.selectedOptions,option=>option.value).sort()}
  }
  function relations(source){
    parent.replaceChildren(new Option('Aucune',''))
    depends.replaceChildren()
    for(const task of project.tasks){
      if(task.id===source.id) continue
      const name=task.title+' · '+task.id.slice(0,8)
      parent.add(new Option(name,task.id))
      depends.add(new Option(name,task.id,false,source.depends?.includes(task.id)))
    }
    parent.value=source.parent ?? ''
  }
  function relationText(task){
    const name=id=>project.tasks.find(t=>t.id===id)?.title ?? id
    const parts=[]
    if(task.parent) parts.push('Sous-tâche de '+name(task.parent))
    if(task.depends.length) parts.push('Dépend de '+task.depends.map(name).join(', '))
    return parts.join(' · ')
  }
  function refreshDiscussion(){
    discussion.hidden=!editing.id
    if(discussion.hidden) return
    const entries=taskComments(editing.id)
    thread.replaceChildren(...entries.map(({author,text})=>node('li',null,author+' · '+text)))
    reply.hidden=!canComment && !reply.value
    reply.readOnly=busy || !canComment
    post.hidden=!canComment
    post.disabled=busy
  }
  function linkControls(stale){
    linkBox.hidden=!links || !editing.id
    if(linkBox.hidden) return
    const linked=!!links.read(editing.id)
    if(localFile){
      linkStatus.textContent=linked?'Empreinte enregistrée. Choisissez un fichier pour comparer les octets.':'Aucune empreinte enregistrée.'
      if(stale || !available){
        file.value=''
        linkResult.textContent=''
      }
      file.disabled=busy || !available || !!stale || (!linked && !editable)
      const valid=file.files[0]?.size<=2*1024*1024
      attach.hidden=!editable
      attach.textContent=linked?'Remplacer l’empreinte':'Associer le fichier'
      follow.hidden=!linked
      follow.disabled=attach.disabled=file.disabled || !valid
      remove.hidden=!editable || !linked
      remove.disabled=file.disabled
      return
    }
    linkStatus.textContent=linked
      ? 'Version associée. Le mot de passe de votre espace sera demandé après fermeture de la session d’équipe.'
      : 'Aucun document associé.'
    attach.hidden=!editable || !links.ready()
    attach.textContent=linked?'Remplacer la liaison':'Associer la version'
    remove.hidden=!editable || !linked
    follow.hidden=!linked
    follow.disabled=attach.disabled=remove.disabled=busy || !available || !!stale
  }
  async function changeLink(removing){
    if(closed || !editable || busy || !editing?.id || (removing?remove:attach).disabled) return
    const action=removing?'Retirer cette liaison sans supprimer le document ?':
      (links.read(editing.id)?'Remplacer la liaison existante':'Associer cette version')+
      (localFile?' ? Les membres pourront reconnaître ce fichier à partir de son empreinte.':' ? L’équipe recevra une référence sans titre ni droit d’accès.')
    if(!confirm(action)) return
    const {id,revision}=editing
    busy=true
    controls()
    linkResult.textContent='Vérification en cours…'
    try{
      if(localFile){
        const selected=file.files[0]
        file.value=''
        await links.attach(id,revision,removing,selected)
      }else await links.attach(id,revision,removing)
      if(closed) return
      if(editing.revision===revision) editing.revision++
      linkResult.textContent=removing?'Liaison retirée.':'Version associée.'
    }catch(error){
      if(closed) return
      linkResult.textContent=error.code==='LINK_EXPIRED'?'Référence expirée. Préparez le lien à nouveau dans vos notes.':
        error.code==='SPACE_MISMATCH'?'Référence refusée. L’espace personnel a changé.':
        'Liaison non confirmée. Vérifiez la version distante et vos droits avant de réessayer.'
    }finally{
      busy=false
      if(!closed) controls()
    }
  }
  async function sendComment(){
    if(closed || busy || !editing?.id || !canComment) return
    if(!reply.value.trim()){
      result.textContent='Saisissez un commentaire.'
      return
    }
    busy=true
    controls()
    result.textContent='Envoi en cours…'
    try{
      await commentTask(editing.id,reply.value)
      if(closed) return
      reply.value=''
      result.textContent='Commentaire publié.'
    }catch{
      if(!closed) result.textContent='Envoi non confirmé. Vérifiez la discussion avant de réessayer.'
    }finally{
      busy=false
      if(!closed) controls()
    }
  }
  async function toggleArchive(){
    if(closed || busy || !available || role!=='admin') return
    busy=true
    controls()
    try{
      await archiveProject(project.revision,!project.archived)
    }catch{
      if(!closed) message.textContent='Changement non confirmé. Vérifiez la version du projet.'
    }finally{
      busy=false
      if(!closed) controls()
    }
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
    return busy || !!reply.value || descriptionDirty() || !!editing && JSON.stringify(values())!==editing.original
  }
  function latest(){
    return project?.tasks.find(task=>task.id===editing?.id)
  }
  function reset(){
    editing=null
    linkResult.textContent=linkStatus.textContent=''
    thread.replaceChildren()
    reply.value=result.textContent=''
    parent.replaceChildren()
    depends.replaceChildren()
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
  function populate(source){
    if(restrictAssignees){
      const {assignee}=source
      inputs.assignee.replaceChildren(new Option('Non attribuée',''),
        ...devices.map(id=>new Option(id,id)))
      // A removed member remains visible on their existing tasks. Do not
      // silently reassign those tasks when an unrelated field is edited.
      if(assignee && !devices.includes(assignee))
        inputs.assignee.add(new Option(assignee+' · historique',assignee))
    }
    for(const [key,el] of Object.entries(inputs)) el.value=source[key]
    relations(source)
  }
  function open(task,replace=false){
    if(closed || busy || !project || (!task && !editable)) return
    if(!replace && dirty()){
      message.textContent='Enregistrez ou fermez la saisie en cours avant de changer de tâche.'
      return
    }
    if(!replace){
      result.textContent=''
      base=null
      text.value=incoming.textContent=state.textContent=''
      composing=false
    }
    file.value=''
    linkResult.textContent=''
    const source=task ?? {title:'',assignee:device,priority:'normal',status:'todo',due:'',order:project.tasks.length}
    populate(source)
    editing={id:task?.id,revision:task?.revision,commentCount:task?.comments.length,original:JSON.stringify(values())}
    heading.textContent=task?'Détails de la tâche':'Nouvelle tâche'
    conflict=false
    message.textContent=''
    form.hidden=false
    controls()
    inputs.title.focus()
  }
  function controls(){
    archive.hidden=role!=='admin'
    archive.disabled=busy || !available
    archive.textContent=project?.archived?'Désarchiver le projet':'Archiver le projet'
    archiveStatus.textContent=project?.archived?'Projet archivé. Tâches, discussions, descriptions et agenda en lecture seule.':''
    ready.hidden=localFile || !links?.ready()
    discard.disabled=busy
    create.hidden=!editable
    create.disabled=busy
    if(!editing) return
    refreshDescription()
    refreshDiscussion()
    parent.disabled=depends.disabled=busy || !editable
    const current=latest()
    // A comment advances the task revision but never edits management fields.
    // Only advance our base if every intervening operation was a comment.
    if(current && current.revision-editing.revision===current.comments.length-editing.commentCount){
      editing.revision=current.revision
      editing.commentCount=current.comments.length
    }
    const stale=editing.id && (!current || current.revision!==editing.revision)
    linkControls(stale || conflict)
    remote.hidden=!stale && !conflict
    if(!remote.hidden){
      difference.textContent=stale && current
        ? 'Version distante '+current.revision+' · '+current.title+' · '+description(current)+' · '+relationText(current)
        : 'Modification concurrente. Votre saisie est conservée. Attendez la version distante ou créez une autre tâche.'
    }
    reload.disabled=busy || !editable || !stale || !current
    copy.disabled=busy || !editable
    publish.hidden=!remote.hidden || !editable
    publish.disabled=cancel.disabled=busy
    warning.hidden=editable
    warning.textContent=canComment?'Champs en lecture seule. Vous pouvez participer à la discussion.':'Lecture seule. Copiez votre saisie avant de fermer ce formulaire.'
    for(const input of Object.values(inputs)){
      if(input.tagName==='SELECT') input.disabled=busy || !editable
      else input.readOnly=busy || !editable
    }
  }
  async function submit(asCopy){
    if(closed || busy || !editing || !editable || (!asCopy && !remote.hidden)) return
    if(!form.reportValidity()) return
    const input={...values(),order:inputs.order.valueAsNumber}
    if(restrictAssignees && input.assignee && !devices.includes(input.assignee) &&
      (asCopy || input.assignee!==latest()?.assignee)){
      message.textContent='Pour cette tâche, choisissez un appareil actif ou retirez l’attribution.'
      return
    }
    if(!input.title.trim()){
      message.textContent='Saisissez un titre.'
      return
    }
    const request=asCopy || !editing.id ? {input} : {id:editing.id,revision:editing.revision,input}
    if(input.depends.length>64){
      message.textContent='Limite de 64 dépendances par tâche.'
      return
    }
    try{
      const tasks=request.id ? project.tasks.map(task=>task.id===request.id?{...task,...input}:task)
        : [...project.tasks,{...input,id:crypto.randomUUID().replaceAll('-',''),revision:1,comments:[],archived:false}]
      stringifyProject({...project,tasks})
    }catch{
      message.textContent='Modification refusée. Vérifiez les cycles entre parents et dépendances ainsi que les limites des champs.'
      return
    }
    busy=true
    controls()
    message.textContent='Enregistrement en cours…'
    try{
      await save(request)
      if(closed) return
      if(descriptionDirty() || reply.value){
        // A copy only duplicates task fields. Keep the draft on its original ID.
        const task=latest()
        if(task){
          populate(task)
          editing={id:task.id,revision:task.revision,commentCount:task.comments.length,original:JSON.stringify(values())}
          conflict=false
        }
        message.textContent=asCopy
          ? 'Copie créée. Les saisies non publiées restent sur la tâche d’origine.'
          : 'Champs enregistrés. Publiez séparément votre description ou votre commentaire.'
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
      const links=relationText(task)
      if(links) card.append(node('small',null,links))
      parent.append(card)
    }
  }
  function render(next,writable,events,layout){
    if(closed) return
    project=next
    available=!!writable && !!project
    editable=available && !project.archived && ['admin','editor'].includes(role)
    canComment=editable || (available && !project.archived && role==='commenter')
    if(editing && project && revision!==project.revision) relations({id:editing.id,...values()})
    controls()
    if(!project) return
    agenda.render(viewTasks(project,'calendar'),events,editable)
    lanes.render(project,layout,editable)
    if(revision===project.revision) return
    revision=project.revision
    const {done,total}=progress(project)
    meter.textContent=done+' / '+total+' tâches terminées · '+(total?Math.round(100*done/total):0)+' %'
    title.textContent=project.title
    mine.replaceChildren()
    cards(mine,viewTasks(project,'list',device))
  }
  function clear(){
    closed=true
    busy=false
    project=null
    lanes.clear()
    agenda.clear()
    reset()
    root.replaceChildren()
  }
  return {render,clear,remind:agenda.remind,dirty:()=>dirty() || lanes.dirty() || agenda.dirty()}
}
