import {sendTaskLink,takeTaskLink,checkTaskLink} from './task-link.js'
import {richEditor} from './rich-editor.js'
import {createRich,decodeRich,encodeRich} from './rich.js'
import {readDriveTransfer,driveTransferLimit} from './drive-transfer.js'
import {connect} from './sync-client.js'
import {decodeText} from './text.js'

const el = id => document.getElementById(id)
const editor = el('editor'), name = el('name'), versions = el('history')
const workspace = el('workspace'), login = el('login')
let controller, docs, current, codec, dirty = false
// dirty désigne exclusivement les frappes non confirmées par IndexedDB.
let pending = Promise.resolve(), sequence = 0, hasDraft = false
const downloads = new Set()
const richLocal = richEditor(el('rich-editor'),changed)
const richRemote = richEditor(el('rich-remote'),()=>{},true)
let rich = false
const linkedRich = richEditor(el('linked-rich'),()=>{},true)
let linkRejected = false
let incoming = takeTaskLink('personal',()=>{
  linkRejected = document.documentElement.dataset.teamLab==='local' || document.documentElement.dataset.teamUnavailable==='true'
})

function linkLogin() {
  const linked = !!incoming || linkRejected
  el('login-help').hidden = linked
  el('task-link-info').hidden = el('cancel-task-link').hidden = !linked
  el('unlock').disabled = linkRejected
  el('unlock').textContent = linked ? 'Lire la version liée' : 'Créer ou ouvrir l’espace'
  if (linkRejected) {
    el('task-link-info').hidden = true
    report('Lien expiré ou indisponible. Abandonnez le lien pour ouvrir votre espace.',true)
  }
}
linkLogin()
el('cancel-task-link').onclick = lock

function content() {
  return rich ? encodeRich(richLocal.value()) : codec.encode(editor.value)
}
function display(isRich,local) {
  rich = isRich
  el('local-text').hidden = rich
  el('remote').hidden = rich
  el('download').textContent = rich ? 'Télécharger le JSON' : 'Télécharger mon texte'
  el('create').textContent = rich ? 'Créer le document' : 'Créer la note'
  name.placeholder = rich ? 'Nom du document riche' : 'Note.txt ou Note.md'
  codec = rich ? null : local
  editor.value = rich ? '' : local.text
  if (rich) richLocal.load(local)
  else richLocal.clear()
}

function report(message,error=false) {
  el('status').textContent = message
  el('status').dataset.error = String(error)
}

function comparison(text) {
  const comparing = text !== undefined
  el('remote').value = rich ? '' : text ?? ''
  if (rich && comparing) richRemote.load(text)
  else richRemote.clear()
  el('cancel-rich').hidden = !rich || !!current
  el('compare').hidden = el('choices').hidden = !comparing
  el('columns').classList.toggle('comparing',comparing)
  el('create').hidden = !!current
  el('save').hidden = !current || comparing
  el('versions').hidden = !current
  name.readOnly = !!current
  el('team-copy').hidden = !current
  el('team-rich-help').hidden = !rich
  el('team-password').value = el('team-status').textContent = ''
}

function reset() {
  current = null
  hasDraft = false
  dirty = false
  name.value = editor.value = ''
  display(false,decodeText(new Uint8Array()))
  versions.replaceChildren()
  comparison()
}

function lock() {
  incoming = null
  linkRejected = false
  linkLogin()
  el('linked-text').value = el('linked-name').textContent = el('linked-revision').textContent = ''
  el('linked-note').hidden = true
  linkedRich.clear()
  clearTeamImport()
  clearDriveImport()
  controller?.abort()
  sequence++
  pending = Promise.resolve()
  controller = docs = null
  reset()
  el('list').replaceChildren()
  el('password').value = el('archivePassword').value = el('archiveStatus').textContent = ''
  for (const url of downloads) URL.revokeObjectURL(url)
  downloads.clear()
  workspace.hidden = el('lock').hidden = true
  workspace.inert = login.inert = login.hidden = false
  report('Espace verrouillé')
}

function action(run) {
  return async event => {
    event.preventDefault()
    if (workspace.inert) return
    controller ??= new AbortController()
    const {signal} = controller
    el('lock').hidden = false
    workspace.inert = login.inert = true
    try {
      await pending
      signal.throwIfAborted()
      if (dirty && [create,publish].includes(run)) throw Error('Brouillon non enregistré. Téléchargez votre texte avant de continuer.')
      await run(signal)
    } catch (error) {
      if (!signal.aborted) report(error.message || 'Opération non confirmée.',true)
    } finally {
      if (!signal.aborted) workspace.inert = login.inert = false
    }
  }
}

