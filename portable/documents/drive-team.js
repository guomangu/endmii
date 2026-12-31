// Loaded only by the loopback fixture. No Drive session or storage credentials.
import {randomId,seal,unseal} from '../crypto.js'

const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const roles=new Map([['admin','Administration'],['alice','Édition'],['bob','Édition'],['reader','Lecture seule']])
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

async function directory(session,owner,{spaces,relay}){
  check(typeof relay==='string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(relay) &&
    new URL(relay).origin===relay && relay!==location.origin)
  check(Array.isArray(spaces) && spaces.length<=12)
  const entries=new Map()
  for(const {space,members,documents,label} of spaces){
    session.signal.throwIfAborted()
    check(typeof space==='string' && /^s_[a-f0-9]{32}$/.test(space) && !entries.has(space))
    check(Array.isArray(members) && members.includes('admin') && members.every(id=>roles.has(id)) &&
      new Set(members).size===members.length)
    check(Array.isArray(documents) && documents.length<=64 &&
      new Set(documents.map(d=>d.slot)).size===documents.length)
    const name=await decode(session.key,label,context(owner,space,members))
    const docs=new Map()
    for(const {doc,label,slot} of documents){
      session.signal.throwIfAborted()
      check(hex(doc) && !docs.has(doc) && Number.isInteger(slot) && slot>=1 && slot<=64)
      docs.set(doc,{slot,name:await decode(session.key,label,context(owner,space,members,doc))})
    }
    entries.set(space,{name,members,docs})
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
            <small>admin gère l’espace. La liste reste fixe après création.</small>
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
        <form id="team-doc-form" autocomplete="off">
          <label>Nom du document<input id="team-doc-name" required maxlength="96" spellcheck="false"></label>
          <button class="primary" id="team-append">Créer un document</button>
        </form>
        <p>Ouvrez l’éditeur dans un nouvel onglet, chargez votre kit privé puis choisissez le même compte de test. Le verrouillage du répertoire ne ferme pas les onglets de l’éditeur.</p>
        <ul id="team-docs"></ul>
      </div>
    </div>`
  const el=name=>panel.querySelector('#team-'+name)
  const ticket=el('ticket'),select=el('space'),status=el('status'),content=el('content')
  const lock=el('lock'),refresh=el('refresh')
  let session
  const live=current=>current && session===current && !signal.aborted && !current.signal.aborted && active()
  function reset(message='Répertoire verrouillé.'){
    session?.controller.abort()
    session=null
    select.replaceChildren()
    el('docs').replaceChildren()
    el('members').textContent=''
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
    el('members').textContent=entry.members.map(id=>id+' · '+roles.get(id)).join(' / ')
    el('append').disabled=entry.docs.size>=64
    for(const [doc,{name,slot}] of entry.docs){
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
      code.textContent=space+'/'+doc+'/<appareil>.json'
      li.append(heading,open,code)
      list.append(li)
    }
  }
  select.onchange=show
  async function post(current,body){
    check(live(current))
    const response=await fetch('/drive-team',{method:'POST',credentials:'omit',cache:'no-store',
      signal:current.signal,redirect:'error',referrerPolicy:'no-referrer',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+current.ticket},
      body:JSON.stringify(body)})
    check(response.ok && live(current))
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
    }catch{
      if(session===current)reset('Accès refusé ou opération non confirmée. Rechargez votre fichier avant de réessayer.')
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
      const scope=context(owner,space,current.entries.get(space).members,doc)
      const label=await encode(current.key,el('doc-name').value,scope)
      const result=await post(current,{action:'append',space,doc,label})
      check(live(current) && result.doc===doc)
      el('doc-form').reset()
      return space
    })
  }
  return panel
}
