import {checkTaskLink,takeTaskLink,sendTaskLink} from '../documents/task-link.js'
import {projectPanel} from './project.js'
import {signAcceptance,signLogin} from './web-signatures.mjs'
import {readTransfer,writeTeamRich,writeTeamText} from '../documents/team-transfer.js'
import {teamClient} from './client.mjs'
import {browserProof} from './browser-proof.mjs'
import {openBrowserOutbox} from './browser-outbox.mjs'

const el = id => document.getElementById(id)
const editor = el('editor'), kit = el('kit')
const axum=location.protocol==='http:' && location.hostname==='127.0.0.1' &&
  !!location.port && location.pathname==='/team-axum'
const login=el('oidc-login'),slot=el('document-slot')
function kitName(number,device,epoch){
  return (number===1?'':'doc-'+number+'-')+device+'-'+epoch+'.json'
}
if(axum){
  el('start').querySelector('aside').hidden=true
  el('ax-join').hidden=false
  el('start').querySelector('h1').textContent='Ouvrir un document'
  el('start').querySelector('h1 + p').textContent='Choisissez le même document sur chaque appareil. Pour en changer, fermez la session puis ouvrez le kit du nouveau document.'
  el('document-choice').hidden=false
  slot.onchange=()=>{
    kit.value=''
    el('document-example').textContent='Avec un kit du Drive, la sélection est automatique. Exemple pour Alice dans l’espace essai · '+kitName(Number(slot.value),'alice',1)
  }
  slot.onchange()
  el('warning').textContent='Choisissez un kit de test sans jeton. Les clés privées restent sur cet appareil. La connexion locale utilise un second facteur simulé.'
}
const originalDevices = ['admin','alice','bob','reader']
const roles = {admin:'Administration',editor:'Édition',reader:'Lecture seule',commenter:'Commentaires'}
const hex = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
let active

function check(ok) {
  if (!ok) throw Error('Données de test invalides')
}
function status(text,error=false) {
  el('status').textContent = text
  el('status').dataset.error = String(error)
}
function relayError(error) {
  if (axum && error.status===401) return 'Session expirée. Reconnectez-vous.'
  if (error.status===403) return 'Accès refusé.'
  if (error.status===409) return 'Époque expirée, quarantaine ou conflit.'
  if (error.status===507) return 'Quota du relais atteint.'
}
const deviceRole=device=>device==='guest'?'commenter':['reader','admin','commenter'].includes(device)?device:'editor'
const guestId=value=>typeof value==='string' && /^g_[a-f0-9]{16}$/.test(value)
const guestName=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,48}$/.test(value)
const guestRole=value=>['reader','commenter','editor'].includes(value)
function displayName(device) {
  const member=active?.directory?.get(device)
  return member ? member.subject+' ('+device+')' : device
}
async function parse(file) {
  check(file && file.size>0 && file.size<=16384)
  const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
  const threads=Object.hasOwn(data,'commentKeys')
  const presence=Object.hasOwn(data,'presenceKeys')
  check(!presence || threads)
  let devices=threads ? [...originalDevices,'commenter'] : originalDevices
  const selective=data.selective===true
  const configurable=Object.hasOwn(data,'members')
  const directory=new Map()
  if (configurable) {
    check(selective && presence && Array.isArray(data.members) && data.members.length>=1 && data.members.length<=8)
    for (const member of data.members) {
      check(Object.keys(member).sort().join(',')==='device,publicKey,role,subject')
      check(guestId(member.device) && guestName(member.subject) && guestRole(member.role))
      check(!directory.has(member.device))
      directory.set(member.device,member)
      devices.push(member.device)
    }
  } else if (threads && data.authors?.length===6) devices.push('guest')
  if (selective) check(devices.length>=6 && presence)
  const fields=(axum?'activeDevices,':'')+(threads?'authors,commentKeys,':'authors,')
  const joined=axum && Object.hasOwn(data,'guestJoined')
  const documentFields=axum?'device,doc,documentSlot,epoch,'+(joined?'guestJoined,':'')+'keys,loginPrivateKey,':'device,doc,epoch,keys,'
  check(Object.keys(data).sort().join(',')===fields+documentFields+(configurable?'members,':'')+'org,'+(presence?'presenceKeys,':'')+'privateKey,role,'+(selective?'selective,':'')+'space'+(axum?'':',token'))
  const {org,space,doc,device,role,token,epoch,privateKey,authors,keys} = data
  const drive=axum && typeof org==='string' && /^d_[a-f0-9]{32}$/.test(org)
  if(drive){
    check(space==='s_'+org.slice(2) && Number.isInteger(epoch) && epoch>=1 && epoch<=12 && !joined && !selective && !configurable)
    check(Array.isArray(data.activeDevices) && data.activeDevices.every(id=>originalDevices.includes(id)))
    check(Array.isArray(authors) && authors.length<=originalDevices.length)
    devices=authors.map(entry=>entry[0])
    check(devices.every(id=>originalDevices.includes(id)) && data.activeDevices.every(id=>devices.includes(id)))
    if(epoch===1)check(data.activeDevices.length===devices.length)
  }
  check((drive || org==='atelier') && validSpace(space,selective || axum) && hex(doc) && devices.includes(device))
  if (axum) {
    const {loginPrivateKey,documentSlot}=data
    if(drive) check(Number.isInteger(documentSlot) && documentSlot>=1 && documentSlot<=64)
    else check([1,2,3,4].includes(documentSlot) && (space==='essai' || documentSlot===1))
    check(typeof loginPrivateKey==='string' && loginPrivateKey.length<=512 &&
      loginPrivateKey.startsWith('-----BEGIN PRIVATE KEY-----') && loginPrivateKey!==privateKey)
    const members=data.activeDevices
    check(!selective && presence && Array.isArray(members) && members.includes(device) && members.includes('admin'))
    if(joined) check(space==='essai' && data.guestJoined===true && devices.includes('guest'))
    check(members.every(id=>originalDevices.includes(id) || (joined && id==='guest')) && new Set(members).size===members.length)
    if(!drive) check(epoch===originalDevices.length-members.length+1+(joined?2:0))
  } else check(hex(token))
  if(drive && epoch>1) check(device==='admin'?role==='admin':guestRole(role))
  else check(role===(directory.get(device)?.role ?? deviceRole(device)))
  check(typeof privateKey==='string' && privateKey.length<=512 && privateKey.startsWith('-----BEGIN PRIVATE KEY-----'))
  check(Array.isArray(authors) && authors.length===devices.length)
  for (const entry of authors) {
    check(Array.isArray(entry) && entry.length===2 && devices.includes(entry[0]))
    check(typeof entry[1]==='string' && entry[1].length<=512 && entry[1].startsWith('-----BEGIN PUBLIC KEY-----'))
  }
  const trusted=new Map(authors)
  check(trusted.size===devices.length)
  if (drive || configurable) {
    check(new Set(trusted.values()).size===devices.length)
    for (const member of directory.values()) check(member.publicKey===trusted.get(member.device))
  }
  check((selective || axum ? Number.isSafeInteger(epoch) && epoch>0 : epoch===1 || (epoch===2 && device!=='bob' && device!=='guest')) && Array.isArray(keys) && keys.length===epoch)
  const seen=new Set()
  const result={...data,directory,keys:await importRing(keys,epoch,seen)}
  if (threads) result.commentKeys=await importRing(data.commentKeys,epoch,seen)
  if (presence) result.presenceKeys=await importRing(data.presenceKeys,epoch,seen)
  return result
}
async function importRing(keys,epoch,seen) {
  check(Array.isArray(keys) && keys.length===epoch)
  const ring = new Map()
  for (const entry of keys) {
    check(Array.isArray(entry) && entry.length===2 && entry[0]===ring.size+1)
    const encoded = entry[1]
    check(typeof encoded==='string' && encoded.length===44)
    check(!seen.has(encoded))
    seen.add(encoded)
    const binary = atob(encoded)
    check(binary.length===32 && btoa(binary)===encoded)
    const bytes = Uint8Array.from(binary,c=>c.charCodeAt(0))
    try {
      const usages=axum && entry[0]<epoch ? ['decrypt'] : ['encrypt','decrypt']
      ring.set(entry[0],await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,usages))
    } finally { bytes.fill(0) }
  }
  return ring
}
// Sign out independently of the aborted editing requests. A late acknowledgement
// must not change the status of another session or a subsequent login attempt.
let logoutGeneration=0
async function revokeSession(token){
  try {
    const result=await fetch('/logout',{
      method:'POST',credentials:'omit',mode:'same-origin',redirect:'error',cache:'no-store',
      keepalive:true,signal:AbortSignal.timeout(5000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}'
    })
    return result.status===204
  } catch { return false }
}
function expired(s){
  if (!axum || !s?.token || active!==s) return false
  if (Date.now()<s.expiresAt && performance.now()<s.deadline) return false
  close(true)
  return true
}
async function request(s,route,token,body) {
  check(!expired(s))
  check(active===s && ['roster','invite','cancel','accept','append','pull','revoke','rotate','snapshot','latest','initialize','presence'].includes(route))
  if (route==='presence') check(s.online && !s.blocked && !s.rotating && (body.cipher==='leave' ? s.leaving : s.presence))
  if (route==='initialize') check((s.transfer?.sending || s.initializing || s.pdfInit) && blank(s))
  if (route==='snapshot') check(s.saving && eligible(s))
  const response = await fetch('/'+route,{
    method:'POST',credentials:'omit',mode:'same-origin',redirect:'error',cache:'no-store',
    signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(7000)]),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)
  })
  // Revocation also invalidates the administrator's session. An older poll
  // must not hide the private rotation instructions before /revoke returns.
  if (s.driveFiles && active===s && response.status===403 && !el('workspace').hidden && !s.blocked)
    stop(s,'Accès refusé. Document en corbeille ou droits modifiés. Téléchargez votre copie privée avant de fermer.')
  if (axum && active===s && response.status===401 && (!s.rotating || route==='revoke')) close(true)
  check(active===s && !expired(s))
  if (!response.ok) throw Object.assign(Error('Requête refusée'),{status:response.status})
  check(Number(response.headers.get('content-length'))<=120*1024*1024)
  const result = await response.json()
  check(active===s && !expired(s))
  return result
}

