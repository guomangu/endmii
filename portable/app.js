import {open} from './engine.js'
import {preview, download, closeViewer} from './viewer.js'

const $ = id => document.getElementById(id)
const accounts = new Map()
const categories = ['Images','Musique','Vidéos','Documents','Autres']
const sections = ['Mes fichiers','Favoris','Récents','Reprendre',...categories]
let current, pending, hook, parent = '', section = sections[0], generation = 0, busy = false
const text = (tag, value, cls) => {
  const node = document.createElement(tag)
  node.textContent = value
  if (cls) node.className = cls
  return node
}
const button = (label, action, cls) => {
  const node = text('button',label,cls)
  node.type = 'button'
  node.onclick = action
  return node
}
const normalize = value => String(value).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const types = [
  /\.(png|jpe?g|gif|webp|heic|avif|bmp|tiff?|svg)$/i,
  /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|wma)$/i,
  /\.(webm|mp4|mov|m4v|mkv|avi|ogv)$/i,
  /\.(pdf|txt|md|docx?|pptx?|xlsx?|od[tsp]|json|csv|log|srt|vtt)$/i
]
function category(entry) {
  if(entry.folder) return 'Dossiers'
  const index = ['image/','audio/','video/'].findIndex(prefix=>entry.type?.startsWith(prefix))
  return categories[index >= 0 ? index : types.findIndex(re=>re.test(entry.name))] || 'Autres'
}
function size(bytes) {
  const n = Math.min(4,Math.floor(Math.log(Math.max(1,bytes))/Math.log(1024)))
  return (bytes/1024**n).toLocaleString('fr-FR',{maximumFractionDigits:1})+' '+['o','Kio','Mio','Gio','Tio'][n]
}
function progress(message='') { $('status').textContent = message }
function error(message='') { $('error').textContent = message }
function working(value) {
  busy = value
  $('login').inert = $('simple-access').inert = $('back').inert = value
  document.querySelector('.workspace').inert = $('sections').inert = value
  $('add').disabled = $('account').disabled = value
  $('drive').setAttribute('aria-busy',String(value))
}
function wipe() {
  for(const id of ['url','region','username','accessKey','secretKey','password','recovery-key']) $(id).value=''
  $('ack').checked = false
  $('continue').disabled = true
}
function acknowledge(key) {
  if(!key) throw new Error()
  $('recovery-key').value = key
  $('ack').checked = false
  $('continue').disabled = true
  $('ack').onchange = ()=>{ $('continue').disabled = !$('ack').checked }
  $('recovery').oncancel = event=>event.preventDefault()
  return new Promise(resolve=>{
    $('continue').onclick = ()=>{
      if(!$('ack').checked) return
      $('recovery').close()
      resolve()
    }
    $('recovery').showModal()
  })
}
export function setLoginHook(fn) { hook = fn }
export async function login(config,password,options={}) {
  return signIn(config,password,options,false)
}
async function signIn(config,password,options,interactive) {
  if(busy) throw new Error('Une opération est déjà en cours.')
  const ticket = ++generation
  working(true)
  error()
  progress('Ouverture du compte…')
  let session
  try {
    if(!options.recover && password.length < 12) throw new Error()
    session = await open(config,password,{...options,onProgress:message=>{
      if(ticket===generation) progress(message)
    }})
    if(ticket!==generation) throw new Error()
    pending = session
    if(options.create) { await acknowledge(session.recovery); session.recovery=null }
    if(ticket!==generation) throw new Error()
    progress()
    if(interactive && hook && !options.recover) {
      try { await hook(config,password) }
      catch { error('Compte ouvert. Mémorisation indisponible sur cet appareil.') }
    }
    if(ticket!==generation) throw new Error()
    const previous = accounts.get(session.id)
    if(previous && previous.session!==session) previous.session.lock()
    accounts.set(session.id,{session,label:session.label+' · '+new URL(config.url).hostname})
    pending = undefined
    activate(session)
    return session
  } catch {
    session?.lock()
    if(ticket===generation) progress()
    const message = 'Ouverture impossible. Vérifiez le mode, le bucket, la région et les identifiants.'
    if(ticket===generation) error(message)
    throw new Error(message)
  } finally {
    if(ticket===generation) {
      pending = undefined
      wipe()
      working(false)

    }
  }
}
$('mode').onchange = ()=>{
  const recover = $('mode').value==='recover'
  $('credential').textContent = recover?'Clé de récupération':'Mot de passe GUUU · 12 caractères minimum'
  $('password').minLength = recover?1:12
  $('password').value=''
  $('creation').hidden = $('mode').value!=='create'
  $('remember-access').hidden = recover
  $('connect').textContent = ['Se connecter','Créer mon compte','Récupérer mon compte'][$('mode').selectedIndex]
}
$('login').onsubmit = event=>{
  event.preventDefault()
  const config = Object.fromEntries(['url','region','username','accessKey','secretKey'].map(id=>[id,$(id).value]))
  void signIn(config,$('password').value,{create:$('mode').value==='create',recover:$('mode').value==='recover'},true).catch(()=>{})
}
function clearDrive(){
  void closeViewer().catch(()=>{})
  for(const id of ['search','folder-name','files','folders']) $(id).value=''
  for(const id of ['entries','heading','crumbs','count','account']) $(id).replaceChildren()
  $('folder-dialog').close()
  parent=''
}
function showLogin(){
  clearDrive()
  wipe()
  $('mode').value='login'
  $('mode').onchange()
  $('drive').hidden=true
  $('access').hidden=false
  $('back').hidden=!current
}
function activate(session){
  clearDrive()
  current=session
  $('drive').hidden=false
  $('access').hidden=true
  for(const [id,account] of accounts) $('account').add(new Option(account.label,id))
  $('account').value=current.id
  navigate()
}
function lock(all=false){
  generation++
  working(false)
  clearDrive()
  pending?.lock()
  pending=undefined
  $('recovery').close()
  wipe()
  if(all) {
    for(const {session} of accounts.values()) session.lock()
    accounts.clear()
  } else if(current) {
    current.lock()
    accounts.delete(current.id)
  }
  current=undefined
  progress()
  error()
  if(accounts.size) activate(accounts.values().next().value.session)
  else showLogin()
}
window.addEventListener('pagehide',()=>lock(true))
$('lock').onclick=()=>lock()
$('back').onclick=()=>{error();activate(current)}
$('add').onclick=()=>{error();progress();showLogin()}
$('account').onchange=()=>{if(!busy){error();progress();activate(accounts.get($('account').value).session)}}

