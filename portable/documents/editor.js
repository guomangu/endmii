import {openLocal} from './local.js'
import {openDocuments} from './documents.js'
import {packArchive,restoreArchive} from './archive.js'
import {decodeText} from './text.js'
import {sha256} from '../crypto.js'

const el = id => document.getElementById(id)
const editor = el('editor')
let local, docs, current, codec, passwordHash
let pending = Promise.resolve(), sequence = 0, unsafe = false, dirty = false

function status(message,error=false) {
  el('status').textContent = message
  el('status').dataset.error = String(error)
}

function action(run) {
  return async event => {
    event.preventDefault()
    if (document.body.inert) return
    document.body.inert = true
    try {
      await pending
      if (unsafe && run !== downloadText && run !== save &&
          !confirm('Brouillon non enregistré. Continuer et risquer de perdre les modifications ?')) return
      await run()
    } catch (error) {
      status(error.message || 'Opération impossible',true)
    } finally {
      document.body.inert = false
    }
  }
}

function download(name,bytes) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),60000)
}

async function inventory() {
  const buttons = []
  for (const head of await docs.list()) {
    if (head.deleted) continue
    const doc = await docs.read(head.id,head.revision)
    const button = document.createElement('button')
    button.textContent = doc.name
    button.dataset.id = doc.id
    button.onclick = action(() => select(doc.id))
    buttons.push(button)
  }
  el('list').replaceChildren(...buttons)
}

async function select(id,message) {
  const doc = await docs.read(id)
  const draft = await local.readDraft(id)
  const text = decodeText(draft?.bytes ?? doc.bytes)
  const history = await docs.history(id)
  const branches = await docs.unpublished(id)
  const options = history.map((rev,i) => new Option('V'+(history.length-i-1)+' · '+rev.slice(0,8),rev))
  for (const rev of branches) options.push(new Option('Branche · '+rev.slice(0,8),rev))
  el('history').replaceChildren(...options)
  current = {...doc,confirmed:doc.revision,revision:draft?.parent ?? doc.revision}
  codec = text
  unsafe = false
  dirty = !!draft
  el('title').textContent = doc.name
  editor.value = text.text
  el('page').hidden = false
  for (const button of el('list').children) button.setAttribute('aria-current',String(button.dataset.id === id))
  if (draft && draft.parent !== doc.revision) status('Conflit de versions. Exportez le brouillon avant de restaurer une version.',true)
  else status(message || (draft ? 'Brouillon récupéré' : 'Version locale ouverte'))
}

el('login').onsubmit = action(async () => {
  const password = el('password').value
  el('password').value = ''
  passwordHash = await sha256(password)
  local = await openLocal(password)
  docs = openDocuments(local)
  el('login').hidden = true
  el('workspace').hidden = el('lock').hidden = false
  await inventory()
  status('Profil ouvert')
})

el('file').onchange = action(async () => {
  const file = el('file').files[0]
  el('file').value = ''
  if (!file) return
  if (!/\.(txt|md)$/i.test(file.name) || file.size > 2*1024**2)
    throw new Error('Choisissez un TXT ou MD de 2 Mio maximum.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  decodeText(bytes)
  const result = await docs.create({name:file.name,format:file.name.split('.').pop().toLowerCase(),bytes})
  if (result.status !== 'published') throw new Error('Import non confirmé')
  await inventory()
  await select(result.id,'Copie importée')
})

editor.oninput = () => {
  const ticket = ++sequence
  dirty = unsafe = true
  status('Modification en cours…')
  pending = pending.then(async () => {
    if (ticket !== sequence) return
    await local.saveDraft(current.id,current.revision,codec.encode(editor.value))
    if (ticket !== sequence) return
    unsafe = false
    status('Brouillon enregistré')
  }).catch(error => {
    if (ticket === sequence) status('Brouillon non enregistré. '+error.message,true)
  })
}

async function save(restore=false) {
  const {id,revision} = current
  let result
  if (restore) {
    if (dirty && !confirm('Remplacer le brouillon par la version sélectionnée ?')) return
    result = await docs.restore(id,current.confirmed,el('history').value)
  } else {
    result = await docs.update(id,revision,{bytes:codec.encode(editor.value)})
  }
  if (result.status !== 'published') {
    await select(id)
    throw new Error('Conflit de versions. Les deux branches restent dans l’historique.')
  }
  await local.clearDraft(id)
  await select(id,restore ? 'Version restaurée' : 'Version enregistrée')
}
el('save').onclick = action(save)
el('restore').onclick = action(() => save(true))
function downloadText() {
  download(current.name,codec.encode(editor.value))
  status('Export du texte demandé')
}
el('export').onclick = action(downloadText)

async function archivePassword() {
  const value = el('archivePassword').value
  el('archivePassword').value = ''
  if (value.length < 12 || await sha256(value) === passwordHash)
    throw new Error('Choisissez un mot de passe distinct de 12 caractères minimum.')
  return value
}

el('backup').onclick = action(async () => {
  download('documents.guuu',await packArchive(local,await archivePassword()))
  status('Téléchargement de l’archive demandé')
})
el('archiveFile').onchange = action(async () => {
  const file = el('archiveFile').files[0]
  el('archiveFile').value = ''
  if (!file) return
  if (file.size > 128*1024**2) throw new Error("L’archive dépasse la limite de 128 Mio.")
  await restoreArchive(local,await archivePassword(),new Uint8Array(await file.arrayBuffer()))
  await inventory()
  status('Archive restaurée')
})

el('lock').onclick = action(async () => {
  docs.lock()
  const session = local
  docs = local = current = codec = passwordHash = null
  dirty = unsafe = false
  editor.value = el('archivePassword').value = ''
  el('list').replaceChildren()
  el('history').replaceChildren()
  el('title').textContent = 'Choisissez un texte'
  el('workspace').hidden = el('lock').hidden = el('page').hidden = true
  el('login').hidden = false
  status('Profil verrouillé')
  await session.close()
})
window.addEventListener('beforeunload',event => {
  if (unsafe) {
    event.preventDefault()
    event.returnValue = true
  }
})