const presenceEnabled=el('presence-enabled')
presenceEnabled.checked=false
function clearPresence(s) {
  if (s) {
    clearInterval(s.presence?.timer)
    clearInterval(s.presence?.expiry)
    s.presence=null
  }
  presenceEnabled.checked=false
  el('presence-list').replaceChildren()
  el('presence-status').textContent=''
}
function expirePresence() {
  for (const node of [...el('presence-list').children]) {
    if (Number(node.dataset.expires)<=Date.now()) node.remove()
  }
}
async function pollPresence(s,p) {
  if (s!==active || s.presence!==p || p.busy || s.blocked || s.rotating || !s.online) return
  p.busy=true
  try {
    const ready=!s.dirty && !s.composing && !s.client.pending && !s.transfer && editor.value===s.client.text
    const peers=await s.client.presence(ready?editor.selectionStart:null,ready?editor.selectionEnd:null)
    if (s!==active || s.presence!==p || !s.online || s.rotating) return
    const rows=[]
    for (const {device,start,end,expires} of peers) {
      if (!Number.isFinite(expires) || expires<=Date.now() || device===s.device) continue
      const row=document.createElement('li')
      row.dataset.device=device
      row.dataset.expires=String(Math.min(expires,Date.now()+6000))
      let position='en ligne'
      if (Number.isInteger(start) && Number.isInteger(end) && start>=0 && end>=start) {
        position=start===end?'curseur '+start:'sélection '+start+' – '+end
        row.dataset.start=String(start)
        row.dataset.end=String(end)
      }
      row.textContent=displayName(device)+' · '+position
      rows.push(row)
    }
    el('presence-list').replaceChildren(...rows)
    el('presence-status').textContent='Présence active'
  } catch(error) {
    if (s!==active || s.presence!==p || s.rotating) return
    if (error.status===403 || error.status===409) stop(s,relayError(error))
    else el('presence-status').textContent='Présence momentanément indisponible.'
  } finally { p.busy=false }
}
presenceEnabled.onchange=async()=>{
  const s=active
  if (!s?.canShare || s.blocked || s.rotating) return
  if (presenceEnabled.checked) {
    const p=s.presence={}
    p.timer=setInterval(()=>pollPresence(s,p),1500)
    p.expiry=setInterval(expirePresence,200)
    el('presence-status').textContent='Activation…'
    await pollPresence(s,p)
  } else {
    clearPresence(s)
    if (!s.online) return
    s.leaving=true
    presenceEnabled.disabled=true
    try {
      await s.client.leave()
    } catch(error) {
      if (active!==s || s.blocked || s.rotating) return
      if (error.status===403 || error.status===409) stop(s,relayError(error))
      else el('presence-status').textContent='Retrait non confirmé. La présence expire après six secondes.'
    } finally {
      s.leaving=false
      if (active===s) render(s)
    }
  }
}

function commentStatus(message,error=false) {
  el('comment-status').textContent=message
  el('comment-status').dataset.error=String(error)
}
function clearComments() {
  el('comments').hidden=true
  el('comment-text').value=''
  el('comment-count').textContent=''
  el('comment-list').replaceChildren()
  commentStatus('')
}
function canComment(s) {
  return active===s && s?.writer && s.online && !s.blocked && !s.rotating && !s.sending &&
    !s.transfer && !s.dirty && !s.composing && !s.client.pending && s.client.text===editor.value
}
function commentControls(s) {
  if (!s.threads) return
  if (s.blocked) return clearComments()
  el('comments').hidden=false
  el('comment-compose').hidden=!s.writer
  el('comment-text').disabled=!s.writer || s.sending
  const disabled=!canComment(s) || s.running
  el('comment-add').disabled=disabled
  for (const button of el('comment-list').querySelectorAll('.reply-add')) button.disabled=disabled
  for (const field of el('comment-list').querySelectorAll('.reply-text')) field.disabled=!!s.sending
}
function paragraph({device,text},reply=false) {
  const line=document.createElement('p')
  if (reply) line.className='reply'
  const author=document.createElement('b')
  author.textContent=displayName(device)
  line.append(author,document.createTextNode(' · '+text))
  return line
}
function threadNode(s,thread) {
  const article=document.createElement('article')
  article.dataset.id=thread.id
  const anchor=document.createElement('button')
  anchor.className='comment-anchor'
  anchor.onclick=()=>{
    if (active!==s || s.blocked || editor.value!==s.client.text) return
    const position=s.client.comments.find(item=>item.id===thread.id)
    if (!position || position.detached) return
    editor.focus()
    editor.setSelectionRange(position.start,position.end)
  }
  const replies=document.createElement('div')
  replies.className='replies'
  article.append(anchor,paragraph(thread),replies)
  if (s.writer) {
    const input=document.createElement('textarea')
    input.className='reply-text'
    input.maxLength=2000
    input.autocomplete='off'
    input.spellcheck=false
    input.setAttribute('aria-label','Réponse à '+displayName(thread.device))
    const send=document.createElement('button')
    send.className='reply-add'
    send.textContent='Répondre'
    send.onclick=()=>sendComment(s,input,thread.id)
    article.append(input,send)
  }
  return article
}
// Keep each reply field and focus across polls. Only append verified messages.
function paintComments(s) {
  if (active!==s || !s.threads || s.blocked || s.rotating || s.dirty || s.composing) return
  const list=el('comment-list')
  const nodes=new Map([...list.children].map(node=>[node.dataset.id,node]))
  const threads=s.client.comments
  el('comment-count').textContent='('+threads.length+')'
  for (const thread of threads) {
    let node=nodes.get(thread.id)
    if (!node) {
      node=threadNode(s,thread)
      list.append(node)
    }
    const anchor=node.querySelector('.comment-anchor')
    node.dataset.detached=String(thread.detached)
    anchor.disabled=thread.detached
    anchor.textContent=thread.detached ? 'Passage détaché' :
      'Voir le passage · '+editor.value.slice(thread.start,Math.min(thread.end,thread.start+80))
    const replies=node.querySelector('.replies')
    for (const reply of thread.replies.slice(replies.childElementCount)) replies.append(paragraph(reply,true))
  }
}
function invalidateSelection() {
  if (editor.selectionStart===editor.selectionEnd) return
  editor.setSelectionRange(editor.selectionStart,editor.selectionStart)
  if (el('comment-text').value) commentStatus('Texte modifié. Sélectionnez à nouveau le passage.',true)
}
async function pullComments(s) {
  if(active!==s || s.client.project || s.client.pdf || s.client.rich) return
  if (active!==s || !s.threads || s.blocked || s.rotating || !s.online || s.dirty || s.composing) return
  try {
    await s.client.syncComments()
    paintComments(s)
  } catch(error) {
    if (active!==s) return
    if (error.status===403 || error.status===409) throw error
    commentStatus('Lecture des commentaires interrompue.',true)
  }
}
async function sendComment(s,input,id) {
  if (!canComment(s) || s.running) return
  const message=input.value.trim()
  if (!message || message.length>2000 || !message.isWellFormed())
    return commentStatus('Saisissez un message de 1 à 2 000 caractères.',true)
  const start=editor.selectionStart,end=editor.selectionEnd
  if (!id && end<=start) return commentStatus('Sélectionnez le passage à commenter.',true)
  s.sending=true
  render(s)
  commentStatus('Envoi chiffré…')
  try {
    if (id) await s.client.reply(id,message)
    else await s.client.comment(start,end,message)
    if (active!==s) return
    input.value=''
    commentStatus(id?'Réponse publiée.':'Commentaire publié.')
    await pullComments(s)
  } catch(error) {
    if (active!==s) return
    if (error.status===403 || error.status===409) stop(s,relayError(error))
    else commentStatus(relayError(error) ?? 'Envoi non confirmé. Vérifiez le fil avant de réessayer.',true)
  } finally {
    if (active===s) {
      s.sending=false
      render(s)
    }
  }
}
el('comment-add').onclick=()=>sendComment(active,el('comment-text'))

function transferStatus(text,error=false) {
  el('transfer-status').textContent=text
  el('transfer-status').dataset.error=String(error)
}
function clearTransfer(s) {
  if (s) s.transfer=null
  for (const id of ['file','password','text']) el('transfer-'+id).value=''
  for (const id of ['name','revision']) el('transfer-'+id).textContent=''
  el('transfer-review').hidden=el('transfer-confirm').hidden=true
  el('transfer-fields').hidden=el('transfer-preview').hidden=false
}
function blank(s) {
  return s && s===active && !s.reader && !s.blocked && !s.rotating && !s.composing &&
    !s.dirty && !s.client.pending && s.client.after===0 && s.client.text==='' && !el('workspace').hidden
}
function renderTransfer(s) {
  const available=blank(s) && !s.initializing && !s.pdfFrame
  if (!available && s.transfer && !s.transfer.sending) {
    clearTransfer(s)
    transferStatus('Import interrompu. Vérifiez la note et votre accès.',true)
  } else if (!available && !s.transfer && !el('transfer').hidden) {
    clearTransfer(s)
    transferStatus('')
  }
  el('transfer').hidden=!available && !s.transfer
  el('transfer-preview').disabled=!available || !s.online || !!s.transfer
  el('transfer-fields').inert=!!s.transfer
  el('transfer-confirm').disabled=!s.transfer?.preview || s.transfer.sending
  el('transfer-cancel').disabled=!!s.transfer?.sending
}
el('transfer-cancel').onclick=()=>{
  const s=active
  if (!s || s.transfer?.sending) return
  clearTransfer(s)
  transferStatus('')
  render(s)
}
el('transfer-preview').onclick=async()=>{
  const s=active
  if (!blank(s) || expired(s) || !s.online || s.initializing || s.pdfFrame || s.transfer) return
  const file=el('transfer-file').files[0]
  const password=el('transfer-password').value
  el('transfer-password').value=''
  if (!file || !/\.guuu$/i.test(file.name) || !file.size || file.size>512*1024)
    return transferStatus('Choisissez un fichier .guuu de 512 Kio maximum.',true)
  const transfer=s.transfer={}
  render(s)
  // Disabling between pointerdown and click loses the request. Reserve the
  // transfer instead, then recheck the destination after the in-flight poll.
  if (s.running) {
    transferStatus('Vérification de la note…')
    await s.running
    if (active!==s || expired(s) || transfer!==s.transfer) return
    if (!blank(s) || !s.online || s.initializing) {
      clearTransfer(s)
      render(s)
      return transferStatus('Import interrompu. Vérifiez la note et votre accès.',true)
    }
  }
  transferStatus('Déchiffrement local…')
  try {
    const bytes=new Uint8Array(await file.arrayBuffer())
    if (active!==s || expired(s) || transfer!==s.transfer) return
    const preview=await readTransfer(bytes,password)
    if (active!==s || expired(s) || transfer!==s.transfer) return
    check(blank(s))
    transfer.preview=preview
    el('transfer-text').value=preview.format==='rich' ? previewRich(preview.rich) : preview.text
    el('transfer-name').textContent=preview.name
    el('transfer-revision').textContent=preview.revision
    el('transfer-review').hidden=el('transfer-confirm').hidden=false
    el('transfer-fields').hidden=el('transfer-preview').hidden=true
    const destination=axum ? ' · '+el('current-document').textContent : ''
    transferStatus('Aperçu privé'+destination+'. Vérifiez le contenu avant de confirmer.')
    render(s)
  } catch {
    if (active!==s || expired(s) || transfer!==s.transfer) return
    s.transfer=null
    render(s)
    transferStatus('Transfert illisible. Vérifiez le fichier et le mot de passe.',true)
  }
}
el('transfer-confirm').onclick=async()=>{
  const s=active, transfer=s?.transfer
  if (!transfer?.preview || expired(s) || transfer.sending || !blank(s) || !s.online) return
  transfer.sending=true
  render(s)
  transferStatus('Publication en cours…')
  let message='Copie partagée.', failed=false
  try {
    if(s.running) await s.running
    if(active!==s || expired(s) || transfer!==s.transfer) return
    if(!blank(s) || !s.online) throw Object.assign(Error('Destination indisponible'),{status:409})
    if(transfer.preview.format==='rich') await s.client.initializeRich(transfer.preview.rich,transfer.preview)
    else await s.client.initialize(transfer.preview)
    if (active!==s) return
    await s.client.sync(); await pullComments(s)
  } catch (error) {
    if (active!==s) return
    failed=true
    message='Partage non confirmé. Conservez le fichier chiffré et vérifiez la note avant de réessayer.'
    if (error.status===409) {
      message='Import refusé. La note a changé ou cet accès a expiré. Conservez le fichier chiffré.'
      try { await s.client.sync(); await pullComments(s) } catch { /* The next poll checks access. */ }
    }
  } finally {
    if (active===s) {
      clearTransfer(s)
      reflect(s)
      render(s)
      transferStatus(message,failed)
    }
  }
}

