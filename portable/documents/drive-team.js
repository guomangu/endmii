// Loaded only by the loopback fixture. No Drive session or storage credentials.
import {randomId,seal,unseal} from '../crypto.js'

const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const devices=['alice','bob','reader']
const roles=new Map([['reader','Lecture seule'],['commenter','Commentaires'],['editor','Édition']])
const decoder=new TextDecoder('utf-8',{fatal:true})
function check(ok){
  if(!ok) throw Error('Données du laboratoire invalides')
}
function title(text){
  const value=text.trim()
  check(value.length>0 && value.length<=96 && value.isWellFormed() &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value))
  return value
}
function context(owner,space,members,doc=''){
  return JSON.stringify(['drive-team-label-v1',owner,space,[...members].sort(),doc])
}
async function encode(key,value,scope){
  const bytes=new TextEncoder().encode(title(value))
  try{return btoa(String.fromCharCode(...await seal(key,bytes,scope)))}
  finally{bytes.fill(0)}
}
async function decode(key,label,scope){
  check(typeof label==='string' && label.length<=684)
  const raw=atob(label)
  check(raw.length<=512 && btoa(raw)===label)
  const bytes=await unseal(key,Uint8Array.from(raw,c=>c.charCodeAt(0)),scope)
  try{return title(decoder.decode(bytes))}
  finally{bytes.fill(0)}
}

function metadataContext(owner,space,doc){
  return JSON.stringify(['drive-team-metadata-v1',owner,space,doc])
}
async function readMetadata(key,value,scope){
  check(typeof value==='string' && value.length<=1368)
  const raw=atob(value)
  check(raw.length>=29 && raw.length<=1024 && btoa(raw)===value)
  const bytes=await unseal(key,Uint8Array.from(raw,c=>c.charCodeAt(0)),scope)
  try{
    const data=JSON.parse(decoder.decode(bytes))
    check(Object.keys(data).sort().join(',')==='folder,name' && title(data.name)===data.name &&
      (data.folder==='' || title(data.folder)===data.folder))
    return data
  }finally{bytes.fill(0)}
}
async function writeMetadata(key,name,folder,scope){
  const bytes=new TextEncoder().encode(JSON.stringify({name,folder}))
  try{
    const cipher=await seal(key,bytes,scope)
    check(cipher.length<=1024)
    return btoa(String.fromCharCode(...cipher))
  }finally{bytes.fill(0)}
}

async function directory(session,owner,{spaces,relay}){
  check(typeof relay==='string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(relay) &&
    new URL(relay).origin===relay && relay!==location.origin)
  check(Array.isArray(spaces) && spaces.length<=12)
  const entries=new Map()
  for(const {space,members,documents,label,roles:access,epoch,retired} of spaces){
    session.signal.throwIfAborted()
    check(typeof space==='string' && /^s_[a-f0-9]{32}$/.test(space) && !entries.has(space))
    check(Array.isArray(members) && members.includes('admin') && members.every(id=>id==='admin' || devices.includes(id)) &&
      new Set(members).size===members.length)
    check(Number.isInteger(epoch) && epoch>=1 && epoch<=12 && access?.admin==='admin')
    check(Object.entries(access).every(([id,role])=>id==='admin' || (devices.includes(id) && roles.has(role))))
    check(Array.isArray(retired) && retired.every(id=>devices.includes(id) && !Object.hasOwn(access,id)) &&
      new Set(retired).size===retired.length && members.every(id=>Object.hasOwn(access,id) || retired.includes(id)))
    check(Array.isArray(documents) && documents.length<=64 &&
      new Set(documents.map(d=>d.slot)).size===documents.length)
    const name=await decode(session.key,label,context(owner,space,members))
    const docs=new Map()
    const full=epoch+Object.keys(access).length-1+documents.filter(item=>item.trashed).length
    check(full<=12)
    for(const {doc,label,slot,revision,trashed,metadata} of documents){
      session.signal.throwIfAborted()
      check(hex(doc) && !docs.has(doc) && Number.isInteger(slot) && slot>=1 && slot<=64)
      check(Number.isSafeInteger(revision) && revision>=1 && typeof trashed==='boolean')
      const initial=await decode(session.key,label,context(owner,space,members,doc))
      const values=metadata===null?{name:initial,folder:''}:await readMetadata(session.key,metadata,metadataContext(owner,space,doc))
      docs.set(doc,{slot,revision,trashed,...values})
    }
    entries.set(space,{name,members,docs,access,epoch,retired,full})
  }
  return {entries,relay}
}

