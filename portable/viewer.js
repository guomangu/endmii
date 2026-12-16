const limit = 256 * 1024 ** 2
const formats = new Map(Object.entries({
  mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', wav:'audio/wav',
  ogg:'audio/ogg', oga:'audio/ogg', opus:'audio/ogg', flac:'audio/flac',
  mp4:'video/mp4', m4v:'video/mp4', mov:'video/quicktime', webm:'video/webm',
  mkv:'video/x-matroska', ogv:'video/ogg', avi:'video/x-msvideo',
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif',
  avif:'image/avif', webp:'image/webp', bmp:'image/bmp', pdf:'application/pdf',
  txt:'text/plain', md:'text/plain', json:'text/plain', csv:'text/plain', log:'text/plain'
}))
const format = entry => formats.get(/\.([a-z0-9]+)$/i.exec(entry.name)?.[1].toLowerCase())
const kind = entry => format(entry)?.split('/')[0]
const media = entry => ['audio','video'].includes(kind(entry))
let active
const transfers = new Set()

function element(tag, text) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}

function button(label, action) {
  const node = element('button', label)
  node.type = 'button'
  node.onclick = action
  return node
}

export async function download(session, entry) {
  const controller = new AbortController()
  transfers.add(controller)
  function check() {
    if (session.locked || controller.signal.aborted) throw new DOMException('Téléchargement interrompu', 'AbortError')
  }
  let writer
  try {
    check()
    const name = entry.name.replace(/[\\/\x00-\x1f]/g, '_')
    if (entry.size > limit) {
      if (!window.showSaveFilePicker) throw new Error('Au-delà de 256 Mio, utilisez un navigateur avec accès aux fichiers, comme Chrome sur ordinateur.')
      const handle = await window.showSaveFilePicker({ suggestedName: name })
      check()
      writer = await handle.createWritable()
      check()
      let size = 0
      for await (const chunk of session.chunks(entry.id)) {
        check()
        size += chunk.length
        if (size > entry.size) throw new Error('Taille incorrecte')
        await writer.write(chunk)
      }
      check()
      if (size !== entry.size) throw new Error('Fichier incomplet')
      await writer.close()
      writer = null
    } else {
      const file = await session.read(entry.id)
      check()
      if (file.size !== entry.size) throw new Error('Fichier incomplet')
      const link = element('a')
      link.download = name
      const url = URL.createObjectURL(file.slice(0, file.size, 'application/octet-stream'))
      link.href = url
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  } finally {
    transfers.delete(controller)
    if (writer) await writer.abort().catch(() => {})
  }
}

export async function closeViewer() {
  for (const transfer of transfers) transfer.abort()
  const view = active
  if (!view) return
  active = undefined
  const { player, session, entry, dialog, url } = view
  const seconds = player?.ended ? 0 : player?.currentTime
  if (player) {
    player.pause()
    player.removeAttribute('src')
    player.load()
  }
  dialog.close()
  dialog.remove()
  if (url) URL.revokeObjectURL(url)
  if (!session.locked && view.ready && Number.isFinite(seconds)) {
    await session.resume(entry.id, Math.floor(seconds))
  }
}

export async function preview(session, entry, visibleEntries = []) {
  const previous = closeViewer()
  const dialog = element('dialog')
  const view = active = { dialog, session, entry }
  const current = () => active === view && !session.locked
  dialog.className = 'guuu-viewer'
  dialog.setAttribute('aria-labelledby', 'guuu-view-title')
  const title = element('h2', entry.name)
  title.id = 'guuu-view-title'
  const head = element('header')
  const status = element('p', 'Déchiffrement en cours…')
  status.setAttribute('role','status')
  const body = element('section')
  const actions = element('footer')
  const finish = () => closeViewer().catch(() => window.alert('Position de lecture non enregistrée.'))
  dialog.oncancel = event => { event.preventDefault(); finish() }
  head.append(title, button('Fermer', finish))
  const save = button('Télécharger', async () => {
    save.disabled = true
    status.textContent = 'Téléchargement en cours…'
    try {
      await download(session, entry)
      status.textContent = 'Téléchargement transmis au navigateur.'
    } catch (error) {
      status.textContent = error.name === 'AbortError' ? 'Téléchargement annulé.' :
        entry.size > limit && !window.showSaveFilePicker ? error.message : 'Échec du téléchargement. Vérifiez la connexion et les droits d’écriture.'
    } finally { save.disabled = false }
  })
  actions.append(save)
  dialog.append(head,body,status,actions)
  document.body.append(dialog)
  dialog.showModal()
  try { await previous } catch {
    if (current()) window.alert('Position précédente non enregistrée.')
  }
  if (!current()) return
  const type = kind(entry)
  const playlist = (visibleEntries.length ? visibleEntries : session.entries)
    .filter(item => !item.folder && media(item) && kind(item) === type)
  const index = playlist.findIndex(item => item.id === entry.id)
  const go = i => { if (current()) preview(session, playlist[i], playlist) }
  if (media(entry) && index >= 0 && playlist.length > 1) {
    actions.prepend(button('Précédent', () => go((index + playlist.length - 1) % playlist.length)),
      element('span', (index + 1) + ' / ' + playlist.length),
      button('Suivant', () => go((index + 1) % playlist.length)))
  }
  if (!type || entry.size > (type === 'text' ? 2 * 1024 ** 2 : limit)) {
    status.textContent = !type ? 'Format sans aperçu. Téléchargez le fichier pour l’ouvrir.' :
      'Aperçu limité à ' + (type === 'text' ? 2 : 256) + ' Mio. Téléchargez le fichier pour l’ouvrir.'
    return
  }
  try {
    const file = await session.read(entry.id)
    if (!current()) return
    if (file.size !== entry.size) throw new Error()
    status.textContent = ''
    if (type === 'text') {
      const text = await file.text()
      if (current()) body.append(element('pre',text))
      return
    }
    const node = element(media(entry) ? type : type === 'image' ? 'img' : 'iframe')
    node.onerror = () => { if (current()) status.textContent = 'Lecture impossible dans ce navigateur. Essayez le téléchargement.' }
    if (media(entry)) {
      view.player = node
      node.controls = true
      node.playsInline = true
      node.onloadedmetadata = () => {
        if (!current()) return
        if (entry.resume > 0 && entry.resume < node.duration) node.currentTime = entry.resume
        view.ready = true
        node.play().catch(() => { if (current()) status.textContent = 'Utilisez Lecture pour démarrer.' })
      }
      node.onplay = () => { status.textContent = '' }
      if (index >= 0 && index + 1 < playlist.length) node.onended = () => go(index + 1)
    } else if (type === 'image') {
      node.alt = entry.name
    } else {
      node.title = entry.name
      node.setAttribute('sandbox','')
      status.textContent = 'Si le navigateur bloque le PDF isolé, utilisez Télécharger.'
    }
    view.url = URL.createObjectURL(file.slice(0, file.size, format(entry)))
    node.src = view.url
    body.append(node)
  } catch {
    if (current()) status.textContent = 'Aperçu impossible. Vérifiez la connexion et l’intégrité du fichier.'
  }
}