function snapshotStatus(text,error=false,local=false) {
  const output=el('snapshot-status')
  output.textContent=text
  output.dataset.error=String(error)
  output.dataset.local=String(local)
}
function eligible(s) {
  return s && s===active && !s.pdfFrame && !s.client.pdf && !s.client.project && s.online && !s.blocked && !s.reader && !s.dirty && !s.composing &&
    !s.sending && !s.rotating && !s.client.pending && s.client.after>0 && !el('workspace').hidden
}
async function saveSnapshot(s) {
  if (!eligible(s) || s.saving || s.running) return
  s.saving=true
  s.attempted=s.client.after
  render(s)
  snapshotStatus('Création de l’instantané…')
  try {
    const seq=await s.client.saveSnapshot()
    if (active!==s || s.rotating || s.blocked) return
    s.lastSnapshot=seq
    snapshotStatus('Instantané enregistré · séquence '+seq)
  } catch(error) {
    if (active!==s || s.rotating || s.blocked) return
    snapshotStatus(relayError(error) ?? 'Instantané non confirmé. Réessayez après synchronisation.',true)
  } finally {
    s.saving=false
    if (active===s) render(s)
  }
}
function validSpace(space,selective) {
  return space==='essai' || selective && typeof space==='string' && /^s_[a-f0-9]{32}$/.test(space)
}
function showSource(source) {
  el('provenance').hidden=!source
  el('source-name').textContent=source?.name ?? ''
  el('source-revision').textContent=source?.revision ?? ''
}
function showRecovery(info){
  const banner=el('recovery-info')
  const list=el('recovery-authors')
  if(info && !banner.hidden && list.childElementCount===info.authors.length) return
  banner.hidden=!info
  el('recovery-count').textContent=info?.revision ?? ''
  el('recovery-digest').textContent=info?.digest ?? ''
  list.replaceChildren(...(info?.authors ?? []).map(author=>{
    const item=document.createElement('li')
    item.textContent=author
    return item
  }))
  if(!info) banner.querySelector('details').open=false
}
function render(s) {
  showRecovery(s.blocked ? null : s.client.recovery)
  pdfControls(s)
  projectControls(s)
  if(!s.online || s.blocked || s.rotating) suspendReminders(s)
  showSource(s.blocked ? null : s.client.source)
  el('presence').hidden=!s.canShare || s.blocked || s.rotating
  presenceEnabled.disabled=!!s.leaving || !s.online && !s.presence
  renderTransfer(s)
  commentControls(s)
  richControls(s)
  const pending=s.outbox.size
  const durable=pending>0 && !s.dirty
  el('pending').textContent = String(pending + Number(s.dirty))
  el('pending').dataset.durable = String(durable)
  el('durability').textContent = s.dirty
    ? 'Saisie non confirmée'
    : durable ? 'Copie locale chiffrée enregistrée' : ''
  el('count').textContent = (s.fields ? richLength(s) : editor.value.length)+' caractères'
  el('toggle').textContent = s.online ? 'Passer hors ligne' : 'Reconnecter'
  el('toggle').disabled = !!s.sending || !!s.transfer || s.blocked || s.rotating
  el('snapshot').disabled = s.saving || s.running || !eligible(s)
  el('sync').disabled = !!s.sending || !!s.transfer || !s.online || s.blocked || s.rotating
  el('revoke').disabled = !!s.inviting || !!s.sending || !!s.transfer || !s.online || s.blocked || s.rotating || s.dirty || !!s.client.pending
  el('roster-refresh').disabled=!!s.loading || el('revoke').disabled
  el('roster-target').disabled=el('roster-refresh').disabled
  el('roster-revoke').disabled=el('roster-refresh').disabled || !s.targets?.has(el('roster-target').value)
  el('revoke-guest').disabled=el('revoke').disabled
  el('ax-invites').inert=el('invites').inert=!!s.inviting || s.blocked || s.rotating || !s.online
  editor.readOnly = !!s.pdfFrame || !!s.sending || !!s.transfer || s.reader || s.blocked || s.rotating
}
function stop(s,reason) {
  preparedLink=null
  clearPresence(s)
  s.blocked = true
  clearInterval(s.timer)
  status(reason,true)
  render(s)
}
const downloads=new Set()
function expireDownload(url) {
  downloads.add(url)
  setTimeout(()=>{
    downloads.delete(url)
    URL.revokeObjectURL(url)
  },30000)
}
function close(timeout=false) {
  el('drive-private')?.remove()
  const generation=++logoutGeneration
  const sessionToken=active?.token
  const interrupted=axum && sessionToken && unfinished()
  clearTimeout(active?.expiration)
  preparedLink=null
  el('project-panel').inert=false
  active?.projectPanel?.clear()
  el('project-panel').replaceChildren()
  el('project-panel').hidden=el('project-create').hidden=true
  el('project-create').open=false
  el('project-name').value=el('project-result').textContent=''
  el('workspace').classList.remove('project-mode')
  removePdf(active)
  for (const url of downloads) URL.revokeObjectURL(url)
  downloads.clear()
  const s = active
  clearPresence(s)
  active = null
  clearInterval(s?.timer)
  login.hidden=true
  login.onclick=null
  s?.controller.abort()
  s?.client?.close()
  s?.outbox?.close()
  el('pending').dataset.durable = 'false'
  el('durability').textContent = ''
  clearTransfer(s)
  transferStatus('')
  clearComments()
  showSource(null)
  showRecovery(null)
  snapshotStatus('')
  el('issue-command').textContent=''
  resetRoster()
  el('admin').hidden = true
  for (const id of ['guest-identity','guest-public','invitation','cancel-file']) el(id).value=''
  el('start').inert=false
  el('ax-invites').hidden=true
  el('ax-join').inert=false
  el('ax-command').textContent=''
  el('ax-reference').value=el('ax-identity').value=el('ax-invitation').value=''
  inviteStatus('ax-accept-status','')
  inviteStatus('ax-invite-status','')
  inviteStatus('accept-status','')
  inviteStatus('invite-status','')
  resetRich()
  editor.value = kit.value = ''
  for (const id of ['device','role','epoch','pending','count']) el(id).textContent=''
  el('workspace').hidden = el('close').hidden = true
  el('current-document').hidden=true
  el('current-document').textContent=''
  if(slot.dataset.drive){
    slot.querySelector('[data-added]')?.remove()
    slot.value=slot.dataset.drive
    delete slot.dataset.drive
    slot.onchange()
  }
  slot.disabled=false
  el('start').hidden = kit.disabled = false
  if (!sessionToken) return status('Session fermée.')
  const message=timeout===true?'Session expirée. Reconnectez-vous.':'Session fermée.'
  const warning=interrupted?' Saisie non confirmée, la dernière modification peut manquer.':''
  const pending=message+warning+' Déconnexion distante en attente.'
  status(pending,!!warning)
  void revokeSession(sessionToken).then(confirmed=>{
    if(generation!==logoutGeneration || active) return
    const notice=confirmed?' Déconnexion confirmée.':' Déconnexion distante non confirmée.'
    const current=el('status').textContent
    status((current===pending?message+warning:current)+notice,current!==pending || !!warning || !confirmed)
  })
}

// Y.Text positions count UTF-16 code units. Compare code points first so a
// replacement never splits a surrogate pair, including during emoji edits.
async function stage(s) {
  if (s.fields) return stageRich(s)
  const before = s.client.text, next = editor.value
  check(before===s.shown && next.isWellFormed() && next.length<=64000)
  if (before!==next) {
    const a=[...before], b=[...next]
    let i=0, j=a.length, k=b.length
    while (i<j && i<k && a[i]===b[i]) ++i
    while (j>i && k>i && a[j-1]===b[k-1]) { --j; --k }
    await s.client.replace(a.slice(0,i).join('').length,a.slice(i,j).join('').length,b.slice(i,k).join(''))
  }
  s.shown = next
  s.dirty = editor.value!==next
}
// Update the baseline between verified entries of a batch, before the next
// asynchronous verification can interleave with a local input event.
function reflect(s) {
  if (active!==s || s.dirty || s.composing || s.rotating || s.blocked || el('workspace').hidden) return
  if(s.client.project) return projectControls(s)
  if(s.client.pdf) return pdfControls(s)
  if(s.client.rich){
    if(s.pdfFrame) removePdf(s)
    return reflectRich(s)
  }
  const text=s.client.text
  if (editor.value!==text) {
    invalidateSelection()
    const start=editor.selectionStart, end=editor.selectionEnd
    editor.value=text
    editor.setSelectionRange(start,end)
  }
  s.shown=text
}
// An old in-flight response cannot re-enable reminders after sleep or lock.
// The client reuses the normal authorized pull, never a separate push service.
function suspendReminders(s){
  if(!s?.projectPanel) return
  s.reminderGeneration=(s.reminderGeneration??0)+1
  s.projectPanel.remind(false)
}
function refreshAfterWake(){
  const s=active
  if(expired(s)) return
  if(!s?.projectPanel) return
  suspendReminders(s)
  if(!document.hidden && navigator.onLine) void tick(s)
}
document.addEventListener('visibilitychange',refreshAfterWake)
document.addEventListener('freeze',()=>suspendReminders(active))
document.addEventListener('resume',refreshAfterWake)
window.addEventListener('offline',()=>suspendReminders(active))
window.addEventListener('online',refreshAfterWake)