export function installTeam({owner,active,signal}){
  check(location.protocol==='http:' && location.hostname==='127.0.0.1' && !!location.port &&
    location.href===location.origin+'/drive-lab.html' && ['v1','v2'].includes(owner) && !signal.aborted)
  const panel=document.createElement('section')
  panel.className='drive-team'
  // Static controls only. Decrypted titles are always assigned as text.
  panel.innerHTML=`
    <p>Essai local · Drive ${owner}. Utilisez uniquement les fichiers fictifs du poste de confiance.</p>
    <label>Accès administrateur de ce Drive
      <input id="team-ticket" type="file" accept=".json,application/json">
    </label>
    <div class="actions">
      <button type="button" id="team-refresh" hidden>Actualiser</button>
      <button type="button" id="team-lock" hidden>Verrouiller le répertoire</button>
    </div>
    <p id="team-status" role="status"></p>
    <div id="team-content" hidden>
      <details open>
        <summary>Nouvel espace</summary>
        <form id="team-space-form" autocomplete="off">
          <label>Nom de l’espace<input id="team-space-name" required maxlength="96" spellcheck="false"></label>
          <fieldset><legend>Membres pour tous les documents</legend>
            <small>admin gère l’espace. Les droits s’appliquent à tout l’espace.</small>
            <label><input type="checkbox" id="team-alice">alice · Édition</label>
            <label><input type="checkbox" id="team-bob">bob · Édition</label>
            <label><input type="checkbox" id="team-reader">reader · Lecture seule</label>
          </fieldset>
          <button class="primary" id="team-create">Créer l’espace</button>
        </form>
      </details>
      <div id="team-directory">
        <label>Espace actif<select id="team-space" autocomplete="off"></select></label>
        <p id="team-members"></p>
        <form id="team-rights" autocomplete="off">
          <fieldset>
            <legend>Gérer les accès</legend>
            <label>Appareil<select id="team-target"></select></label>
            <label>Accès souhaité<select id="team-role"></select></label>
            <label><input type="checkbox" id="team-history">J’autorise l’accès à tout l’historique des documents existants.</label>
            <small>Ce changement ferme les sessions de l’espace. Remettez les nouveaux kits à chaque membre actif. Un appareil retiré ne pourra pas revenir.</small>
            <button id="team-change">Appliquer</button>
          </fieldset>
        </form>
        <form id="team-doc-form" autocomplete="off">
          <label>Nom du document<input id="team-doc-name" required maxlength="96" spellcheck="false"></label>
          <button class="primary" id="team-append">Créer un document</button>
        </form>
        <p>Ouvrez l’éditeur dans un nouvel onglet, chargez votre kit privé puis choisissez le même compte de test. Le verrouillage du répertoire ne ferme pas les onglets de l’éditeur.</p>
        <label><input type="checkbox" id="team-bin"> Afficher la corbeille</label>
        <ul id="team-docs"></ul>
      </div>
    </div>`
  const el=name=>panel.querySelector('#team-'+name)
  const ticket=el('ticket'),select=el('space'),status=el('status'),content=el('content')
  const lock=el('lock'),refresh=el('refresh')
  const target=el('target'),role=el('role'),history=el('history'),change=el('change')
  let session
  const live=current=>current && session===current && !signal.aborted && !current.signal.aborted && active()
  function reset(message='Répertoire verrouillé.'){
    session?.controller.abort()
    session=null
    el('bin').checked=false
    select.replaceChildren()
    el('docs').replaceChildren()
    el('members').textContent=''
    history.checked=false
    target.replaceChildren()
    role.replaceChildren()
    el('space-form').reset()
    el('doc-form').reset()
    ticket.value=''
    ticket.parentElement.hidden=false
    lock.hidden=refresh.hidden=content.hidden=true
    status.textContent=message
  }
  lock.onclick=()=>reset()
  signal.addEventListener('abort',()=>reset(''),{once:true})
  window.addEventListener('pagehide',()=>reset(''),{signal})
  function show(){
    if(!session || !live(session))return
    const space=select.value,entry=session.entries.get(space)
    el('directory').hidden=!entry
    const list=el('docs')
    list.replaceChildren()
    if(!entry)return
    const names=Object.entries(entry.access).map(([id,key])=>id+' · '+(roles.get(key)??'Administration'))
    el('members').textContent='Époque '+entry.epoch+' — '+names.join(' / ')+
      (entry.retired.length?' — Retirés : '+entry.retired.join(', '):'')+
      ' — '+(12-entry.full)+' époque(s) libre(s). Une époque est réservée par retrait possible et par restauration. Ajouter un membre demande deux époques libres.'
    target.replaceChildren(...devices.filter(id=>!entry.retired.includes(id)).map(id=>
      new Option(id+' · '+(roles.get(entry.access[id])??'Ajouter'),id)))
    el('rights').hidden=!target.value
    updateTarget()
    el('append').disabled=entry.docs.size>=64
    const sorted=[...entry.docs].sort(([,a],[,b])=>a.folder.localeCompare(b.folder,'fr') ||
      a.name.localeCompare(b.name,'fr') || a.slot-b.slot)
    for(const [doc,item] of sorted){
      const {name,slot,folder,revision,trashed}=item
      if(trashed!==el('bin').checked)continue
      const li=document.createElement('li')
      const heading=document.createElement('strong')
      heading.textContent=slot+' · '+name
      const open=document.createElement('a')
      open.textContent='Ouvrir'
      open.target='_blank'
      open.rel='noopener noreferrer'
      open.href=session.relay+'/team-axum'
      open.onclick=event=>{if(!session || !live(session))event.preventDefault()}
      const code=document.createElement('code')
      code.textContent=space+'/'+(entry.epoch>1?'epoch-'+entry.epoch+'/':'')+doc+'/<appareil>.json'
      const info=document.createElement('small')
      info.textContent=(folder?'Dossier · '+folder:'À la racine')+' · Version '+revision
      li.append(info,heading)
      const field=(id,label,value)=>{
        const input=document.createElement('input')
        input.className='team-'+id
        input.setAttribute('aria-label',label)
        input.placeholder=label
        input.maxLength=96
        input.value=value
        input.spellcheck=false
        input.autocomplete='off'
        return input
      }
      const rename=field('name','Nouveau nom',name)
      const move=field('folder','Dossier (vide pour la racine)',folder)
      const button=(operation,text)=>{
        const control=document.createElement('button')
        control.type='button'
        control.className='team-'+operation
        control.textContent=text
        control.onclick=()=>{
          if(!live(session) || session.busy || !li.isConnected)return
          if(operation==='trash' && !confirm('Placer ce document dans la corbeille ? Accès suspendu. Conservez les copies privées avant de fermer les éditeurs.'))return
          if(operation==='restore' && !confirm('Restaurer ce document ? Tous les kits de cet espace vont changer. Sauvegardez les saisies locales et remettez les nouveaux kits aux membres actifs.'))return
          const nextName=operation==='rename'?rename.value.trim():name
          const nextFolder=operation==='move'?move.value.trim():folder
          try{title(nextName);if(nextFolder)title(nextFolder)}
          catch{status.textContent='Nom ou dossier invalide.';return}
          return run(session,async current=>{
            const metadata=['rename','move'].includes(operation)?
              await writeMetadata(current.key,nextName,nextFolder,metadataContext(owner,space,doc)):null
            const result=await post(current,{action:'manage',space,epoch:entry.epoch,doc,revision,operation,metadata})
            check(live(current) && result.revision===revision+1 && result.epoch===entry.epoch+Number(operation==='restore'))
            if(operation==='restore')el('bin').checked=false
            return space
          })
        }
        return control
      }
      if(trashed)li.append(button('restore','Restaurer'))
      else{
        const trash=button('trash','Mettre à la corbeille')
        trash.disabled=entry.full>=12
        li.append(open,code,rename,button('rename','Renommer'),move,button('move','Déplacer'),trash)
      }
      list.append(li)
    }
  }
  select.onchange=()=>{el('bin').checked=false;show()}
  el('bin').onchange=show
  function updateTarget(){
    const entry=session.entries.get(select.value)
    const previous=entry.access[target.value]
    role.replaceChildren(...Array.from(roles,([id,text])=>new Option(text,id)))
    if(previous)role.add(new Option('Retirer définitivement','remove'))
    for(const option of role.options)option.disabled=option.value!=='remove' && entry.full+(previous?1:2)>12
    role.value=previous && entry.full===12?'remove':previous??'reader'
    history.checked=false
    history.parentElement.hidden=!!previous
    history.disabled=!!previous
    updateChange()
  }
  function updateChange(){
    const previous=session.entries.get(select.value).access[target.value]
    change.disabled=role.selectedOptions[0]?.disabled || (previous?previous===role.value:!history.checked)
    change.textContent=!previous?'Ajouter l’appareil':role.value==='remove'?'Retirer l’appareil':'Modifier le rôle'
  }
  target.onchange=updateTarget
  role.onchange=()=>{history.checked=false;updateChange()}
  history.onchange=updateChange
  el('rights').onsubmit=event=>{
    event.preventDefault()
    if(!live(session) || session.busy || change.disabled)return
    const space=select.value,{access,epoch,name}=session.entries.get(space)
    const id=target.value,next=role.value,adding=!access[id]
    if(change.disabled || !id || (adding && (!history.checked || next==='remove')))return
    const warning=adding?'Tout l’historique sera accessible.':next==='remove'?'Retrait définitif. Les copies déjà reçues restent lisibles.':''
    if(!confirm(name+' · '+id+' · '+(roles.get(next)??'Retrait')+'\n'+warning+'\nRenouveler les kits de tout l’espace ?'))return
    return run(session,async current=>{
      const result=await post(current,{action:'change',space,epoch,target:id,role:next,history:adding})
      check(live(current) && result.epoch===epoch+1)
      return space
    })
  }
  async function post(current,body){
    check(live(current))
    const response=await fetch('/drive-team',{method:'POST',credentials:'omit',cache:'no-store',
      signal:current.signal,redirect:'error',referrerPolicy:'no-referrer',
      headers:{'X-Guuu-Catalog':'2','Content-Type':'application/json',Authorization:'Bearer '+current.ticket},
      body:JSON.stringify(body)})
    if(!response.ok)throw Object.assign(Error('Répertoire indisponible'),{status:response.status})
    check(live(current))
    return response.json()
  }
  async function run(current,work){
    if(!live(current) || current.busy)return
    current.busy=content.inert=refresh.disabled=true
    status.textContent='Ouverture du répertoire…'
    try{
      const selected=await work(current)
      const result=await directory(current,owner,await post(current,{action:'list'}))
      if(!live(current))return
      Object.assign(current,result)
      select.replaceChildren(...Array.from(result.entries,([id,item])=>new Option(item.name,id)))
      if(result.entries.has(selected))select.value=selected
      el('create').disabled=result.entries.size>=12
      refresh.hidden=content.hidden=false
      show()
      status.textContent='Prêt · '+result.entries.size+' espace(s).'
    }catch(error){
      if(session===current && error.status===409)status.textContent='Conflit de version. Actualisez le répertoire avant de réessayer.'
      else if(session===current && error.status===426)reset('Client trop ancien. Mettez à jour le laboratoire.')
      else if(session===current)reset('Accès refusé ou opération non confirmée. Rechargez votre fichier avant de réessayer.')
    }finally{
      if(session===current)current.busy=content.inert=refresh.disabled=false
    }
  }
  ticket.onchange=()=>{
    const file=ticket.files[0]
    if(!file || session || !active())return
    const controller=new AbortController()
    session={controller,signal:controller.signal}
    ticket.value=''
    ticket.parentElement.hidden=true
    lock.hidden=false
    return run(session,async current=>{
      check(file.size>0 && file.size<=2048)
      const data=JSON.parse(decoder.decode(await file.arrayBuffer()))
      check(live(current) && Object.keys(data).sort().join(',')==='owner,secret,ticket' && data.owner===owner &&
        hex(data.ticket) && hex(data.secret) && data.ticket!==data.secret)
      current.ticket=data.ticket
      const bytes=Uint8Array.from(data.secret.match(/../g),pair=>parseInt(pair,16))
      try{current.key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}
      finally{bytes.fill(0)}
    })
  }
  refresh.onclick=()=>run(session,()=>select.value)
  el('space-form').onsubmit=event=>{
    event.preventDefault()
    return run(session,async current=>{
      const space='s_'+randomId().slice(0,32)
      const members=['admin',...['alice','bob','reader'].filter(id=>el(id).checked)]
      const label=await encode(current.key,el('space-name').value,context(owner,space,members))
      const result=await post(current,{action:'create',space,members,label})
      check(live(current) && result.space===space)
      el('space-form').reset()
      return space
    })
  }
  el('doc-form').onsubmit=event=>{
    event.preventDefault()
    return run(session,async current=>{
      const space=select.value,doc=randomId()
      const {members,epoch}=current.entries.get(space)
      const scope=context(owner,space,members,doc)
      const label=await encode(current.key,el('doc-name').value,scope)
      const result=await post(current,{action:'append',space,doc,label,epoch})
      check(live(current) && result.doc===doc)
      el('bin').checked=false
      el('doc-form').reset()
      return space
    })
  }
  return panel
}