function discard() {
  return !dirty || confirm('Abandonner les modifications non enregistrées ?')
}

async function newNote(signal,wantRich=false) {
  const draft = await docs.drafts.read('new')
  signal.throwIfAborted()
  // A single CAS-protected creation slot is shared by all formats.
  // Always resume its content instead of granting a new editor its token.
  const isRich = draft ? draft.format==='rich' : wantRich
  const local = isRich ? (draft ? decodeRich(draft.bytes) : createRich('Sans titre'))
    : decodeText(draft?.bytes ?? new Uint8Array())
  reset()
  display(isRich,local)
  if (draft) {
    name.value = draft.name
    hasDraft = true
  }
  for (const button of el('list').children) button.removeAttribute('aria-current')
  if (draft && wantRich && !isRich)
    report('Brouillon récupéré. Créez cette note avant de commencer un document riche.')
  else report(draft ? 'Brouillon récupéré' : isRich ? 'Nouveau document riche' : 'Nouvelle note')
}

async function clearPublished(signal) {
  if (!hasDraft) return
  await docs.drafts.clear(current?.id ?? 'new')
  signal.throwIfAborted()
  hasDraft = false
}

async function inventory(signal) {
  const buttons = []
  const heads = await docs.list()
  signal.throwIfAborted()
  for (const head of heads) {
    if (head.deleted) continue
    const doc = await docs.read(head.id,head.revision)
    signal.throwIfAborted()
    const button = document.createElement('button')
    button.dataset.id = head.id
    button.textContent = doc.name
    button.setAttribute('aria-current',String(current?.id === head.id))
    button.onclick = action(async active => {
      if (discard()) await show(active,head.id)
    })
    buttons.push(button)
  }
  el('list').replaceChildren(...buttons)
}

// La comparaison conserve la révision effectivement affichée. Ne jamais
// relire un parent plus récent pour autoriser automatiquement la publication.
async function show(signal,id,branch,message) {
  signal.throwIfAborted()
  const [head,history,branches] = await Promise.all([docs.read(id),docs.history(id),docs.unpublished(id)])
  signal.throwIfAborted()
  if (head.deleted || history[0] !== head.revision) throw Error('La note a changé. Actualisez la liste.')
  const source = branch ? await docs.read(id,branch) : head
  signal.throwIfAborted()
  // Ne jamais renouveler le jeton CAS lors d'une comparaison ou d'un conflit.
  const draft = branch ? null : await docs.drafts.read(id)
  signal.throwIfAborted()
  const stale = draft && draft.parent !== head.revision
  const isRich = head.format==='rich'
  if (!['txt','md','rich'].includes(head.format) || source.format!==head.format) throw Error('Formats incompatibles.')
  const local = (isRich ? decodeRich : decodeText)(draft?.bytes ?? source.bytes)
  const remote = branch || stale ? (isRich ? decodeRich(head.bytes) : decodeText(head.bytes).text) : undefined
  if (!branch) hasDraft = !!draft
  if (draft) message = stale ? 'Conflit de versions. Brouillon récupéré.' : 'Brouillon récupéré'
  const options = history.map((rev,i) => new Option('V'+(history.length-i-1)+' · '+rev.slice(0,8),rev))
  for (const rev of branches) {
    const option = new Option('Branche · '+rev.slice(0,8),rev)
    option.dataset.branch = 'true'
    options.push(option)
  }
  versions.replaceChildren(...options)
  versions.value = source.revision
  current = {id,revision:head.revision,parent:draft?.parent ?? source.revision}
  name.value = head.name
  display(isRich,local)
  dirty = false
  comparison(remote)
  for (const button of el('list').children) button.setAttribute('aria-current',String(button.dataset.id === id))
  report(message || (branch ? 'Comparaison avec la version actuelle' : 'Note ouverte'),message?.startsWith('Conflit'))
}