async function tick(s) {
  if (s!==active || expired(s) || s.sending || s.running || s.blocked || s.rotating || s.composing) return
  // Keep checking the Axum session and destination while the user reviews a
  // private copy. A revoked session must also clear this preview.
  if (s.transfer && (!axum || !s.transfer.preview || s.transfer.sending)) return
  const generation=s.reminderGeneration, started=Date.now()
  const poll = Promise.withResolvers()
  s.running = poll.promise
  richControls(s)
  commentControls(s)
  el('snapshot').disabled=true
  let staging = false, synced = false
  try {
    if (s.dirty) {
      staging = true
      await stage(s)
      staging = false
      if (active===s) render(s)
    }
    if (s!==active || s.dirty || s.composing || s.rotating) return
    if (s.online) {
      await s.client.sync(); await pullComments(s)
      synced=true
    }
    if (s!==active || s.dirty || s.composing || s.rotating) return
    reflect(s)
    status(s.online ? 'Synchronisé' : 'Hors ligne · modifications locales')
  } catch(error) {
    if (s!==active || s.rotating) return
    const reason=relayError(error)
    if(error.code==='BAD_PROJECT_SUFFIX') return stop(s,'Opération incompatible. Projet partiel en lecture seule.')
    if(error.code==='BAD_PDF_SUFFIX') return stop(s,'Annotation incompatible. Seul le début validé du journal PDF est affiché en lecture seule.')
    if (reason) stop(s,reason+' Téléchargez votre copie avant de fermer.')
    else if (error.name==='QuotaExceededError') stop(s,'Quota local dépassé. Téléchargez votre texte avant de fermer.')
    else if (staging) stop(s,'Modification interrompue. Téléchargez votre texte avant de rouvrir le kit.')
    else status('Synchronisation interrompue. Nouvelle tentative automatique.',true)
  } finally {
    s.running = null
    poll.resolve()
    if (active===s) {
      render(s)
      if(s.projectPanel){
        const elapsed=Date.now()-started
        s.projectPanel.remind(synced && s.online && !s.blocked && !s.rotating &&
          !document.hidden && navigator.onLine && generation===s.reminderGeneration &&
          elapsed>=0 && elapsed<10000)
      }
      // A rejected automatic attempt is not retried on each idle poll.
      if (synced && s.client.after-s.lastSnapshot>=10 && s.client.after>s.attempted) void saveSnapshot(s)
    }
  }
}
async function guestFile(id,extra) {
  const file=el(id).files[0]
  check(file && file.size>0 && file.size<=8192)
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
  const fields=['org','space','doc','device','epoch','subject',...extra]
  const dynamic=guestId(data.device)
  const invitation=extra.includes('inviteId')
  if (dynamic && !invitation) {
    fields.push('role')
    check(guestRole(data.role))
  }
  check(Object.keys(data).length===fields.length && fields.every(k=>Object.hasOwn(data,k)))
  check(data.org==='atelier' && validSpace(data.space,true) && hex(data.doc) &&
    (dynamic ? guestName(data.subject) : data.subject==='Camille-test' && data.device==='guest'))
  check(dynamic && invitation ? Number.isSafeInteger(data.epoch) && data.epoch>0 : data.epoch===1)
  if (extra.includes('inviteId')) check(hex(data.inviteId))
  return data
}
function inviteStatus(id,message,error=false) {
  el(id).textContent=message
  el(id).dataset.error=String(error)
}
async function manageInvite(cancel) {
  const s=active
  if (!s?.manage || s.inviting || s.blocked || s.rotating || !s.online) return
  s.inviting=true
  render(s)
  const input=cancel?'cancel-file':'guest-public'
  try {
    const data=await guestFile(input,cancel?['inviteId']:['publicKey'])
    if (s!==active || s.blocked || s.rotating) return
    await s.manage(data,cancel)
  } catch(error) {
    if (s===active) inviteStatus('invite-status',relayError(error) ??
      'Action non confirmée. Vérifiez le fichier, la clé publique et la connexion.',true)
  } finally {
    if (s===active) {
      el(input).value=''
      s.inviting=false
      render(s)
    }
  }
}
el('invite').onclick=()=>manageInvite(false)
el('cancel-invite').onclick=()=>manageInvite(true)
function adminInvites(s,context,token,pinned) {
  const dynamic=s.directory.size>0
  el('invites').hidden=!pinned && !dynamic
  if (el('invites').hidden) return
  el('issue-help').hidden=!dynamic
  el('issue-command').textContent='node tests/team/browser-rotate.mjs DIR_KITS DIR_ETAT '+context.epoch+' --issue DEVICE'
  s.manage=async(data,cancel)=>{
    const member=dynamic ? s.directory.get(data.device) :
      {device:'guest',role:'commenter',subject:'Camille-test',publicKey:pinned}
    check(data.space===context.space && data.doc===context.doc && member && member.subject===data.subject && member.device===data.device)
    if (!cancel) check(data.publicKey===member.publicKey && (!dynamic || data.role===member.role))
    if (cancel) {
      check((await request(s,'cancel',token,{...context,inviteId:data.inviteId})).ok)
      if (s===active) inviteStatus('invite-status','Invitation annulée.')
      return
    }
    if (!confirm('Inviter '+member.subject+' ('+member.device+') avec le rôle « '+roles[member.role]+' » ? Conservez le fichier pour annuler avant acceptation.')) return
    const {publicKey,org,space,doc,device,subject}=data
    const invite={org,space,doc,device,subject,epoch:context.epoch}
    invite.inviteId=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
    check((await request(s,'invite',token,{...context,publicKey,target:device,subject,
      role:member.role,inviteId:invite.inviteId})).ok)
    if (active!==s || s.blocked || s.rotating) return
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([JSON.stringify(invite)],{type:'application/json'}))
    if (dynamic) el('issue-command').textContent='node tests/team/browser-rotate.mjs DIR_KITS DIR_ETAT '+context.epoch+' --issue '+device
    link.download='invitation.json'
    link.click()
    expireDownload(link.href)
    inviteStatus('invite-status','Invitation créée. Vérifiez le téléchargement et conservez le fichier.')
  }
}
el('accept').onclick=async()=>{
  if (active) return
  const s=active={controller:new AbortController(),inviting:true}
  el('start').inert=true
  el('close').hidden=false
  inviteStatus('accept-status','Vérification…')
  try {
    const invite=await guestFile('invitation',['inviteId'])
    const identity=await guestFile('guest-identity',['token','privateKey','publicKey'])
    check(identity.space===invite.space && identity.doc===invite.doc && identity.device===invite.device && identity.subject===invite.subject && hex(identity.token) && typeof identity.privateKey==='string')
    const body={...invite,generation:1}
    body.proof=await signAcceptance(body,identity.token,identity.privateKey)
    check((await request(s,'accept',identity.token,body)).ok)
    if (s===active) inviteStatus('accept-status',guestId(invite.device)
      ? 'Invitation acceptée. Demandez le kit de '+invite.subject+' pour l’époque '+invite.epoch+'.'
      : 'Invitation acceptée. Ouvrez maintenant le kit guest-1.json.')
  } catch {
    if (s===active) inviteStatus('accept-status','Invitation refusée ou non confirmée. Vérifiez la clé privée, le destinataire et la validité de l’invitation.',true)
  } finally {
    if (s===active) {
      active=null
      s.controller.abort()
      el('guest-identity').value=el('invitation').value=''
      el('start').inert=false
      el('close').hidden=true
    }
  }
}

function resetRoster() {
  el('roster').hidden=el('rotation-help').hidden=true
  el('roster-target').replaceChildren()
  el('roster-status').textContent=''
  el('rotation-command').textContent=el('rotation-path').textContent=''
}
function rotationRequired(s,message) {
  el('rotation-help').hidden=false
  el('roster-status').textContent=message
  stop(s,message+' Suivez les instructions de rotation dans Gestion des accès.')
}
function setupAxumRoster(s,epoch,members) {
  el('roster').hidden=false
  el('roster-refresh').hidden=true
  el('roster-guide').textContent='Le kit indique les membres de cette époque. Le retrait ferme toutes les sessions. Les anciennes copies restent lisibles.'
  s.targets=new Set(members.filter(id=>id!==s.device))
  el('roster-target').replaceChildren(new Option('Choisir un appareil',''),
    ...Array.from(s.targets,id=>new Option(id+' · '+roles[deviceRole(id)],id)))
  inviteStatus('roster-status',s.targets.size?'Choisissez un appareil à retirer.':'Aucun autre appareil dans cet espace.')
  el('rotation-guide').textContent='Sur le poste de confiance, gardez le pilote ouvert. Remplacez DIR_KITS par le chemin absolu du dossier des kits de test.'
  el('rotation-command').textContent='node collaboration/tests/rotate.mjs DIR_KITS '+epoch
  el('rotation-deliver').textContent='Après confirmation, remettez séparément à chaque membre restant ses kits pour les quatre documents. Remplacez device par son identifiant.'
  el('rotation-path').textContent=[1,2,3,4].map(n=>'DIR_KITS/'+kitName(n,'device',epoch+1)).join(' · ')
}
function setupRoster(s,context,token,authors) {
  const directory=new Map(authors)
  const next=context.epoch+1
  el('roster').hidden=false
  el('rotation-command').textContent='node tests/team/browser-rotate.mjs DIR_KITS DIR_ETAT '+context.epoch
  el('rotation-path').textContent='DIR_KITS/epoch-'+next+'/device-'+next+'.json'
  s.refreshRoster=async()=>{
    if (s!==active || s.loading || s.rotating || s.blocked || !s.online) return
    s.loading=true
    s.targets=new Set()
    const select=el('roster-target'), previous=select.value
    select.replaceChildren()
    render(s)
    inviteStatus('roster-status','Vérification des accès…')
    try {
      const {devices,epoch,blocked}=await request(s,'roster',token,context)
      if (s!==active || s.blocked || s.rotating) return
      check(epoch===context.epoch && typeof blocked==='boolean' && Array.isArray(devices))
      check(devices.length<=directory.size && devices.some(row=>row.device===context.device))
      const seen=new Set(),options=[]
      for (const {device,role,publicKey} of devices) {
        check(!seen.has(device) && directory.has(device) && directory.get(device)===publicKey)
        check(role===(s.directory.get(device)?.role ?? deviceRole(device)))
        seen.add(device)
        if (device!==context.device) {
          const name=device==='guest'?'Camille-test (guest)':displayName(device)
          options.push(new Option(name+' · '+roles[role],device))
        }
      }
      seen.delete(context.device)
      s.targets=seen
      select.replaceChildren(new Option('Choisir un appareil',''),...options)
      if (seen.has(previous)) select.value=previous
      if (blocked) rotationRequired(s,'Écritures bloquées. Rotation nécessaire.')
      else inviteStatus('roster-status',devices.length+' appareils actifs, votre appareil compris.')
    } catch {
      if (s===active) inviteStatus('roster-status','Annuaire non vérifié. Actualisez avant tout retrait.',true)
    } finally {
      s.loading=false
      if (active===s) render(s)
    }
  }
}
el('roster-refresh').onclick=()=>active?.refreshRoster?.()
el('roster-target').onchange=()=>render(active)
el('roster-revoke').onclick=()=> {
  const select=el('roster-target')
  if (active?.targets?.has(select.value)) void revoke(select.value,select.selectedOptions[0].text)
}

