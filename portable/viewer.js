import { attachSubtitles } from './subtitles.js'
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


export function tracks(player, preferences, body) {
  for (const [list, key, title] of [[player.audioTracks,'audio','Audio'], [player.textTracks,'subtitle','Sous-titres']]) {
    if (!list) continue
    const label = element('label', title)
    const select = element('select')
    select.dataset.track = key
    label.append(select)
    body.append(label)
    const subtitle = key === 'subtitle'
    const language = value => String(value || '').toLowerCase().split(/[-_]/)[0]
    let manual = false
    const items = () => Array.from(list).filter(t => !subtitle || ['subtitles','captions'].includes(t.kind))
    function choose(index) {
      items().forEach((t,i) => {
        if (subtitle) t.mode = i === index ? 'showing' : 'disabled'
        else t.enabled = i === index
      })
    }
    function sync() {
      select.value = String(items().findIndex(t => subtitle ? t.mode === 'showing' : t.enabled))
    }
    function update() {
      const entries = items()
      label.hidden = !entries.length
      select.replaceChildren()
      if (subtitle) select.add(new Option('Désactivés','-1'))
      entries.forEach((t,i) => select.add(new Option(t.label || t.language || 'Piste ' + (i+1), String(i))))
      const wanted = language(preferences?.[key])
      const index = entries.findIndex(t => wanted && language(t.language) === wanted)
      if (!manual && subtitle && wanted === "off") choose(-1)
      else if (!manual && index >= 0) choose(index)
      sync()
    }
    select.onchange = () => { manual = true; choose(Number(select.value)) }
    list.addEventListener('addtrack',update)
    list.addEventListener('removetrack',update)
    list.addEventListener('change',sync)
    update()
  }
}

export function streamType(entry) {
  if (!window.MediaSource) return
  const mime = format(entry)
  // Chromium requires explicit WebM codecs. The authenticated header determines
  // the actual SourceBuffer configuration once the first chunk arrives.
  if (mime === 'video/webm' && ['vp8,opus','vp9,opus','vp8,vorbis','vp9,vorbis','vp8','vp9']
    .some(codecs => MediaSource.isTypeSupported(`video/webm; codecs="${codecs}"`))) return mime
  if (['audio/mpeg','audio/aac'].includes(mime) && MediaSource.isTypeSupported(mime)) return mime
}

async function stream(view, source, current) {
  const { entry, session, player, cancel } = view
  const signal = cancel.signal
  let buffer, size = 0
  function write(operation) {
    return new Promise((resolve,reject) => {
      function done(event) {
        buffer.removeEventListener('updateend',done)
        buffer.removeEventListener('error',done)
        signal.removeEventListener('abort',done)
        if (event.type === 'updateend') resolve()
        else reject(new Error())
      }
      buffer.addEventListener('updateend',done)
      buffer.addEventListener('error',done)
      signal.addEventListener('abort',done)
      operation()
    })
  }
  for await (const chunk of session.chunks(entry.id)) {
    if (!current() || signal.aborted) return
    if (!buffer) {
      let mime = streamType(entry)
      if (mime === 'video/webm') {
        const header = new TextDecoder().decode(chunk.subarray(0,65536))
        const codecs = []
        if (header.includes('V_VP9')) codecs.push('vp9')
        else if (header.includes('V_VP8')) codecs.push('vp8')
        else throw new Error()
        if (header.includes('A_OPUS')) codecs.push('opus')
        else if (header.includes('A_VORBIS')) codecs.push('vorbis')
        mime += '; codecs="' + codecs.join(',') + '"'
      }
      buffer = source.addSourceBuffer(mime)
    }
    size += chunk.length
    if (size > entry.size) throw new Error()
    while (current() && !signal.aborted && buffer.buffered.length &&
      buffer.buffered.end(buffer.buffered.length-1) > player.currentTime + 60) {
      await new Promise(resolve => setTimeout(resolve,500))
    }
    if (!current() || signal.aborted) return
    if (buffer.buffered.length && player.currentTime - buffer.buffered.start(0) > 40)
      await write(() => buffer.remove(0,player.currentTime-20))
    await write(() => buffer.appendBuffer(chunk))
  }
  if (!current() || signal.aborted) return
  if (size !== entry.size) throw new Error()
  source.endOfStream()
}

export async function download(session, entry) {
  if (session.access === 'inbox') return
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
      document.body.append(link)
      link.click()
      link.remove()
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
  view.cancel.abort()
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
  if (session.access === 'owner' && !session.locked && view.ready && Number.isFinite(seconds)) {
    await session.resume(entry.id, Math.floor(seconds))
  }
}