login.onsubmit = action(async signal => {
  const password = el('password').value
  el('password').value = ''
  report('Connexion…')
  if (linkRejected) throw Error('Lien indisponible.')
  if (incoming) {
    const link = incoming
    let linked
    try {
      const result = await connect(password,signal,link)
      linked = result.linked
      signal.throwIfAborted()
      checkTaskLink(link)
      const structured = linked.format==='rich'
      el('linked-text').hidden = structured
      if (structured) linkedRich.load(decodeRich(linked.bytes))
      else el('linked-text').value = decodeText(linked.bytes).text
      el('linked-name').textContent = linked.name
      el('linked-revision').textContent = linked.revision
      login.hidden = true
      el('linked-note').hidden = false
      incoming = null
      report('Version liée ouverte en lecture seule')
    } catch {
      if (!signal.aborted) report('Version liée indisponible. Vérifiez le mot de passe et l’accès à cette version publiée.',true)
    } finally { linked?.bytes.fill(0) }
    return
  }
  const client = await connect(password,signal)
  if (signal.aborted) return client.lock()
  docs = client
  await newNote(signal)
  signal.throwIfAborted()
  login.hidden = true
  workspace.hidden = false
  await inventory(signal)
  signal.throwIfAborted()
  if (!hasDraft) report('Espace ouvert')
})

async function create(signal,copy=false) {
  const format = rich ? 'rich' : /\.md$/i.test(name.value.trim()) ? 'md' : 'txt'
  const base = name.value.trim().replace(rich ? /\.guuu\.json$/i : /\.(txt|md)$/i,'').trim()
  if (!base) throw Error('Donnez un nom à la note.')
  const result = await docs.create({name:base+(copy?' – copie':'')+(rich?'.guuu.json':'.'+format),format,bytes:content()})
  signal.throwIfAborted()
  if (result.status !== 'published') throw Error('Création non confirmée.')
  await clearPublished(signal)
  await inventory(signal)
  await show(signal,result.id,null,copy ? 'Les deux notes sont conservées' : 'Note créée')
}

async function publish(signal) {
  const {id,revision} = current
  const result = await docs.update(id,revision,{bytes:content()})
  signal.throwIfAborted()
  if (result.status === 'conflict') {
    await show(signal,id,result.revision,'Conflit de versions. Votre branche est conservée.')
  } else if (result.status === 'published') {
    await clearPublished(signal)
    await show(signal,id,null,'Version enregistrée')
  } else throw Error('Publication non confirmée.')
}

el('create').onclick = action(create)
el('keep').onclick = action(signal => {
  if (dirty) throw Error('Brouillon non enregistré. Téléchargez votre texte avant de continuer.')
  return create(signal,true)
})
el('save').onclick = el('resolve').onclick = action(publish)
el('preview').onclick = action(async signal => {
  if (!discard()) return
  if (hasDraft && !confirm('Comparer cette version ? La prochaine saisie ou publication remplacera votre brouillon.')) return
  await show(signal,current.id,versions.value)
})
el('new').onclick = action(async signal => {
  if (discard()) await newNote(signal)
})
el('new-rich').onclick = action(async signal => {
  if (discard()) await newNote(signal,true)
})
el('cancel-rich').onclick = action(async signal => {
  if (current || !rich || !confirm('Supprimer le brouillon de ce nouveau document riche ?')) return
  if (hasDraft) await docs.drafts.clear('new')
  signal.throwIfAborted()
  await newNote(signal)
})
el('refresh').onclick = action(async signal => {
  await inventory(signal)
  signal.throwIfAborted()
  if (current && !dirty && !hasDraft && el('compare').hidden) await show(signal,current.id)
  else report('Liste actualisée. Votre texte reste inchangé.')
})
el('lock').onclick = lock
name.oninput = editor.oninput = changed
function changed() {
  if (!docs || workspace.inert) return
  const {signal} = controller
  const ticket = ++sequence
  dirty = true
  report('Modification en cours…')
  pending = pending.then(async () => {
    if (signal.aborted || ticket !== sequence) return
    await docs.drafts.save(current?.id ?? 'new',{
      parent:current?.parent ?? null,name:name.value,bytes:content(),
      ...(!current && rich ? {format:'rich'} : {})
    })
    if (signal.aborted || ticket !== sequence) return
    hasDraft = true
    dirty = false
    report('Brouillon enregistré sur cet appareil')
  }).catch(error => {
    if (signal.aborted || ticket !== sequence) return
    const reason = error.status === 409 ? 'Modification dans un autre onglet.' :
      error.name === 'QuotaExceededError' ? 'Quota local dépassé.' : 'Stockage local indisponible.'
    report('Brouillon non enregistré. '+reason+' Téléchargez votre texte.',true)
  })
}
function download(bytes,filename,type) {
  const link = document.createElement('a')
  link.download = filename
  const url = URL.createObjectURL(new Blob([bytes],{type}))
  downloads.add(url)
  link.href = url
  link.click()
  setTimeout(() => {
    downloads.delete(url)
    URL.revokeObjectURL(url)
  },60000)
}