// Keep the kit in this page. Only the signed challenge goes to the relay.
async function axumInvitation(cancel){
  const s=active
  if(!s?.axInvite || s.inviting || s.blocked || s.rotating || !s.online)return
  const reference=el('ax-reference')
  const invitation=reference.value.trim()
  if(cancel && !hex(invitation))return inviteStatus('ax-invite-status','Vérifiez la référence de 64 caractères.',true)
  if(!cancel && invitation)return inviteStatus('ax-invite-status','Conservez ou annulez la référence affichée avant de vider le champ.',true)
  s.inviting=true
  render(s)
  try{
    const result=await s.axInvite(cancel?invitation:null)
    if(active!==s)return
    if(!cancel)check(hex(result.invitation))
    reference.value=cancel?'':result.invitation
    inviteStatus('ax-invite-status',cancel?'Invitation annulée.':'Invitation créée. Copiez la référence avant de fermer.')
  }catch{
    if(active===s)inviteStatus('ax-invite-status',cancel?'Annulation non confirmée. Vérifiez la référence.':'Création non confirmée. Vérifiez les droits et les invitations en cours.',true)
  }finally{
    if(active===s){s.inviting=false;render(s)}
  }
}

if(axum){
  el('ax-invite').onclick=()=>axumInvitation(false)
  el('ax-cancel').onclick=()=>axumInvitation(true)
  el('ax-accept').onclick=async()=>{
    if(active)return
    const file=el('ax-identity').files[0]
    const doc=el('ax-invitation').value.trim()
    if(!file || !file.size || file.size>2048 || !hex(doc))
      return inviteStatus('ax-accept-status','Choisissez votre identité privée et vérifiez la référence de 64 caractères.',true)
    ++logoutGeneration
    const s=active={controller:new AbortController(),online:true}
    slot.disabled=kit.disabled=el('ax-join').inert=true
    el('ax-identity').value=el('ax-invitation').value=''
    el('close').hidden=false
    inviteStatus('ax-accept-status','')
    try{
      const identity=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
      if(active!==s)return
      check(Object.keys(identity).sort().join(',')==='device,org,privateKey,space')
      const {org,space,device,privateKey}=identity
      check(org==='atelier' && space==='essai' && device==='guest' && typeof privateKey==='string' &&
        privateKey.length<=512 && privateKey.startsWith('-----BEGIN PRIVATE KEY-----'))
      const epoch=await authenticate(s,{org,space,device,doc,loginPrivateKey:privateKey},true)
      if(active!==s)return
      close()
      inviteStatus('ax-accept-status','Invitation acceptée. Demandez à l’administrateur de renouveler les kits sur le poste privé avec node collaboration/tests/rotate.mjs DIR_KITS '+epoch+'. Puis ouvrez votre kit guest pour le document choisi.')
    }catch{
      if(active!==s)return
      close()
      inviteStatus('ax-accept-status','Acceptation non confirmée. Vérifiez votre identité, la référence et sa validité auprès de l’administrateur.',true)
    }
  }
}

async function authenticate(s,data,joining=false){
  const {signal}=s.controller
  status(joining?'Confirmez l’invitation avec le compte guest dans la fenêtre de test.':'Document '+data.documentSlot+' · Kit de '+data.device+' prêt. Connectez-vous dans la fenêtre de test.')
  login.hidden=false
  login.focus()
  const popup=await new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    login.onclick=()=>{
      login.onclick=null
      login.hidden=true
      const tab=window.open('about:blank','_blank','popup,width=520,height=660')
      if(!tab) return reject(Error('Fenêtre bloquée'))
      // The script-free local issuer enforces a restrictive CSP. Chromium
      // requires the opener relationship for close() during cross-origin login.
      signal.addEventListener('abort',()=>tab.close(),{once:true})
      resolve(tab)
    }
  })
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(120000)])
  async function submit(route,body){
    deadline.throwIfAborted()
    const response=await fetch('/login/'+route,{
      method:'POST',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
      // A session can already exist when the user closes the login dialog.
      // Read the late token solely to revoke it; never reopen the editor.
      signal:route==='finish'?AbortSignal.timeout(10000):AbortSignal.any([deadline,AbortSignal.timeout(10000)])
    })
    if(!response.ok)throw Object.assign(Error('Connexion refusée'),{status:response.status})
    const result=await response.json()
    if(route==='finish' && deadline.aborted && hex(result.token))void revokeSession(result.token)
    deadline.throwIfAborted()
    return result
  }
  try{
    deadline.throwIfAborted()
    status('Confirmez votre connexion dans la fenêtre de test.')
    const {url}=await submit('start',{})
    const endpoint=new URL(url)
    check(endpoint.protocol==='http:' && endpoint.hostname==='127.0.0.1' &&
      endpoint.port && !endpoint.username && !endpoint.password && endpoint.pathname==='/authorize')
    popup.location.replace(url)
    let challenge
    for(;;){
      deadline.throwIfAborted()
      check(!popup.closed)
      // Browsers deny access while the provider owns the window.
      let href
      try{href=popup.location.href}catch{}
      if(href===location.origin+'/login/callback' && popup.document.readyState==='complete'){
        const body=popup.document.querySelector('pre') ?? popup.document.body
        if(!body?.textContent.trim())throw Object.assign(Error('Connexion refusée'),{status:403})
        challenge=JSON.parse(body.textContent).challenge
        check(hex(challenge))
        break
      }
      await new Promise(resolve=>setTimeout(resolve,80))
    }
    popup.close()
    const {org,space,doc,device}=data
    const signature=await signLogin({org,space,doc,device},endpoint.origin,challenge,data.loginPrivateKey)
    if(joining){
      const result=await submit('accept',{org,space,doc,device,challenge,signature})
      check(Object.keys(result).join(',')==='epoch' && Number.isSafeInteger(result.epoch) && result.epoch>0)
      return result.epoch
    }
    const started=performance.now()
    const {token,role,expiresAt,epoch,documentSlot}=await submit('finish',{org,space,doc,device,challenge,signature})
    check(hex(token))
    s.token=token
    // close() also revokes the returned session when the registered slot differs.
    check(documentSlot===data.documentSlot && documentSlot===Number(slot.value))
    if (epoch!==data.epoch) throw Object.assign(Error('Kit périmé'),{status:409})
    check(role===data.role && Number.isSafeInteger(expiresAt))
    s.expiresAt=expiresAt
    s.deadline=started+300000
    const delay=Math.min(expiresAt-Date.now(),s.deadline-performance.now())
    check(delay>0)
    s.expiration=setTimeout(()=>{if(active===s)close(true)},delay)
    return token
  }finally{popup.close()}
}

// Previous epochs are read only after a fresh login. Never give these
// queues to teamClient: replaying them could change the restored document.
async function previousDriveCopies(s,data){
  const {org,space,doc,device,epoch:current}=data
  const box=document.createElement('aside')
  box.id='drive-private'
  const signal=s.controller.signal
  for(let epoch=data.epoch-1;epoch>0;epoch--){
    check(active===s && !expired(s))
    let old
    try{
      old=await openBrowserOutbox({...data,epoch},signal)
      if(!old.size)continue
      const text=await old.preview()
      check(typeof text==='string')
      const button=document.createElement('button')
      button.id='drive-private-'+epoch
      button.textContent='Télécharger la copie privée en clair · époque '+epoch
      button.onclick=async()=>{
        if(active!==s || expired(s) || s.blocked || s.rotating || !s.online || button.disabled)return
        button.disabled=true
        try{
          await request(s,'pull',s.token,{org,space,doc,device,epoch:current,generation:1,channel:'text',after:s.client.after})
          check(active===s && !expired(s) && s.online && !s.blocked && !s.rotating)
        }catch{
          if(active===s)status('Téléchargement refusé. Vérifiez vos droits et votre connexion.',true)
          return
        }finally{button.disabled=false}
        const link=document.createElement('a')
        link.download='copie-privee-'+epoch+'.txt'
        link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
        link.click()
        expireDownload(link.href)
      }
      box.append(button)
    }catch(error){
      if(signal.aborted || error.code==='BUSY')throw error
      const warning=document.createElement('p')
      warning.textContent='File locale inaccessible · époque '+epoch
      box.append(warning)
    }finally{old?.close()}
  }
  check(active===s && !expired(s))
  if(box.childElementCount){
    const help=document.createElement('p')
    help.textContent='Anciennes saisies locales non confirmées. Les copies restent séparées du journal actuel.'
    box.prepend(help)
    el('workspace').prepend(box)
  }
}