async function run(action,success=''){
  if(!current || busy) return
  const ticket=++generation
  working(true)
  error()
  progress('Opération en cours…')
  try {
    await action(current,message=>{if(ticket===generation) progress(message)})
    if(ticket===generation) progress(success)
  } catch {
    if(ticket===generation) {
      progress()
      error('Opération impossible. Vérifiez les droits et la connexion, puis actualisez avant de réessayer.')
    }
  } finally {
    if(ticket===generation){ working(false); render() }
  }
}
function navigate(next=sections[0],id=''){
  section=next
  parent=id
  $('search').value=''
  $('filter').value=''
  render()
}
function render(){
  const query=normalize($('search').value.trim())
  const local=!query && section===sections[0]
  const byId=new Map(current.entries.map(e=>[e.id,e]))
  if(!byId.has(parent)) parent=''
  const trail=[]
  let folder=byId.get(parent)
  while(folder && !trail.includes(folder)){ trail.unshift(folder);folder=byId.get(folder.parent) }
  $('crumbs').replaceChildren()
  if(local && parent) {
    $('crumbs').append(button('Mes fichiers',()=>navigate()))
    for(const e of trail.slice(0,-1)) $('crumbs').append(' / ',button(e.name,()=>navigate(undefined,e.id)))
  }
  $('heading').textContent=query?'Résultats du compte':local && parent?byId.get(parent).name:section
  $('imports').hidden=!local
  for(const node of $('sections').children) node.setAttribute('aria-pressed',String(!query && node.textContent===section))
  const visible=current.entries.filter(e=>{
    const kind=category(e)
    if($('filter').value && $('filter').value!==kind) return false
    if(query) return normalize([e.name,...(e.tags||[])].join(' ')).includes(query)
    if(local) return e.parent===parent
    if(section==='Favoris') return e.favorite
    if(section==='Récents') return !e.folder
    if(section==='Reprendre') return !e.folder && e.resume>0
    return kind===section
  }).sort((a,b)=>section==='Récents'?b.modified-a.modified:Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name,'fr',{numeric:true}))
  $('count').textContent=visible.length+' élément'+(visible.length===1?'':'s')
  const rows=document.createDocumentFragment()
  for(const e of visible){
    const row=text('article','','entry')
    const openEntry=button(e.name,()=>e.folder?navigate(undefined,e.id):run(s=>preview(s,e,visible)),'open')
    openEntry.prepend(text('small',e.folder?'DOS':e.name.split('.').pop().slice(0,4).toUpperCase(),'badge'))
    const details=[e.folder?'Dossier':size(e.size),new Date(e.modified).toLocaleDateString('fr-FR')]
    if(e.resume>0) details.push('Reprise à '+Math.floor(e.resume/60)+':'+String(Math.floor(e.resume%60)).padStart(2,'0'))
    if(e.tags?.length) details.push(e.tags.join(' · '))
    openEntry.append(text('small',details.join(' · ')))
    const star=button(e.favorite?'★':'☆',()=>run(s=>s.favorite(e.id,!e.favorite)),'favorite')
    star.setAttribute('aria-label','Favori · '+e.name)
    star.setAttribute('aria-pressed',String(!!e.favorite))
    row.append(openEntry,star)
    row.append(button('Étiquettes',()=>{
      const value=prompt('Étiquettes séparées par des virgules',(e.tags||[]).join(', '))
      if(value!==null) void run(s=>s.tags(e.id,[...new Set(value.split(',').map(t=>t.trim()).filter(Boolean))]))
    },'tags'))
    if(!e.folder) row.append(button('Télécharger',()=>run(s=>download(s,e)),'download'))
    rows.append(row)
  }
  if(!visible.length) rows.append(text('p',local && !$('filter').value?'Cet espace est vide. Importez des fichiers ou créez un dossier.':'Aucun élément pour cette sélection.','empty'))
  $('entries').replaceChildren(rows)
}
for(const label of sections) $('sections').append(button(label,()=>navigate(label)))
$('filter').add(new Option('Tous les types',''))
for(const kind of ['Dossiers',...categories]) $('filter').add(new Option(kind,kind))
$('filter').onchange=render
$('search').oninput=render
$('refresh').onclick=()=>run(s=>s.refresh(),'Liste actualisée.')
$('mkdir').onclick=()=>{ $('folder-name').value=''; $('folder-dialog').showModal() }
$('cancel').onclick=()=>$('folder-dialog').close()
$('new-folder').onsubmit=event=>{
  event.preventDefault()
  const name=$('folder-name').value.trim()
  if(!name) return
  $('folder-dialog').close()
  void run(s=>s.mkdir(parent,name),'Dossier créé.')
}
for(const [id,trigger] of [['files','upload-files'],['folders','upload-folder']]){
  $(trigger).onclick=()=>$(id).click()
  $(id).onchange=()=>{
    const files=Array.from($(id).files)
    $(id).value=''
    if(files.length) void run((s,report)=>s.upload(parent,files,report),'Import terminé.')
  }
}
function theme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light'
  $('theme').textContent=dark?'Thème clair':'Thème sombre'
}
theme(matchMedia('(prefers-color-scheme: dark)').matches)
$('theme').onclick=()=>theme(document.documentElement.dataset.theme!=='dark')