el('download').onclick = () => {
  try {
    if (rich) {
      const base = name.value.trim().replace(/\.guuu\.json$/i,'') || 'document'
      return download(content(),base+'.guuu.json','application/json')
    }
    const filename = /\.md$/i.test(name.value.trim()) ? name.value.trim() :
      (name.value.trim().replace(/\.txt$/i,'') || 'note')+'.txt'
    download(codec.encode(editor.value),filename,'text/plain;charset=utf-8')
  } catch (error) { report(error.message,true) }
}

let drivePreview
function driveStatus(text,error=false) {
  el('drive-status').textContent = text
  el('drive-status').dataset.error = String(error)
}
function clearDriveImport() {
  drivePreview?.bytes.fill(0)
  drivePreview = null
  el('drive-password').value = el('drive-file').value = el('drive-text').value = ''
  el('drive-name').textContent = el('drive-revision').textContent = ''
  el('drive-review').hidden = true
  el('drive-fields').hidden = false
  driveStatus('')
}
el('drive-cancel').onclick = () => {
  if (!workspace.inert) clearDriveImport()
}
el('drive-preview').onclick = action(async signal => {
  const file = el('drive-file').files[0]
  const secret = el('drive-password').value
  el('drive-password').value = ''
  if (!file || !/\.guuu$/i.test(file.name) || !file.size || file.size > driveTransferLimit ||
      secret.length < 12 || secret.length > 4096)
    return driveStatus('Vérifiez le fichier .guuu et le mot de passe de transfert (12 caractères minimum).',true)
  driveStatus('Vérification de la copie…')
  let bytes, preview
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
    signal.throwIfAborted()
    preview = await readDriveTransfer(bytes,secret,()=>signal.throwIfAborted())
    signal.throwIfAborted()
    el('drive-text').value = decodeText(preview.bytes).text
    el('drive-name').textContent = preview.name
    el('drive-revision').textContent = preview.revision
    el('drive-file').value = ''
    el('drive-fields').hidden = true
    el('drive-review').hidden = false
    drivePreview = preview
    driveStatus('Copie vérifiée. Confirmez pour créer une note distincte.')
  } catch {
    preview?.bytes.fill(0)
    if (!signal.aborted) driveStatus('Copie invalide ou mot de passe incorrect.',true)
  } finally { bytes?.fill(0) }
})
el('drive-confirm').onclick = action(async signal => {
  if (!drivePreview) return
  if (dirty) return driveStatus('Brouillon non enregistré. Téléchargez votre texte avant de poursuivre.',true)
  driveStatus('Importation en cours…')
  let result
  try {
    result = await docs.importOnce(drivePreview)
    signal.throwIfAborted()
  } catch {
    if (!signal.aborted) driveStatus('Importation non confirmée. Réessayez avec la même copie.',true)
    return
  }
  clearDriveImport()
  const message = result.status === 'duplicate'
    ? 'Déjà importée. Aucune note supplémentaire créée.'
    : 'Copie importée dans une nouvelle note.'
  driveStatus(message)
  await inventory(signal)
  signal.throwIfAborted()
  if (!hasDraft && el('compare').hidden) await show(signal,result.id,null,message)
})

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