kit.onchange = async () => {
  if (active || !kit.files.length) return
  ++logoutGeneration
  el('guest-identity').value=el('invitation').value=''
  inviteStatus('accept-status','')
  el('ax-join').inert=true
  el('ax-identity').value=el('ax-invitation').value=''
  inviteStatus('ax-accept-status','')
  const file=kit.files[0]
  kit.value=''
  slot.disabled=kit.disabled=true
  const s=active={controller:new AbortController(),online:true,dirty:false,lastSnapshot:0,attempted:0}
  el('close').hidden=false
  status('Ouverture de la note…')
  try {
    const data=await parse(file)
    if (active!==s) return
    if(axum){
      if(data.org!=='atelier'){
        // The private Drive kit identifies a dynamic document. Keep the legacy
        // selector intact, and still compare the authenticated slot on login.
        slot.dataset.drive=slot.value
        if(data.documentSlot>4){
          const option=new Option('Document '+data.documentSlot,String(data.documentSlot))
          option.dataset.added=''
          slot.add(option)
        }
        slot.value=String(data.documentSlot)
        el('document-example').textContent='Document du Drive sélectionné par le kit de '+data.device+'.'
      }
      if(data.documentSlot!==Number(slot.value)){
        close()
        return status('Ce kit ne correspond pas au document choisi.',true)
      }
      data.token=await authenticate(s,data)
      if (active!==s) return
    }
    if(axum){
      el('current-document').textContent=(data.org==='atelier'?'Document ':'Drive · Document ')+data.documentSlot
      el('current-document').hidden=false
      delete data.loginPrivateKey
    }
    const {org,space,doc,device,epoch,role,token}=data
    s.driveFiles=axum && /^d_[a-f0-9]{32}$/.test(org)
    s.directory=data.directory
    s.devices=data.activeDevices ?? data.authors.map(([id])=>id)
    s.device=device
    s.role=role
    s.reader=role==='reader' || role==='commenter'
    s.canShare=!!data.presenceKeys
    s.threads=!!data.commentKeys
    s.writer=s.threads && role!=='reader'
    if(s.driveFiles && epoch>1)await previousDriveCopies(s,data)
    const outbox=await openBrowserOutbox(data,s.controller.signal)
    if (s!==active) return outbox.close()
    s.outbox=outbox
    s.client=teamClient({...data,outbox,proof:axum?undefined:browserProof(s.controller.signal),request:(...args)=>request(s,...args),
      onReceive:()=>reflect(s),
      canReceive:()=>!s.rotating && !s.blocked && !s.dirty && !s.composing && s.online && active===s})
    let preview,reason
    if (outbox.size) {
      snapshotStatus('Reprise des modifications depuis le journal.')
    } else {
      try {
        const seq=await s.client.restoreSnapshot()
        if (s!==active) return
        s.lastSnapshot=seq
        if (seq) {
          const local=s.client.snapshotVerifiedLocally===true
          const source=local ? 'preuve locale vérifiée' : 'journal revérifié'
          snapshotStatus('Instantané restauré · séquence '+seq+' · '+source,false,local)
        } else snapshotStatus('Aucun instantané.')
      } catch {
        if (active!==s) return
        snapshotStatus('Instantané refusé. Relecture du journal.',true)
        s.restoreFailed=true
      }
    }
    try {
      await s.client.sync(); await pullComments(s)
    } catch (error) {
      if(active===s && error.code==='BAD_PROJECT_SUFFIX' && s.client.project){
        el('workspace').hidden=false
        el('start').hidden=true
        el('admin').hidden=true
        stop(s,'Opération incompatible. Projet partiel en lecture seule.')
        return
      }
      if(active===s && error.code==='BAD_PDF_SUFFIX' && s.client.pdf){
        el('workspace').hidden=false
        el('start').hidden=true
        el('admin').hidden=true
        openPdf(s)
        stop(s,'Annotation incompatible. Seul le début validé du journal PDF est affiché en lecture seule.')
        return
      }
      if (active!==s || !outbox.size) throw error
      preview=await outbox.preview()
      if (typeof preview!=='string') throw error
      reason=relayError(error) ?? 'Reprise interrompue.'
    }
    if (active!==s) return
    if (s.restoreFailed) s.attempted=s.client.after
    s.selective=axum || !!data.selective
    // The Axum rotation utility serves only the interactive workspace.
    el('admin').hidden=role!=='admin' || (axum && space!=='essai') || (!s.selective && epoch!==1)
    el('legacy-revoke').hidden=el('revoke-guest').hidden=s.selective
    el('invites').hidden=true
    if (!el('admin').hidden) {
      const context={org,space,doc,device,epoch,generation:1}
      if (axum) {
        setupAxumRoster(s,epoch,data.activeDevices)
        if(!data.guestJoined){
          el('ax-invites').hidden=false
          el('ax-command').textContent=el('rotation-command').textContent
          s.axInvite=invitation=>request(s,invitation?'cancel':'invite',token,{
            org,space,doc,generation:1,epoch,target:'guest',role:'commenter',...(invitation?{invitation}:{})
          })
        }
        s.revoke=target=>request(s,'revoke',token,{org,space,doc,generation:1,epoch,target})
      } else {
        if (s.selective) setupRoster(s,context,token,data.authors)
        if (epoch===1 || s.directory.size) adminInvites(s,context,token,new Map(data.authors).get('guest'))
        s.revoke=async target=>{
          await request(s,'revoke',token,{...context,target})
          if (!s.selective) await request(s,'rotate',token,context)
        }
      }
    }
    el('device').textContent=displayName(device)
    el('role').textContent=roles[role]
    el('epoch').textContent='Époque '+epoch
    editor.value=s.shown=preview ?? s.client.text
    if (!reason && !s.client.rich && !s.client.pdf && !s.client.project) paintComments(s)
    if (s.refreshRoster) {
      await s.refreshRoster()
      if (active!==s) return
    }
    el('start').hidden=true
    el('workspace').hidden=false
    if (!reason && s.client.rich) reflectRich(s)
    if (s.blocked) return
    if (reason) {
      // The private outbox preview wins over a partially replayed journal.
      resetRich()
      s.fields=null
      s.privatePreview=preview
      editor.value=preview
      s.threads=s.canShare=s.writer=false
      clearComments()
      el('admin').hidden=true
      stop(s,reason+' Copie privée en lecture seule. Téléchargez le texte avant de fermer.')
      return
    }
    render(s)
    status('Synchronisé')
    s.timer=setInterval(()=>tick(s),750)
  } catch(error) {
    if (active!==s) return
    close()
    if(axum && error.message==='Kit périmé')return status('Époque expirée. Kit périmé, demandez le nouveau kit à votre administrateur.',true)
    if (axum && !s.client) return status(relayError(error) ?? 'Connexion interrompue. Vérifiez le kit et autorisez la fenêtre de connexion avant de réessayer.',true)
    if (error.code==='BUSY') return status('Kit déjà ouvert dans un autre onglet. Fermez-le avant de réessayer.',true)
    if (error.name==='QuotaExceededError') return status('Quota local dépassé. Ouverture impossible.',true)
    status(relayError(error) ?? 'Kit invalide ou serveur indisponible.',true)
  }
}
editor.oncompositionstart=()=>{if(active){active.composing=true;render(active)}}
editor.oncompositionend=()=>{if(active){active.composing=false;void tick(active)}}
editor.oninput=()=>{
  const s=active
  if (!s?.client || editor.readOnly) return
  s.dirty=true
  status('Modification locale…')
  render(s)
  void tick(s)
}
el('snapshot').onclick=()=>saveSnapshot(active)
el('sync').onclick=()=>tick(active)
el('toggle').onclick=()=>{
  active.online=!active.online
  if (active.presence) {
    el('presence-status').textContent=active.online?'Reconnexion…':'Présence suspendue'
    if (active.online) void pollPresence(active,active.presence)
  }
  render(active)
  status(active.online?'Reconnexion…':'Hors ligne · modifications locales')
  void tick(active)
}
el('revoke').onclick=()=>revoke('bob','Bob')
el('revoke-guest').onclick=()=>revoke('guest','Camille-test')
async function revoke(target,label){
  const s=active
  if (!s?.revoke || el('revoke').disabled || (s.selective && !s.targets?.has(target))) return
  if (!confirm('Retirer '+label+(s.selective?' et bloquer les écritures jusqu’à la rotation hors ligne ?':' et passer à la deuxième époque ?'))) return
  clearPresence(s)
  s.rotating=true
  render(s)
  try{
    await s.revoke(target)
    if (s===active && s.selective) return rotationRequired(s,(axum?target:label)+' révoqué. Écritures bloquées.')
    if (s===active) stop(s,label+' révoqué. Fermez la session et ouvrez le kit de deuxième époque.')
  }catch(error){
    if (s===active && s.selective) el('rotation-help').hidden=false
    if(s===active) stop(s,relayError(error) ?? 'Rotation non confirmée. Vérifiez les accès avant de poursuivre.')
  }
}
function unfinished() {
  const s=active
  return s && (s.projectPanel?.dirty() || s.dirty || s.composing || s.sending || s.inviting || s.saving ||
    s.transfer?.sending || (s.rotating && !s.blocked) || el('comment-text').value ||
    Array.from(document.querySelectorAll('.reply-text')).some(field=>field.value))
}
function canClose() {
  return !unfinished() || confirm('Une saisie ou une opération reste à confirmer. Fermer malgré le risque de perte ou d’envoi incomplet ?')
}
el('close').onclick=()=>{
  if (!canClose()) return
  close()
}
el('download').onclick=()=>{
  const link=document.createElement('a')
  const data=active?.privatePreview ?? (active?.fields ? richText(active) : editor.value)
  link.href=URL.createObjectURL(new Blob([data],{type:'text/plain;charset=utf-8'}))
  link.download=active?.fields?'document-partage.json':'note-partagee.txt'
  link.click()
  expireDownload(link.href)
}
window.addEventListener('pagehide',close)
window.addEventListener('beforeunload',event=>{
  if(unfinished()){event.preventDefault();event.returnValue=true}
})

window.addEventListener('pageshow',event=>{
  if(event.persisted && (!axum || active)) close()
  else expired(active)
})
if(axum)window.addEventListener('focus',()=>expired(active))
const localTeam=document.documentElement.dataset.teamLab==='local' &&
  location.protocol==='http:' && location.hostname==='127.0.0.1' && !!location.port && location.pathname==='/team/'
let preparedLink=null
if(localTeam){
  preparedLink=takeTaskLink('team',()=>status('Référence personnelle expirée ou indisponible. Préparez une nouvelle liaison.',true))
  el('go-personal').hidden=false
  el('go-personal').onclick=()=>{
    if (!canClose()) return
    close()
    location.assign('/')
  }
}

