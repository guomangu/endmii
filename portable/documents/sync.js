import {connect} from './sync-client.js'
import {decodeText} from './text.js'

const el = id => document.getElementById(id)
const editor = el('editor'), name = el('name'), versions = el('history')
const workspace = el('workspace'), login = el('login')
let controller, docs, current, codec, dirty = false
const downloads = new Set()

function report(message,error=false) {
  el('status').textContent = message
  el('status').dataset.error = String(error)
}

function comparison(text) {
  const comparing = text !== undefined
  el('remote').value = text ?? ''
  el('compare').hidden = el('choices').hidden = !comparing
  el('columns').classList.toggle('comparing',comparing)
  el('create').hidden = !!current
  el('save').hidden = !current || comparing
  el('versions').hidden = !current
  name.readOnly = !!current
}

function reset() {
  current = null
  dirty = false
  name.value = editor.value = ''
  codec = decodeText(new Uint8Array())
  versions.replaceChildren()
  comparison()
}

function lock() {
  controller?.abort()
  controller = docs = null
  reset()
  el('list').replaceChildren()
  el('password').value = ''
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
  const local = decodeText(source.bytes)
  const remote = branch ? decodeText(head.bytes).text : undefined
  const options = history.map((rev,i) => new Option('V'+(history.length-i-1)+' · '+rev.slice(0,8),rev))
  for (const rev of branches) {
    const option = new Option('Branche · '+rev.slice(0,8),rev)
    option.dataset.branch = 'true'
    options.push(option)
  }
  versions.replaceChildren(...options)
  versions.value = source.revision
  current = {id,revision:head.revision}
  name.value = head.name
  codec = local
  editor.value = local.text
  dirty = false
  comparison(remote)
  for (const button of el('list').children) button.setAttribute('aria-current',String(button.dataset.id === id))
  report(message || (branch ? 'Comparaison avec la version actuelle' : 'Note ouverte'),message?.startsWith('Conflit'))
}

login.onsubmit = action(async signal => {
  const password = el('password').value
  el('password').value = ''
  report('Connexion…')
  const client = await connect(password,signal)
  if (signal.aborted) return client.lock()
  docs = client
  reset()
  login.hidden = true
  workspace.hidden = false
  await inventory(signal)
  signal.throwIfAborted()
  report('Espace ouvert')
})

async function create(signal,copy=false) {
  const base = name.value.trim().replace(/\.txt$/i,'').trim()
  if (!base) throw Error('Donnez un nom à la note.')
  const result = await docs.create({name:base+(copy?' – copie':'')+'.txt',format:'txt',bytes:codec.encode(editor.value)})
  signal.throwIfAborted()
  if (result.status !== 'published') throw Error('Création non confirmée.')
  await inventory(signal)
  await show(signal,result.id,null,copy ? 'Les deux notes sont conservées' : 'Note créée')
}

async function publish(signal) {
  const {id,revision} = current
  const result = await docs.update(id,revision,{bytes:codec.encode(editor.value)})
  signal.throwIfAborted()
  if (result.status === 'conflict') {
    await show(signal,id,result.revision,'Conflit de versions. Votre branche est conservée.')
  } else if (result.status === 'published') {
    await show(signal,id,null,'Version enregistrée')
  } else throw Error('Publication non confirmée.')
}

el('create').onclick = action(create)
el('keep').onclick = action(signal => create(signal,true))
el('save').onclick = el('resolve').onclick = action(publish)
el('preview').onclick = action(async signal => {
  if (discard()) await show(signal,current.id,versions.value)
})
el('new').onclick = () => {
  if (!discard()) return
  reset()
  for (const button of el('list').children) button.removeAttribute('aria-current')
  report('Nouvelle note')
  name.focus()
}
el('refresh').onclick = action(async signal => {
  await inventory(signal)
  signal.throwIfAborted()
  if (current && !dirty && el('compare').hidden) await show(signal,current.id)
  else report('Liste actualisée. Votre texte reste inchangé.')
})
el('lock').onclick = lock
name.oninput = editor.oninput = () => {
  dirty = true
  report('Modifications non enregistrées')
}
el('download').onclick = () => {
  try {
    const bytes = codec.encode(editor.value)
    const link = document.createElement('a')
    link.download = (name.value.trim().replace(/\.txt$/i,'') || 'note')+'.txt'
    const url = URL.createObjectURL(new Blob([bytes],{type:'text/plain;charset=utf-8'}))
    downloads.add(url)
    link.href = url
    link.click()
    setTimeout(() => {
      downloads.delete(url)
      URL.revokeObjectURL(url)
    },60000)
  } catch (error) { report(error.message,true) }
}
window.addEventListener('pagehide',lock)
window.addEventListener('beforeunload',event => {
  if (dirty) {
    event.preventDefault()
    event.returnValue = true
  }
})