export async function preview(session, entry, visibleEntries = []) {
  if (session.access === 'inbox') return
  const previous = closeViewer()
  const dialog = element('dialog')
  const view = active = { dialog, session, entry, cancel: new AbortController() }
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
        (entry.size > limit && !window.showSaveFilePicker) ? error.message : 'Échec du téléchargement. Vérifiez la connexion et les droits d’écriture.'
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
  const streaming = entry.size > limit && streamType(entry)
  if (!type || !streaming && entry.size > (type === 'text' ? 2 * 1024 ** 2 : limit)) {
    status.textContent = !type ? 'Format sans aperçu. Téléchargez le fichier pour l’ouvrir.' :
      'Aperçu limité à ' + (type === 'text' ? 2 : 256) + ' Mio. Téléchargez le fichier pour l’ouvrir.'
    return
  }
  try {
    const file = streaming ? null : await session.read(entry.id)
    if (!current()) return
    if (file && file.size !== entry.size) throw new Error()
    status.textContent = ''
    if (type === 'text') {
      const text = await file.text()
      if (current()) body.append(element('pre',text))
      return
    }
    const node = element(media(entry) ? type : type === 'image' ? 'img' : 'iframe')
    node.onerror = () => { view.cancel.abort(); if (current()) status.textContent = 'Lecture impossible dans ce navigateur. Essayez le téléchargement.' }
    if (media(entry)) {
      view.player = node
      node.controls = true
      node.playsInline = true
      if (node.remote?.prompt) actions.append(button('Diffuser', async () => {
        try { await node.remote.prompt() }
        catch { status.textContent = 'Diffusion annulée ou indisponible pour ce média local.' }
      }))
      node.onpause = () => {
        if (session.access === 'owner' && current() && view.ready && !node.ended && node.currentTime > 0)
          Promise.resolve(session.resume(entry.id, Math.floor(node.currentTime))).catch(() => {
            if (current()) status.textContent = 'Position non enregistrée.'
          })
      }
      const details = element('p')
      details.className = 'media-info'
      const warning = element('p')
      warning.setAttribute('role','status')
      let recorded = false
      async function metadata() {
        if (!current() || !view.ready) return
        const { duration, videoWidth:width = 0, videoHeight:height = 0 } = node
        const known = Number.isFinite(duration) && duration > 0
        const time = Math.floor(duration)
        const pad = n => String(n).padStart(2,'0')
        const clock = known ? [Math.floor(time/3600), Math.floor(time/60)%60, time%60].map(pad).join(':') : 'Durée inconnue'
        details.textContent = width && height ? clock + ' · ' + width + ' × ' + height + ' px' : clock
        if (session.access === 'owner' && !entry.media && !recorded && known && session.media) {
          recorded = true
          try { await session.media(entry.id,{duration,width,height}) }
          catch { if (current()) status.textContent = 'Informations du média non enregistrées.' }
        }
      }
      node.ondurationchange = node.onresize = metadata
      node.onloadedmetadata = () => {
        if (!current()) return
        body.append(details,warning)
        tracks(node,session.preferences,body)
        if (type === 'video') void attachSubtitles(node,session,entry,current,warning)
        if (!streaming && entry.resume > 0 && entry.resume < node.duration) node.currentTime = entry.resume
        view.ready = true
        void metadata()
        node.play().catch(() => { if (current()) status.textContent = 'Utilisez Lecture pour démarrer.' })
      }
      node.onplay = () => { status.textContent = streaming ? 'Lecture progressive sans reprise automatique.' : '' }
      if (index >= 0 && index + 1 < playlist.length) node.onended = () => go(index + 1)
    } else if (type === 'image') {
      node.alt = entry.name
    } else {
      node.title = entry.name
      node.setAttribute('sandbox','')
      status.textContent = 'Si le navigateur bloque le PDF isolé, utilisez Télécharger.'
    }
    if (streaming) {
      const source = new MediaSource()
      source.addEventListener('sourceopen', () => {
        if (current()) stream(view,source,current).catch(() => {
          if (!current()) return
          node.pause()
          status.textContent = 'Flux interrompu. Vérifiez le format, la connexion et l’intégrité du fichier.'
        })
      }, { once:true })
      view.url = URL.createObjectURL(source)
      status.textContent = 'Ouverture du flux chiffré…'
    } else view.url = URL.createObjectURL(file.slice(0, file.size, format(entry)))
    node.src = view.url
    body.append(node)
  } catch {
    if (current()) status.textContent = 'Aperçu impossible. Vérifiez la connexion et l’intégrité du fichier.'
  }
}