const richNames={heading:'Titre',paragraph:'Paragraphe',list:'Liste',table:'Tableau'}
function resetRich(){
  el('rich-title').textContent=''
  el('rich-export-password').value=el('rich-export-status').textContent=''
  el('rich-export-panel').hidden=true
  el('rich-editor').hidden=el('rich-init').hidden=true
  el('rich-blocks').replaceChildren()
  el('rich-limit').textContent=''
  editor.hidden=el('label').hidden=false
  el('download').textContent='Télécharger une copie TXT'
}
function richLength(s){
  return s.fields.reduce((sum,f)=>sum+f.input.value.length,0)
}
function richText(s){
  const doc=structuredClone(s.client.rich)
  const blocks=new Map(doc.blocks.map(b=>[b.id,b]))
  for(const {input,path} of s.fields){
    const block=blocks.get(path.id)
    if(block.type==='table') block.rows[path.row][path.column]=input.value
    else if(block.type==='list') block.items[path.row]=input.value
    else block.text=input.value
  }
  return JSON.stringify(doc)
}
function richControls(s){
  el('rich-init').hidden=!!s.fields || !!s.transfer || !blank(s)
  el('rich-init').disabled=!s.online || !!s.sending
  el('rich-export-panel').hidden=!s.client.after || s.reader || s.blocked || s.rotating ||
    !!s.pdfFrame || !!s.client.pdf || !!s.client.project || !!s.transfer
  if(el('rich-export-panel').hidden) el('rich-export-password').value=''
  el('rich-export').disabled=s.saving || !eligible(s)
  if(!s.fields) return
  const count=richLength(s), blocks=el('rich-blocks').childElementCount
  el('rich-tools').hidden=s.reader
  for(const button of el('rich-tools').children)
    button.disabled=!!(s.sending || s.blocked || s.rotating || s.dirty || s.composing || blocks>=128)
  for(const {input} of s.fields) input.readOnly=!!(s.sending || s.reader || s.blocked || s.rotating)
  el('rich-limit').textContent=blocks+' / 128 blocs · '+count+' / 64 000 caractères'+
    (count>64000 ? ' · Réduisez votre texte pour reprendre les envois.' : count>=63000 ? ' · Limite proche.' : '')
}
function reflectRich(s){
  if(!s.fields){
    clearPresence(s)
    clearComments()
    s.canShare=s.threads=s.writer=false
    el('presence').hidden=true
    el('transfer').hidden=true
    el('rich-init').hidden=true
    editor.hidden=el('label').hidden=true
    editor.value=''
    el('rich-editor').hidden=false
    el('download').textContent='Télécharger une copie JSON'
    s.fields=[]
  }
  el('rich-title').textContent=s.client.rich.title ?? 'Document riche partagé'
  const blocks=el('rich-blocks')
  const existing=new Map([...blocks.children].map(box=>[box.dataset.id,box]))
  const old=new Map(s.fields.map(field=>[JSON.stringify(field.path),field]))
  s.fields=[]
  for(const [index,block] of s.client.rich.blocks.entries()){
    const {id,type}=block
    const box=existing.get(id) ?? document.createElement('fieldset')
    const legend=box.firstElementChild ?? document.createElement('legend')
    legend.textContent=richNames[type]+' '+(index+1)
    if(!box.firstElementChild) box.append(legend)
    box.className='rich-block'
    box.dataset.id=id
    box.dataset.type=type
    function field(value,kind,position,suffix){
      const path={id,...position}
      const input=old.get(JSON.stringify(path))?.input ?? document.createElement('textarea')
      if(!input.parentNode){
        input.className='rich-'+kind
        input.spellcheck=false
        input.autocomplete='off'
        input.rows=kind==='paragraph'?4:2
        input.oninput=editor.oninput
        input.oncompositionstart=editor.oncompositionstart
        input.oncompositionend=editor.oncompositionend
        box.append(input)
      }
      input.setAttribute('aria-label',legend.textContent+suffix)
      if(input.value!==value){
        const {selectionStart,selectionEnd}=input
        input.value=value
        input.setSelectionRange(selectionStart,selectionEnd)
      }
      s.fields.push({input,path,before:value})
    }
    if(type==='list') block.items.forEach((text,row)=>field(text,'item',{row},' · Élément '+(row+1)))
    else if(type==='table') block.rows.forEach((cells,row)=>cells.forEach((text,column)=>
      field(text,'cell',{row,column},' · Ligne '+(row+1)+', colonne '+(column+1))))
    else field(block.text,type,{},'')
    if(blocks.children[index]!==box) blocks.insertBefore(box,blocks.children[index] ?? null)
  }
  s.shown=s.client.text
  richControls(s)
}
async function stageRich(s){
  if(richLength(s)>64000) return
  // Process deletions first when moving text near the document limit.
  const changes=s.fields.filter(f=>f.input.value!==f.before)
  changes.sort((a,b)=>(a.input.value.length-a.before.length)-(b.input.value.length-b.before.length))
  for(const field of changes){
    if(s!==active || s.composing || richLength(s)>64000) return
    const next=field.input.value
    if(next===field.before) continue
    check(next.isWellFormed())
    const a=[...field.before],b=[...next]
    let i=0,j=a.length,k=b.length
    while(i<j && i<k && a[i]===b[i]) i++
    while(j>i && k>i && a[j-1]===b[k-1]){j--;k--}
    await s.client.editRich({...field.path,index:a.slice(0,i).join('').length,
      length:a.slice(i,j).join('').length,value:b.slice(i,k).join('')})
    field.before=next
  }
  s.dirty=s.fields.some(f=>f.input.value!==f.before)
}
async function richAction(type){
  const s=active
  if(!s || s.reader || s.sending || s.blocked || s.rotating || s.dirty || s.composing || s.transfer) return
  if(type ? !s.fields : !blank(s) || !s.online) return
  s.sending=true
  s.initializing=!type
  render(s)
  try{
    // Reserve the click across a poll instead of disabling between pointerdown
    // and click. A concurrent initialization must not change the action.
    if(s.running) await s.running
    if(active!==s || expired(s) || s.blocked || s.rotating) return
    if(type ? !s.fields : !blank(s) || !s.online) return
    if(type) await s.client.editRich({add:type})
    else await s.client.initializeRich()
    if(active!==s) return
    if(s.online) await s.client.sync()
    if(active===s) status(s.online?'Synchronisé':'Hors ligne · modifications locales')
  }catch(error){
    if(active!==s) return
    if(error.status===403 || error.status===507 || (type && error.status===409))
      stop(s,relayError(error)+' Téléchargez votre copie avant de fermer.')
    else if(error.name==='QuotaExceededError')
      status('Quota local dépassé. Ajout du bloc non confirmé.',true)
    else status('Opération non confirmée. Vérifiez le document avant de réessayer.',true)
  }finally{
    if(active===s){
      s.sending=s.initializing=false
      reflect(s)
      render(s)
    }
  }
}
el('rich-init').onclick=()=>richAction()
for(const type of Object.keys(richNames)) el('rich-add-'+type).onclick=()=>richAction(type)

function previewRich({title,blocks}) {
  const content = blocks.map((block,i) => {
    const prefix = (i+1)+' · '
    switch (block.type) {
      case 'heading': return prefix+'Titre\n'+block.text
      case 'paragraph': return prefix+'Paragraphe\n'+block.text
      case 'list': return prefix+'Liste\n'+block.items.map(text=>'• '+text).join('\n')
      case 'table': return prefix+'Tableau\n'+block.rows.map(row=>row.join('  │  ')).join('\n')
      default: throw Error('Bloc incompatible.')
    }
  })
  return [title,...content].join('\n\n')
}

el('rich-export').onclick=async()=>{
  const s=active
  if(!eligible(s) || expired(s) || s.saving || s.transfer) return
  const password=el('rich-export-password').value
  el('rich-export-password').value=''
  const output=el('rich-export-status')
  output.dataset.error='false'
  output.textContent='Vérification de la version partagée…'
  const after=s.client.after
  const guard=()=>{
    check(active===s && !expired(s) && !s.blocked && !s.rotating && !s.reader && s.online &&
      !s.dirty && !s.composing && !s.client.pending && s.client.after===after)
  }
  s.sending=true
  render(s)
  let bytes
  try{
    if(Array.from(password).length<12 || password.length>4096)
      throw new RangeError()
    if(s.running) await s.running
    guard()
    await s.client.sync()
    guard()
    output.textContent='Chiffrement de la copie…'
    bytes=s.fields
      ? await writeTeamRich(s.client.rich,password,guard)
      : await writeTeamText({text:s.client.text,format:s.client.source?.format==='md'?'md':'txt'},password,guard)
    guard()
    // Recheck authorization and the shared revision after key derivation.
    await s.client.sync()
    guard()
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
    link.download='copie-document.guuu'
    expireDownload(link.href)
    link.click()
    output.textContent='Téléchargement de la copie chiffrée demandé.'
  }catch(error){
    if(active!==s) return
    if(relayError(error)) return stop(s,relayError(error))
    output.dataset.error='true'
    output.textContent=Array.from(password).length<12 || password.length>4096
      ? 'Utilisez un mot de passe de 12 à 4 096 caractères.'
      : 'Export interrompu. Vérifiez la connexion et la version synchronisée avant de réessayer.'
  }finally{
    bytes?.fill(0)
    if(active===s){
      s.sending=false
      reflect(s)
      render(s)
    }
  }
}

