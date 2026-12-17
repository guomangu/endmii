import {notifyTransfer,notifyMedia,nativeApp,pulse} from './background.js'
import {openRange} from './media-range.js'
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
const viewerTransfers = new Set()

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
  for await (const chunk of session.chunks(entry.id,0,{signal})) {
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

export async function download(session, entry, outside) {
  if (session.access === 'inbox') return
  // Downloads started in the file list belong to its account, not the dialog.
  const controller = outside || new AbortController()
  const {signal} = controller
  if (!outside) viewerTransfers.add(controller)
  const task = {cancel:()=>controller.abort()}
  const release = () => notifyTransfer(task,'complete')
  signal.addEventListener('abort',release,{once:true})
  notifyTransfer(task,'running')
  function check() {
    pulse()
    if (session.locked || signal.aborted) throw new DOMException('Téléchargement interrompu', 'AbortError')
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
      for await (const chunk of session.chunks(entry.id,0,{signal})) {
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
      let file
      if (!outside) file = await session.read(entry.id)
      else {
        const blocks = []
        for await (const chunk of session.chunks(entry.id,0,{signal})) {
          check()
          blocks.push(chunk)
        }
        check()
        file = new Blob(blocks)
      }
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
    signal.removeEventListener('abort',release)
    release()
    viewerTransfers.delete(controller)
    if (writer) await writer.abort().catch(() => {})
  }
}

function releaseRange(view) {
  const range = view.range
  view.range = null
  range?.close()
}

export async function closeViewer(handoff=false) {
  for (const transfer of viewerTransfers) transfer.abort()
  const view = active
  if (!view) return
  active = undefined
  clearTimeout(view.transition)
  view.cleanup?.()
  if(!handoff) notifyMedia('off')
  releaseRange(view)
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

function keyboard(dialog, commands) {
  dialog.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.matches('select,input,textarea')) return
    const action = commands[event.key.toLowerCase()]
    if (!action) return
    event.preventDefault()
    action()
  }
}

const startupHint = 'Utilisez Lecture pour démarrer.'
const playbackHint = 'Lecture impossible. Essayez les commandes du navigateur.'
const openingStream = 'Ouverture du flux chiffré…'
const streamingHint = 'Lecture progressive sans reprise automatique.'

function startPlayback(player, status, hint) {
  player.play().catch(error => {
    if (error.name === 'AbortError' || !player.isConnected) return
    if (playbackStatus(status)) status.textContent = hint
  })
}

function playbackStatus(status) {
  return ['', startupHint, playbackHint, openingStream, streamingHint].includes(status.textContent)
}

function transport(dialog, player, panel, status) {
  const change = () => {
    if (!player.paused) return player.pause()
    startPlayback(player,status,playbackHint)
  }
  function skip(delta) {
    if (!player.readyState) return
    const end = Number.isFinite(player.duration) ? player.duration : player.buffered.length
      ? player.buffered.end(player.buffered.length - 1) : player.currentTime
    player.currentTime = Math.max(0, Math.min(end, player.currentTime + delta))
  }
  const commands = { j:() => skip(-10), k:change, l:() => skip(10) }
  keyboard(dialog, commands)
  const controls = element('div')
  controls.className = 'transport'
  for (const [label,key] of [['−10 s','j'],['Lecture','k'],['+10 s','l']]) {
    const control = button(label,commands[key])
    control.setAttribute('aria-keyshortcuts',key)
    control.title = label + ' (' + key.toUpperCase() + ')'
    if (key === 'k') {
      control.className = 'toggle-play'
      const sync = () => {
        control.textContent = player.paused ? 'Lecture' : 'Pause'
        control.title = control.textContent + ' (K)'
      }
      player.addEventListener('play',sync)
      player.addEventListener('pause',sync)
    }
    controls.append(control)
  }
  const speed = element('select')
  speed.setAttribute('aria-label','Vitesse')
  for (const rate of [.5,.75,1,1.25,1.5,1.75,2]) {
    speed.add(new Option(rate.toLocaleString('fr-FR') + ' ×',String(rate)))
  }
  speed.value = '1'
  speed.onchange = () => { player.playbackRate = Number(speed.value) }
  player.onratechange = () => { speed.value = String(player.playbackRate) }
  controls.append(speed)
  if (player.tagName === 'VIDEO' && document.fullscreenEnabled && player.requestFullscreen) {
    controls.append(button('Plein écran',async () => {
      try { await player.requestFullscreen() }
      catch { status.textContent = 'Plein écran indisponible sur cet appareil.' }
    }))
  }
  panel.append(controls)
}

function audioStage(panel, body, entries, index, go) {
  const art = element('div')
  art.className = 'record'
  art.setAttribute('aria-hidden','true')
  panel.append(art)
  if (index < 0) return
  const queue = element('nav')
  queue.className = 'queue'
  queue.setAttribute('aria-label','File de lecture')
  queue.append(element('h3','File de lecture · ' + entries.length))
  // Keep the surrounding tracks in view without rendering an entire large library.
  const start = Math.max(0, Math.min(index - 3, entries.length - 12))
  for (let i = start; i < Math.min(start + 12, entries.length); i++) {
    const track = button(entries[i].name, () => go(i))
    track.prepend(element('span',String(i+1)))
    if (i === index) {
      track.setAttribute('aria-current','true')
      track.disabled = true
    }
    queue.append(track)
  }
  body.append(queue)
}

function documentStage(dialog, body, node, previous, next) {
  const stage = element('div')
  stage.className = 'page'
  stage.tabIndex = 0
  stage.setAttribute('role','region')
  stage.setAttribute('aria-label','Aperçu')
  stage.append(node)
  const controls = element('div')
  controls.className = 'transport'
  const value = element('output')
  let zoom = 100
  const minus = button('−',() => scale(zoom - 25))
  const plus = button('+',() => scale(zoom + 25))
  minus.setAttribute('aria-label','Réduire')
  plus.setAttribute('aria-label','Agrandir')
  const fit = button('Ajuster',() => scale(100))
  function scale(level) {
    zoom = Math.max(50, Math.min(300, level))
    value.textContent = zoom + ' %'
    minus.disabled = zoom === 50
    plus.disabled = zoom === 300
    if (node.tagName === 'PRE') node.style.fontSize = zoom + '%'
    else if (node.tagName === 'IFRAME') node.style.transform = 'scale(' + zoom/100 + ')'
    else node.style.width = node.style.height = zoom + '%'
    if (zoom === 100) stage.scrollTo(0,0)
  }
  controls.append(minus,value,plus,fit)
  scale(100)
  body.append(controls,stage)
  keyboard(dialog, {
    '+':plus.onclick, '-':minus.onclick, '0':fit.onclick,
    arrowleft:previous, arrowright:next
  })
}

function systemControls(player, status, previous, next, finish) {
  const system=nativeApp ? null : navigator.mediaSession
  const play=()=>startPlayback(player,status,playbackHint)
  const pause=()=>player.pause()
  const commands={play,pause,next,previous,stop:finish}
  let closed=false
  const seek=position=>{
    if(Number.isFinite(position) && Number.isFinite(player.duration))
      player.currentTime=Math.max(0,Math.min(player.duration,position))
  }
  const handlers={
    play,pause,stop:finish,nexttrack:next,previoustrack:previous,
    seekbackward:({seekOffset=10})=>seek(player.currentTime-seekOffset),
    seekforward:({seekOffset=10})=>seek(player.currentTime+seekOffset),
    seekto:({seekTime})=>seek(seekTime)
  }
  function position() {
    if(closed || !system?.setPositionState || !Number.isFinite(player.duration) || !player.duration) return
    try {
      system.setPositionState({duration:player.duration,position:player.currentTime,playbackRate:player.playbackRate})
    } catch { /* Some engines expose the API without support for this media. */ }
  }
  function sync() {
    if(closed || player.error) return
    const state=player.paused || player.ended?'paused':'playing'
    notifyMedia(state,commands)
    if(system) system.playbackState=state
    position()
  }
  function register(enable) {
    if(!system) return
    for(const [name,handler] of Object.entries(handlers)) {
      try { system.setActionHandler(name,enable && handler ? args=>{if(!closed) handler(args)} : null) }
      catch { /* Each action is optional. */ }
    }
  }
  if(system && window.MediaMetadata) system.metadata=new MediaMetadata({title:'GUUU'})
  register(true)
  for(const event of ['playing','pause','ended','error']) player.addEventListener(event,sync)
  for(const event of ['seeked','ratechange','durationchange']) player.addEventListener(event,position)
  player.addEventListener('timeupdate',pulse)
  sync()
  return ()=>{
    closed=true
    player.removeEventListener('timeupdate',pulse)
    register(false)
    if(system) {
      system.metadata=null
      system.playbackState='none'
      try { system.setPositionState?.() } catch { /* optional */ }
    }
  }
}

function remoteControl(player,actions,status) {
  if(!player.remote?.prompt) return
  const cast=button('Diffuser',async()=>{
    try { await player.remote.prompt() }
    catch { status.textContent='Diffusion annulée ou indisponible pour ce média local.' }
  })
  const sync=()=>{
    cast.textContent=player.remote.state==='connected'?'Gérer la diffusion':
      player.remote.state==='connecting'?'Connexion…':'Diffuser'
  }
  for(const event of ['connecting','connect','disconnect']) player.remote.addEventListener(event,sync)
  sync()
  actions.append(cast)
}

export async function preview(session, entry, visibleEntries = [], mini=false) {
  if (session.access === 'inbox') return
  const handoff=nativeApp && active?.session===session && !!active.player && media(entry)
  const previous = closeViewer(handoff)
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
  const finish = () => {
    if(current()) return closeViewer().catch(() => window.alert('Position de lecture non enregistrée.'))
  }
  if(nativeApp && media(entry) && !handoff) notifyMedia('off',{stop:finish})
  if(handoff) {
    // Android cannot restart the foreground service from a hidden WebView.
    // Keep it paused only while opening the next track in this session.
    notifyMedia('paused',{stop:finish})
    view.transition=setTimeout(()=>{
      if(current() && (!view.player || view.player.paused)) notifyMedia('off')
    },30000)
  }
  dialog.oncancel = event => { event.preventDefault(); finish() }
  const close=button('Fermer',finish)
  close.id='viewer-close'
  close.setAttribute('aria-label','Fermer')
  head.append(title,close)
  const present=compact=>{
    const focus=document.activeElement
    if(dialog.open) dialog.close()
    dialog.classList.toggle('mini',compact)
    resize.textContent=compact?'Restaurer le lecteur':'Réduire le lecteur'
    resize.setAttribute('aria-label',resize.textContent)
    if(compact) {
      dialog.show()
      if(focus && !dialog.contains(focus)) focus.focus({preventScroll:true})
    } else dialog.showModal()
  }
  const resize=button('',()=>present(!dialog.classList.contains('mini')))
  resize.className='viewer-resize'
  if(media(entry)) head.append(resize)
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
  present(mini)
  try { await previous } catch {
    if (current()) window.alert('Position précédente non enregistrée.')
  }
  if (!current()) return
  const type = kind(entry)
  dialog.dataset.kind = type || 'unknown'
  const playlist = (visibleEntries.length ? visibleEntries : session.entries)
    .filter(item => !item.folder && type && (kind(item) === type ||
      (['text','application'].includes(type) && ['text','application'].includes(kind(item)))))
  const index = playlist.findIndex(item => item.id === entry.id)
  const go = i => { if (current()) preview(session, playlist[i], playlist,dialog.classList.contains('mini')) }
  let back, next
  if (index >= 0 && playlist.length > 1) {
    back = () => go((index + playlist.length - 1) % playlist.length)
    next = () => go((index + 1) % playlist.length)
    actions.prepend(button('Précédent',back),
      element('span', (index + 1) + ' / ' + playlist.length),button('Suivant',next))
  }
  const largeMedia = entry.size > limit && media(entry)
  let progressive = false
  if (!type || !largeMedia && entry.size > (type === 'text' ? 2 * 1024 ** 2 : limit)) {
    status.textContent = !type ? 'Format sans aperçu. Téléchargez le fichier pour l’ouvrir.' :
      'Aperçu limité à ' + (type === 'text' ? 2 : 256) + ' Mio. Téléchargez le fichier pour l’ouvrir.'
    return
  }
  try {
    const file = largeMedia ? null : await session.read(entry.id)
    if (!current()) return
    if (file && file.size !== entry.size) throw new Error()
    status.textContent = ''
    if (type === 'text') {
      const text = await file.text()
      if (current()) documentStage(dialog,body,element('pre',text),back,next)
      return
    }
    const node = element(media(entry) ? type : type === 'image' ? 'img' : 'iframe')
    function failed() {
      if (!current()) return
      releaseRange(view)
      view.cancel.abort()
      status.textContent = media(entry) ?
        'Lecture impossible. Vérifiez la connexion et la prise en charge du codec par ce navigateur, ou téléchargez le fichier.' :
        'Aperçu impossible dans ce navigateur. Essayez le téléchargement.'
      if (media(entry)) notifyMedia('off')
    }
    function fallback() {
      if (!current()) return
      releaseRange(view)
      if (!streamType(entry)) return failed()
      progressive = true
      try {
        const source = new MediaSource()
        source.addEventListener('sourceopen', () => {
          if (current()) stream(view,source,current).catch(() => {
            if (!current() || view.cancel.signal.aborted) return
            node.pause()
            failed()
          })
        }, { once:true })
        view.url = URL.createObjectURL(source)
        status.textContent = openingStream
        node.src = view.url
      } catch { failed() }
    }
    node.onerror = () => {
      // Only switch transports before metadata. Later errors must not restart
      // the title, discard the playhead or duplicate tracks and system hooks.
      if (view.range && !view.ready) fallback()
      else failed()
    }
    if (media(entry)) {
      const panel = element('div')
      panel.className = 'player-panel'
      body.append(panel)
      if (type === 'audio') audioStage(panel,body,playlist,index,go)
      panel.append(node)
      transport(dialog,node,panel,status)
      view.player = node
      node.controls = true
      node.playsInline = true
      remoteControl(node,actions,status)
      view.cleanup=systemControls(node,status,back,next,finish)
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
        panel.append(details,warning)
        tracks(node,session.preferences,panel)
        if (type === 'video') void attachSubtitles(node,session,entry,current,warning)
        if (!progressive && entry.resume > 0 && entry.resume < node.duration) node.currentTime = entry.resume
        view.ready = true
        void metadata()
        startPlayback(node,status,startupHint)
      }
      node.onplaying = () => {
        clearTimeout(view.transition)
        if (current() && playbackStatus(status)) status.textContent = progressive ? streamingHint : ''
      }
      if (index >= 0 && index + 1 < playlist.length) node.onended = () => go(index + 1)
    } else if (type === 'image') {
      node.alt = entry.name
    } else {
      node.title = entry.name
      node.setAttribute('sandbox','')
      status.textContent = 'Si le navigateur bloque le PDF isolé, utilisez Télécharger.'
    }
    if (largeMedia) {
      status.textContent = openingStream
      let range
      try { range = await openRange(session,entry,format(entry),view.cancel.signal) }
      catch { /* The browser may deny service workers. Try sequential playback. */ }
      if (!current()) {
        range?.close()
        return
      }
      if (!range) return fallback()
      view.range = range
      node.src = range.url
      return
    }
    view.url = URL.createObjectURL(file.slice(0, file.size, format(entry)))
    node.src = view.url
    if (!media(entry)) documentStage(dialog,body,node,back,next)
  } catch {
    if (current()) status.textContent = 'Aperçu impossible. Vérifiez la connexion et l’intégrité du fichier.'
  }
}