let teamPreview
function teamStatus(text,error=false) {
  el('team-import-status').textContent = text
  el('team-import-status').dataset.error = String(error)
}
function clearTeamImport() {
  teamPreview = null
  el('team-file').value = el('team-import-password').value = el('team-text').value = ''
  el('team-review').hidden = true
  el('team-fields').hidden = false
  teamStatus('')
}
el('team-cancel').onclick = () => {
  if (!workspace.inert) clearTeamImport()
}
el('team-preview').onclick = action(async signal => {
  const file = el('team-file').files[0]
  const password = el('team-import-password').value
  el('team-import-password').value = ''
  if (!file || !/\.guuu$/i.test(file.name) || !file.size || file.size>512*1024)
    return teamStatus('Choisissez un fichier .guuu de 512 Kio maximum.',true)
  teamStatus('Vérification de la copie…')
  let bytes
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
    signal.throwIfAborted()
    const preview = await docs.previewTeam(bytes,password)
    signal.throwIfAborted()
    el('team-text').value = preview.rich ? previewRich(preview.rich) : preview.text
    teamPreview = preview
    el('team-file').value = ''
    el('team-fields').hidden = true
    el('team-review').hidden = false
    teamStatus('Vérifiez le contenu avant de confirmer. Format · '+(preview.rich?'document riche':preview.format.toUpperCase()))
  } catch {
    if (!signal.aborted) teamStatus('Copie incompatible ou mot de passe incorrect.',true)
  } finally { bytes?.fill(0) }
})
el('team-confirm').onclick = action(async signal => {
  if (!teamPreview) return
  if (dirty) return teamStatus('Brouillon non enregistré. Téléchargez votre copie avant de poursuivre.',true)
  teamStatus('Importation en cours…')
  let result
  try {
    result = await docs.importTeam(teamPreview)
    signal.throwIfAborted()
  } catch {
    if (!signal.aborted) teamStatus('Importation non confirmée. Réessayez avec la même copie.',true)
    return
  }
  clearTeamImport()
  const message = result.status==='duplicate' ? 'Déjà importée. Aucun doublon créé.' : 'Copie importée dans un nouveau document.'
  teamStatus(message)
  await inventory(signal)
  signal.throwIfAborted()
  if (!hasDraft && el('compare').hidden && !el('rich-editor').querySelector('.rich-draft'))
    await show(signal,result.id,null,message)
})

el('team-export').onclick = action(async signal => {
  const status = el('team-status')
  const password = el('team-password').value
  el('team-password').value = ''
  status.dataset.error = 'false'
  try {
    if (!current || dirty || hasDraft) throw Error('Enregistrez votre brouillon avant le transfert.')
    if (password.length < 12) throw Error('Le mot de passe doit contenir au moins 12 caractères.')
    const revision = versions.value
    status.textContent = 'Chiffrement de la version…'
    const bytes = await docs.transfer(current.id,revision,password)
    try {
      signal.throwIfAborted()
      download(bytes,'copie-equipe.guuu','application/octet-stream')
      status.textContent = 'Copie demandée · révision '+revision.slice(0,8)
    } finally { bytes.fill(0) }
  } catch (error) {
    if (signal.aborted) return
    status.dataset.error = 'true'
    status.textContent = error.message || 'Transfert impossible.'
    throw error
  }
})

el('backup').onclick = action(async signal => {
  const password = el('archivePassword').value
  el('archivePassword').value = ''
  const status = el('archiveStatus')
  status.dataset.error = 'false'
  try {
    if (dirty) throw Error('Brouillon non enregistré. Téléchargez votre texte avant de continuer.')
    if (password.length < 12) throw Error('Le mot de passe de l’archive doit contenir au moins 12 caractères.')
    status.textContent = 'Préparation de l’archive chiffrée…'
    const bytes = await docs.backup(password)
    try {
      signal.throwIfAborted()
      download(bytes,'notes.guuu','application/octet-stream')
      status.textContent = 'Téléchargement de l’archive demandé.'
      report(status.textContent)
    } finally { bytes.fill(0) }
  } catch (error) {
    if (signal.aborted) return
    status.dataset.error = 'true'
    status.textContent = error.message || 'Sauvegarde impossible.'
    throw error
  }
})
window.addEventListener('pagehide',lock)
window.addEventListener('beforeunload',event => {
  if (dirty) {
    event.preventDefault()
    event.returnValue = true
  }
})

window.addEventListener('pageshow',event=>{ if(event.persisted) lock() })
const unavailable = document.documentElement.dataset.teamUnavailable === 'true'
el('team-unavailable').hidden = !unavailable
if (!unavailable && document.documentElement.dataset.teamLab==='local' &&
    location.protocol==='http:' && location.hostname==='127.0.0.1' && location.port) {
  el('prepare-task-link').hidden = el('task-link-help').hidden = false
  el('prepare-task-link').onclick = action(async signal=>{
    if (!current || dirty || hasDraft) throw Error('Enregistrez le brouillon avant de préparer un lien.')
    if (!versions.value || versions.selectedOptions[0]?.dataset.branch)
      throw Error('Sélectionnez une version publiée, hors branche.')
    const link = await docs.taskLink(current.id,versions.value)
    signal.throwIfAborted()
    sendTaskLink('team',link)
    lock()
    location.assign('/team/')
  })
  el('go-team').hidden=false
  el('go-team').onclick=()=>{
    if (!discard()) return
    if (workspace.inert && !confirm('Une opération est en cours. Quitter sans attendre sa confirmation ?')) return
    lock()
    location.assign('/team/')
  }
}