// Only this session's opaque viewer can submit a local PDF fingerprint.
// Do not forward a layer until both the digest and all page boxes match.
function removePdf(s){
  el('pdf-host').replaceChildren()
  el('pdf-info').textContent=''
  el('pdf-panel').hidden=el('pdf-start').hidden=true
  el('workspace').classList.remove('pdf-mode')
  if(s){
    if(s.pdfCapabilities) Object.assign(s,s.pdfCapabilities)
    s.pdfCapabilities=s.pdfFrame=s.localPdf=s.pdfSent=null
  }
}
function openPdf(s){
  clearPresence(s)
  clearComments()
  s.pdfCapabilities={canShare:s.canShare,threads:s.threads,writer:s.writer}
  s.canShare=s.threads=s.writer=false
  const frame=document.createElement('iframe')
  frame.id='pdf-frame'
  frame.title='PDF local et annotations de l’équipe'
  frame.sandbox='allow-scripts allow-downloads'
  frame.src='/team-pdf.html'
  s.pdfFrame=frame
  el('pdf-host').replaceChildren(frame)
  el('workspace').classList.add('pdf-mode')
  el('pdf-panel').hidden=false
}
function sendPdf(s,data){
  if(s===active) s.pdfFrame?.contentWindow?.postMessage(data,'*')
}
function matchesPdf(s,layer){
  return layer && s.localPdf && layer.hash===s.localPdf.hash &&
    JSON.stringify(layer.pages)===JSON.stringify(s.localPdf.pages)
}
function pdfControls(s,ack=false){
  const layer=s.client.pdf
  if(s.pdfFrame && !layer && s.client.after) removePdf(s)
  if(layer && !s.pdfFrame && !s.privatePreview && !s.blocked) openPdf(s)
  el('pdf-start').hidden=!!s.pdfFrame || !blank(s) || !!s.transfer
  el('pdf-start').disabled=!s.online || !!s.sending
  if(!s.pdfFrame) return
  const allowed=s.online && !s.blocked && !s.rotating && !s.reader
  el('pdf-cancel').hidden=!!layer || !!s.sending
  el('pdf-confirm').hidden=!!layer || !s.localPdf || !allowed || !!s.sending
  if(!s.localPdf) return
  if(!layer) {
    el('pdf-info').textContent='Empreinte SHA-256 à confirmer · '+s.localPdf.hash
    return
  }
  if(!matchesPdf(s,layer)){
    const message='Autre révision. Verrouillez le PDF et choisissez le même original.'
    el('pdf-info').textContent=message
    if(!s.pdfSent) sendPdf(s,{kind:'pdf-error',message})
    s.pdfSent='mismatch'
    return
  }
  const version=s.client.after+'-'+allowed
  if(version===s.pdfSent && !ack) return
  s.pdfSent=version
  el('pdf-info').textContent=layer.notes.length+' / 100 annotations · '+(allowed?'Écriture en ligne':'Lecture seule')
  const restored=s.client.recovery
  if(restored) layer.authors=layer.authors.map((name,i)=>
    i+2<=restored.revision ? 'Historique · '+name : name)
  sendPdf(s,{kind:'pdf-state',...layer,writable:allowed,ack})
}
el('pdf-start').onclick=()=>{
  const s=active
  if(!blank(s) || expired(s) || s.pdfFrame || s.sending || s.transfer || !s.online) return
  openPdf(s)
  render(s)
}
el('pdf-cancel').onclick=()=>{
  const s=active
  if(!s?.pdfFrame || s.sending || s.client.pdf) return
  removePdf(s)
  render(s)
}
async function publishPdf(s,note){
  if(!s?.pdfFrame || active!==s || expired(s)) return
  const local=s.localPdf
  if(!local || s.reader || s.sending || s.blocked || s.rotating || !s.online ||
    (note ? !matchesPdf(s,s.client.pdf) : !blank(s))) return
  s.sending=true
  s.pdfInit=!note
  render(s)
  try{
    // A poll can bind another revision or close the session during confirmation.
    if(s.running) await s.running
    if(active!==s || expired(s) || local!==s.localPdf || s.blocked || s.rotating || !s.online) return
    if(note ? !matchesPdf(s,s.client.pdf) : !blank(s)) return
    if(note) await s.client.addPdfNote(note)
    else await s.client.initializePdf(local)
    if(s===active && local===s.localPdf) pdfControls(s,true)
  }catch(error){
    if(s!==active) return
    if(error.status===403) stop(s,relayError(error))
    if(error.code==='BAD_PDF_SUFFIX') stop(s,'Annotation incompatible. Seul le début validé du journal PDF est affiché en lecture seule.')
    if(local===s.localPdf) sendPdf(s,{kind:'pdf-error',message:
      'Envoi non confirmé. Vérifiez les droits, les limites et la liste avant de réessayer.'})
  }finally{
    if(s===active){
      s.sending=s.pdfInit=false
      render(s)
    }
  }
}
el('pdf-confirm').onclick=()=>publishPdf(active)
window.addEventListener('message',event=>{
  const s=active, data=event.data
  if(!s?.pdfFrame || event.source!==s.pdfFrame.contentWindow || event.origin!=='null' || !data || expired(s)) return
  if(data.kind==='pdf-open' && !s.localPdf){
    if(!/^[0-9a-f]{64}$/.test(data.hash) || !Array.isArray(data.pages) || data.pages.length>20) return
    s.localPdf={hash:data.hash,pages:data.pages}
    pdfControls(s)
  }else if(data.kind==='pdf-close'){
    s.localPdf=s.pdfSent=null
    el('pdf-info').textContent=''
    pdfControls(s)
  }else if(data.kind==='pdf-add' && data.note) void publishPdf(s,data.note)
})

async function fileReference(s,file){
  check(s.driveFiles && active===s && !expired(s) && file instanceof File && file.size<=2*1024*1024)
  const bytes=await file.arrayBuffer()
  check(bytes.byteLength===file.size)
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  check(active===s && !expired(s) && s.online && !s.blocked && !s.rotating)
  return {domain:'local-file-sha256-v1',digest:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')}
}

function projectControls(s){
  const create=el('project-create')
  create.hidden=!!s.pdfFrame || !!s.transfer || !blank(s)
  el('project-init').disabled=!s.online || !!s.sending
  const project=s.client.project
  if(!project || s.privatePreview) return
  if(!s.projectPanel){
    if(s.pdfFrame) removePdf(s)
    clearPresence(s)
    clearComments()
    s.canShare=s.threads=s.writer=false
    el('workspace').classList.add('project-mode')
    el('project-panel').hidden=false
    el('project-name').value=''
    s.projectPanel=projectPanel(el('project-panel'),{
      device:s.device,devices:s.devices,role:s.role,restrictAssignees:axum,
      links:s.driveFiles ? {
        localFile:true,
        read:id=>s.client.taskLink(id),
        attach:async(id,revision,remove,file)=>{
          const link=remove?null:await fileReference(s,file)
          await submitProject(s,{id,revision,link})
        },
        open:async(id,revision,link,file)=>{
          const selected=await fileReference(s,file)
          try{await s.client.sync()}
          catch(error){
            if(active===s && error.status===403) stop(s,'Accès refusé.')
            throw error
          }
          check(active===s && !expired(s) && s.online && !s.blocked && !s.rotating &&
            s.client.project.tasks.find(task=>task.id===id)?.revision===revision &&
            s.client.taskLink(id)?.digest===link.digest)
          return selected.digest===link.digest
        }
      } : localTeam ? {
        ready:()=>!!preparedLink,
        discard:()=>{preparedLink=null},
        read:id=>s.client.taskLink(id),
        attach:async(id,revision,remove)=>{
          const link=remove?null:preparedLink
          check(remove || link)
          await submitProject(s,{id,revision,link})
          if(!remove && active===s) preparedLink=null
        },
        open:(id,revision,link)=>openTaskLink(s,id,revision,link)
      } : null,
      moveTask:(revision,id,status,before)=>submitProject(s,{revision,id,status,before}),
      saveBoard:(revision,board)=>submitProject(s,{revision,board}),
      taskComments:id=>{
        const count=s.client.recoveredComments(id)
        return s.client.taskComments(id).map(({author,text},i)=>({
          author:i<count?'Historique · '+author:author,text
        }))
      },
      commentTask:(id,comment)=>submitProject(s,{id,comment}),
      archiveProject:(revision,archived)=>submitProject(s,{revision,archived}),
      description:id=>s.client.description(id),
      saveCalendar:(revision,events)=>submitProject(s,{revision,events}),
      saveDescription:(id,state,text)=>submitProject(s,{id,state,text}),
      save:change=>submitProject(s,change)
    })
  }
  const writable=!s.blocked && !s.rotating && s.online
  // The journal advances on description edits without changing management fields.
  const version=s.client.after+'-'+writable
  if(version===s.projectView) return
  s.projectPanel.render(project,writable,s.client.calendar,s.client.board)
  s.projectView=version
}
async function submitProject(s,change){
  check(s===active && s.online && !s.rotating && !s.blocked && !s.sending)
  const archive=change && Object.hasOwn(change,'archived')
  const discussion=change && Object.hasOwn(change,'comment')
  check(!s.reader || (discussion && s.role==='commenter'))
  if(archive) check(s.role==='admin')
  else if(change) check(s.client.project && !s.client.project.archived)
  if(!change) check(blank(s) && !s.pdfFrame && !s.transfer)
  s.initializing=!change
  s.sending=true
  render(s)
  try{
    if(!change) await s.client.initializeProject(el('project-name').value.trim())
    else if(Object.hasOwn(change,'link')){
      if(change.link && !s.driveFiles) await verifyPersonalSpace(s,change.link)
      check(active===s && !s.blocked && s.online && !s.rotating && !s.reader)
      if(change.link && !s.driveFiles){
        try{
          check(preparedLink===change.link)
          checkTaskLink(preparedLink)
        }catch{
          preparedLink=null
          throw Object.assign(Error('Référence expirée.'),{code:'LINK_EXPIRED'})
        }
      }
      await s.client.setTaskLink(change.id,change.revision,change.link)
    }
    else if(archive) await s.client.archiveProject(change.revision,change.archived)
    else if(discussion) await s.client.commentTask(change.id,change.comment)
    else if(Object.hasOwn(change,'board')) await s.client.saveBoard(change.revision,change.board)
    else if(Object.hasOwn(change,'before')) await s.client.moveTask(change.revision,change.id,change.status,change.before)
    else if(Object.hasOwn(change,'events')) await s.client.saveCalendar(change.revision,change.events)
    else if(Object.hasOwn(change,'state')) await s.client.saveDescription(change.id,change.state,change.text)
    else if(change.id) await s.client.updateTask(change.id,change.revision,change.input)
    else await s.client.addTask(change.input)
    check(active===s)
  }catch(error){
    if(active===s && error.status===403) stop(s,'Accès refusé. Conservez votre saisie avant de fermer.')
    throw error
  }finally{
    if(active===s){
      s.initializing=s.sending=false
      render(s)
    }
  }
}
el('project-init').onclick=async()=>{
  const s=active
  if(!s || s.sending) return
  el('project-result').textContent='Création en cours…'
  try{await submitProject(s)}
  catch{
    if(active===s) el('project-result').textContent='Création non confirmée. Vérifiez le nom, la connexion et le contenu de l’espace.'
  }
}

async function verifyPersonalSpace(s,link){
  check(localTeam && active===s && navigator.onLine && s.online && !s.blocked && !s.rotating)
  const response=await fetch('/config.json',{credentials:'omit',cache:'no-store',mode:'same-origin',
    redirect:'error',signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(7000)])})
  check(response.ok && Number(response.headers.get('content-length'))<=2048)
  const {space}=await response.json()
  if(space!==link.space) throw Object.assign(Error('Espace personnel différent.'),{code:'SPACE_MISMATCH'})
}
async function openTaskLink(s,id,revision,link){
  check(active===s && !s.sending && !s.inviting && !s.saving && link)
  if(!canClose()) return
  const {role}=s, archived=s.client.project.archived
  function guard(){
    check(active===s && s.online && navigator.onLine && !s.blocked && !s.rotating && s.role===role)
    check(s.client.project?.archived===archived && !s.controller.signal.aborted)
    const current=s.client.taskLink(id)
    check(s.client.project?.tasks.find(task=>task.id===id)?.revision===revision &&
      current?.space===link.space && current.id===link.id && current.revision===link.revision)
  }
  guard()
  s.sending=true
  el('project-panel').inert=true
  render(s)
  try{
    await verifyPersonalSpace(s,link)
    guard()
    await s.client.sync()
    guard()
    try{sendTaskLink('personal',link)}
    catch{throw Object.assign(Error('Stockage indisponible.'),{code:'LINK_STORAGE'})}
    close()
    location.assign('/')
  }catch(error){
    if(active===s && error.status===403) stop(s,'Accès refusé. Conservez votre saisie avant de fermer.')
    throw error
  }finally{
    if(active===s){
      el('project-panel').inert=false
      s.sending=false
      render(s)
    }
  }
}
