import {installWebSender} from './cast-web.js'
import {observePlayback,nativeEvent,playbackIntent} from './playback-log.js'
import * as background from './background.js'
background.observeNative?.(nativeEvent)
import {notifyVideo,notifyTransfer,notifyMedia,nativeApp,pulse} from './background.js'
import {keepVideoAwake} from './screen-wake.js'
import {openRemux} from './remux.js'
import {inspectMp4} from './mp4.js'
import {openRange} from './media-range.js'
import { attachSubtitles } from './subtitles.js'
import { diagnoseCastCapabilities, createCastCoordinator, createNativeCastAdapter } from './cast.js'
const limit = 256 * 1024 ** 2
import {format,kind,media,filterQueue,prefetch,discardPrefix,bufferedChunks} from './play-queue.js'
let active
export function isPlaying(){
  const player=active?.player
  return !!player && !player.paused && !player.ended && !player.error
}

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


const language=value=>String(value || '').toLowerCase().replaceAll('_','-')
function preferred(entries,code){
  const wanted=language(code)
  if(!wanted) return -1
  const exact=entries.findIndex(t=>language(t.language)===wanted)
  if(exact>=0) return exact
  return entries.findIndex(t=>language(t.language).split('-')[0]===wanted.split('-')[0])
}
function trackOption(track,index){
  const code=language(track.language)
  let name=code
  try{if(code) name=new Intl.DisplayNames(['fr'],{type:'language'}).of(code)||code}catch{}
  const title=[track.label,name].filter(Boolean).join(' · ') || 'Piste '+(index+1)
  return new Option(title,String(index))
}

export function tracks(player, preferences, body, customAudio=false, onChoice=()=>{}) {
  for (const [list, key, title] of [[player.audioTracks,'audio','Audio'], [player.textTracks,'subtitle','Sous-titres']]) {
    if (!list || customAudio && key==='audio') continue
    const label = element('label', title)
    const select = element('select')
    select.dataset.track = key
    label.append(select)
    body.append(label)
    const subtitle = key === 'subtitle'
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
      entries.forEach((t,i)=>select.add(trackOption(t,i)))
      const wanted=language(preferences?.[key])
      const index=preferred(entries,wanted)
      if (!manual && subtitle && wanted === "off") choose(-1)
      else if (!manual && index >= 0) choose(index)
      else if(!subtitle && entries.length && !entries.some(track=>track.enabled)) choose(0)
      sync()
    }
    select.onchange = () => {
      const index=Number(select.value)
      if(!items()[index] && !(subtitle && index===-1)) return
      manual=true
      choose(index)
      onChoice(key,index===-1?'off':language(items()[index]?.language))
    }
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
  for await (const chunk of bufferedChunks(session,entry.id,0,{signal},view.prefix,entry.size)) {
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
  if (session.access === 'inbox' || session.locked || session.signal?.aborted) return
  // Downloads started in the file list belong to its account, not the dialog.
  const controller = outside || new AbortController()
  const {signal} = controller
  const task = {cancel:()=>controller.abort()}
  const release = () => notifyTransfer(task,'complete')
  signal.addEventListener('abort',release,{once:true})
  notifyTransfer(task,'running')
  function check() {
    session.fileSignal?.(entry.id)?.throwIfAborted()
    pulse()
    if (session.locked || signal.aborted) throw new DOMException('Téléchargement interrompu', 'AbortError')
  }
  let writer
  try {
    check()
    const name = entry.name.replace(/[\\/\x00-\x1f]/g, '_')
    if (entry.size > limit) {
      if (!window.showSaveFilePicker) throw new Error(window.guuuDirectoryPicker || window.showDirectoryPicker ?
        'Au-delà de 256 Mio, utilisez Sélectionner puis Télécharger dans un dossier depuis le Drive.' :
        'Au-delà de 256 Mio, utilisez un navigateur avec accès aux fichiers, comme Chrome sur ordinateur.')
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
    if (writer) await writer.abort().catch(() => {})
  }
}

// A failed remux can leave holes in the prefetched prefix. Keep the same
// per-view cancellation and file grant through the native Blob fallback.
export async function readContainerBlob(session,entry,prefix,signal){
  const blockSize=4*1024**2
  const grant=session.fileSignal?.(entry.id)
  const check=()=>{
    signal.throwIfAborted()
    grant?.throwIfAborted()
    session.signal?.throwIfAborted()
    if(session.locked) throw new DOMException('Lecture arrêtée','AbortError')
  }
  const parts=[]
  try{
    check()
    if(!Number.isSafeInteger(entry.size) || entry.size<=0 || entry.size>limit) throw new RangeError()
    for(let offset=0;offset<entry.size;offset+=blockSize){
      const index=offset/blockSize
      let bytes=prefix.get(index)
      prefix.delete(index)
      if(!bytes){
        for await(const chunk of session.chunks(entry.id,index,{signal})){bytes=chunk;break}
      }
      if(!(bytes instanceof Uint8Array)) throw new Error()
      parts.push(bytes)
      check()
      if(bytes.length!==Math.min(blockSize,entry.size-offset)) throw new Error()
    }
    return new Blob(parts)
  }finally{
    for(const bytes of parts) bytes.fill(0)
    discardPrefix(prefix)
  }
}

function releaseRange(view) {
  const range = view.range
  view.range = null
  range?.close()
}

// A background sync can remove a minimized player's current or queued file.
export function reconcileViewer(session){
  if(active?.session!==session || !session.hasEntry || active.revision===session.revision) return
  const view=active
  view.revision=session.revision
  if(!session.hasEntry(view.entry.id)){
    void closeViewer().catch(()=>{})
    return
  }
  view.pruneQueue?.()
}

// Capture before closing MediaSource. A replacement source can reset the
// element to zero before its metadata and saved playhead are restored.
export function closingPosition({ready,player,switchPosition}){
  return ready ? (player?.ended ? 0 : player?.currentTime) : switchPosition
}

export async function closeViewer(handoff=false,keepStage=false) {
  // Downloads own their lifecycle independently of the player.
  const view = active
  if (!view) return
  void sharedCastCoordinator?.stopSession()
  const { player, session, entry, dialog, url } = view
  const seconds = closingPosition(view)
  if(!keepStage) view.exitWindow?.()
  active = undefined
  clearTimeout(view.transition)
  view.cleanup?.()
  if(!handoff) notifyMedia('off')
  releaseRange(view)
  view.remux?.close()
  view.cancel.abort()
  view.pending?.cancel()
  discardPrefix(view.prefix)
  if (player) {
    if(document.pictureInPictureElement===player) void document.exitPictureInPicture?.().catch(()=>{})
    player.pause()
    player.removeAttribute('src')
    player.load()
  }
  if(!keepStage) {
    dialog.close()
    dialog.remove()
  } else dialog.onkeydown=null
  if (url) URL.revokeObjectURL(url)
  if (session.access === 'owner' && !session.locked && !session.signal?.aborted && (!session.hasEntry || session.hasEntry(entry.id)) && Number.isFinite(seconds)) {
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

const gestureHint = 'Lecture automatique bloquée. Cliquez sur Lire pour démarrer.'
const startupHint = 'Utilisez Lecture pour démarrer.'
const playbackHint = 'Lecture impossible. Essayez les commandes du navigateur.'
const openingStream = 'Ouverture du flux chiffré…'
const streamingHint = 'Lecture progressive sans reprise automatique.'

function startPlayback(player, status, hint) {
  if(active?.player!==player || !active.intent.valid()) return
  active.intent.play()
  const log=active.log
  player.play().then(()=>log?.('play-ok')).catch(error => {
    log?.('play-error',error.name)
    if (error.name === 'AbortError' || !player.isConnected) return
    if(active?.player!==player || !active.intent.valid() || !player.paused) return
    if(error.name==='NotAllowedError' && playbackStatus(status)){
      status.textContent=gestureHint
      active.playControl.textContent='Lire'
      active.playControl.title='Lire (K)'
      return
    }
    if (playbackStatus(status)) status.textContent = error.name==='NotSupportedError'?
      'Format média non pris en charge par ce lecteur.':hint
  })
}

function playbackStatus(status) {
  return ['', gestureHint, startupHint, playbackHint, openingStream, streamingHint].includes(status.textContent)
}

function transport(dialog, player, panel, status, controls) {
  const change = () => {
    if (!player.paused) {
      if(active?.player===player){
        active.intent.pause()
        active.log?.('user-pause')
      }
      return player.pause()
    }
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
  const control = button('Lecture',change)
  control.setAttribute('aria-keyshortcuts','k')
  control.className = 'toggle-play'
  active.playControl=control
  const sync = () => {
    control.textContent = player.paused ? 'Lecture' : 'Pause'
    control.title = control.textContent + ' (K)'
  }
  player.addEventListener('play',sync)
  player.addEventListener('pause',sync)
  controls.insertBefore(control,controls.lastChild)
  const speed = element('select')
  speed.setAttribute('aria-label','Vitesse')
  for (const rate of [.5,.75,1,1.25,1.5,1.75,2]) {
    speed.add(new Option(rate.toLocaleString('fr-FR') + ' ×',String(rate)))
  }
  speed.value = '1'
  speed.onchange = () => { player.playbackRate = Number(speed.value) }
  player.onratechange = () => { speed.value = String(player.playbackRate) }
  controls.append(speed)
  panel.append(controls)
}

// The selected set never changes when filtering. Only one page enters the DOM.
function queuePanel(state,entry,open) {
  const panel=element('div')
  panel.className='playlist-panel'
  const list=element('nav')
  list.className='queue'
  list.setAttribute('aria-label','File de lecture')
  const filter=element('select')
  filter.id='queue-filter'
  filter.setAttribute('aria-label','Filtrer la file de lecture')
  for(const name of ['Tous','Musique','Vidéos','Images','Documents']) filter.add(new Option(name,name))
  filter.value=state.filter
  const heading=element('strong')
  const pager=element('div')
  pager.className='queue-pages'
  const count=element('span')
  const pageSize=24
  let entries,index,page
  const move=delta=>{
    const item=entries[index+delta]
    if(item) open(item)
  }
  const back=button('Précédent',()=>move(-1))
  const next=button('Suivant',()=>move(1))
  back.id='viewer-prev'
  next.id='viewer-next'
  const controls=element('div')
  controls.className='transport queue-controls'
  controls.append(back,next)
  const before=button('Page précédente',()=>show(page-1))
  const after=button('Page suivante',()=>show(page+1))
  pager.append(before,count,after)
  function show(n){
    page=n
    const start=page*pageSize
    list.replaceChildren()
    const pages=Math.ceil(entries.length/pageSize)
    pager.hidden=pages<=1
    count.textContent=(page+1)+' / '+pages
    before.disabled=page===0
    after.disabled=page+1>=pages
    if(!entries.length) list.append(element('p','Aucun élément pour ce filtre.'))
    entries.slice(start,start+pageSize).forEach((item,i)=>{
      const row=button(item.name,()=>open(item))
      row.prepend(element('span',String(start+i+1)))
      if(item.id===entry.id){
        row.setAttribute('aria-current','true')
        row.disabled=true
      }
      list.append(row)
    })
    const current=list.querySelector('[aria-current]')
    list.scrollTop=current?Math.max(0,current.offsetTop-list.clientHeight/2):0
  }
  function apply(){
    state.filter=filter.value
    entries=filterQueue(state.entries,state.filter)
    index=entries.findIndex(item=>item.id===entry.id)
    back.disabled=index<=0
    next.disabled=index+1>=entries.length
    heading.textContent='File de lecture · '+(index>=0?(index+1)+' / ':'')+entries.length
    show(Math.max(0,Math.floor(index/pageSize)))
  }
  filter.onchange=apply
  panel.append(heading,filter,list,pager)
  if(state.skipped) panel.append(element('small',state.skipped+' élément(s) sans aperçu ignoré(s).'))
  apply()
  return {panel,controls,filter,apply,upcoming:()=>entries[index+1],back:()=>move(-1),next:()=>move(1),align:()=>show(page)}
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

// Keep user tags inside the unlocked document, never in MediaSession metadata.
function audioCard(view,panel,file,current){
  const {session,entry,cancel:{signal}}=view
  const card=element('div')
  card.className='track-card'
  card.setAttribute('role','group')
  card.setAttribute('aria-label','Informations du morceau')
  const art=element('div')
  art.className='record'
  art.setAttribute('aria-hidden','true')
  const title=element('strong',entry.name), credits=element('small'), time=element('small')
  title.className='track-title'
  credits.className='track-credits'
  time.className='track-duration'
  card.append(art,title,credits,time)
  panel.append(card)
  const valid=()=>current() && !signal.aborted && card.isConnected
  const onTags=tags=>{
    if(!valid()) return
    title.textContent=tags.title || entry.name
    credits.textContent=[tags.artist,tags.album,tags.year].filter(Boolean).join(' · ')
  }
  async function load(){
    const {artwork}=await import('./artwork.js')
    if(!valid()) return
    const blob=await artwork(session,entry,{signal,file,onTags})
    if(!valid()) return
    if(session.access==='owner') document.dispatchEvent(new CustomEvent('guuu-artwork',{detail:entry.id}))
    if(!blob || blob.type!=='image/jpeg') return
    const image=new Image()
    image.className='artwork'
    image.alt=''
    const url=URL.createObjectURL(blob)
    const release=()=>{image.removeAttribute('src');URL.revokeObjectURL(url)}
    signal.addEventListener('abort',release,{once:true})
    image.onerror=()=>{signal.removeEventListener('abort',release);release()}
    image.onload=()=>{if(valid()) art.replaceChildren(image)}
    image.src=url
  }
  void load().catch(()=>{}) // A missing cover never interrupts playback.
  return time
}

function systemControls(player, status, previous, next, finish, intent) {
  const system=nativeApp ? null : navigator.mediaSession
  const play=()=>{if(!closed) startPlayback(player,status,playbackHint)}
  const pause=()=>{
    if(closed || !intent.valid()) return
    intent.pause()
    active?.log?.('system-pause')
    player.pause()
    sync()
  }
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
    if(closed || player.error || !intent.valid()) return
    const state=player.paused || player.ended?'paused':'playing'
    notifyMedia(state,commands)
    if(system) system.playbackState=state
    position()
  }
  function register(enable) {
    if(!system) return
    for(const [name,handler] of Object.entries(handlers)) {
      try { system.setActionHandler(name,enable && handler ? args=>{if(!closed && intent.valid()) handler(args)} : null) }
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
    for(const event of ['playing','pause','ended','error']) player.removeEventListener(event,sync)
    for(const event of ['seeked','ratechange','durationchange']) player.removeEventListener(event,position)
    register(false)
    if(system) {
      system.metadata=null
      system.playbackState='none'
      try { system.setPositionState?.() } catch { /* optional */ }
    }
  }
}

let sharedCastCoordinator
function castCoordinator(){
  if(!sharedCastCoordinator){
    sharedCastCoordinator=createCastCoordinator({adapter:createNativeCastAdapter()})
  }
  return sharedCastCoordinator
}

const PROTOCOL_LABELS={cast:'Chromecast',dlna:'DLNA',airplay:'AirPlay'}
const STATE_LABELS={
  ok:'Prêt',searching:'Recherche…',missing:'Dépendance absente',timeout:'Délai dépassé',
  network:'Erreur réseau',incompatible:'Incompatible',failed:'Échec',denied:'Refusé',unavailable:'Indisponible'
}

export function openCastDialog({player=null,statusEl=null}={}){
  const coord=castCoordinator()
  const dialog=document.createElement('dialog')
  dialog.className='cast-panel'
  dialog.setAttribute('aria-label','Diffuser')
  const title=document.createElement('h3')
  title.textContent='Diffuser vers un appareil'
  const statesEl=document.createElement('p')
  statesEl.setAttribute('role','status')
  statesEl.setAttribute('aria-live','polite')
  const listEl=document.createElement('div')
  const diagEl=document.createElement('pre')
  diagEl.style.fontSize='12px'
  diagEl.style.opacity='0.8'
  const controls=document.createElement('div')
  controls.className='actions'
  let abortScan, poll
  const view=active
  const media=view && player && view.player===player ? {
    kind:player.tagName==='VIDEO'?'video':'audio',mime:format(view.entry),size:view.entry.size,
    read:()=>view.session.read(view.entry.id)
  } : null
  const eligible=media && media.size>0 && media.size<=16*1024**2 && ['video/mp4','audio/mp4','audio/mpeg'].includes(media.mime)
  const report=msg=>{
    statesEl.textContent=msg
    if(statusEl) statusEl.textContent=msg
  }
  const commands=element('div')
  function monitor(session){
    clearTimeout(poll)
    commands.replaceChildren()
    const send=async(action,value)=>{
      try{await coord.control(session.sessionId,action,value)}
      catch{report('Commande indisponible ou connexion perdue.')}
    }
    const seek=element('input')
    seek.type='number'
    seek.min='0'
    seek.placeholder='Secondes'
    seek.setAttribute('aria-label','Position en secondes')
    commands.append(button('Pause TV',()=>send('pause')),button('Reprendre TV',()=>send('play')),seek,
      button('Aller à',()=>{if(seek.value && seek.checkValidity()) send('seek',seek.valueAsNumber)}))
    let last
    async function check(){
      if(!dialog.open) return
      if(coord.getActiveSession()!==session){
        commands.replaceChildren()
        return report('Diffusion arrêtée ou expirée.')
      }
      try{
        const t=await coord.control(session.sessionId,'position')
        if(coord.getActiveSession()!==session) return
        if(Number.isFinite(t) && t>=0){
          if(t>last && t-last<20) report('Lecture confirmée sur '+session.receiver.label+' · '+Math.floor(t)+' s')
          else report('Position distante · '+Math.floor(t)+' s')
          last=t
        }else report('Lecture distante non confirmée.')
      }catch{report('Récepteur inaccessible. Lecture non confirmée.')}
      if(dialog.open && coord.getActiveSession()===session) poll=setTimeout(check,4000)
    }
    poll=setTimeout(check,3000)
  }
  if(view) view.cancel.signal.addEventListener('abort',()=>dialog.close(),{once:true})

  function renderStates(states){
    statesEl.textContent=['cast','dlna','airplay']
      .map(p=>PROTOCOL_LABELS[p]+' : '+(STATE_LABELS[states?.[p]]||states?.[p]||'Indisponible'))
      .join(' · ')
  }

  function renderDiag(d){
    if(!d) return
    diagEl.textContent=
      'Diagnostic de diffusion · pont='+(d.bridgeAvailable?'natif':'absent')+
      ' · lots='+d.batchCalls+
      ' · reçus='+d.received+' · rejetés='+d.rejected+' · traduits='+d.translated+' · affichés='+d.displayed+
      ' · durée='+d.lastScanMs+'ms'+
      (d.lastError?' · err='+d.lastError:'')
  }

  async function scan(){
    abortScan?.abort()
    abortScan=new AbortController()
    listEl.textContent='Recherche des appareils sur le réseau local…'
    renderStates({cast:'searching',dlna:'searching',airplay:'searching'})
    const res=await coord.discover(undefined,abortScan.signal)
    if(res.cancelled) return
    renderStates(res.engineStates)
    renderDiag(res.diagnostics)
    listEl.textContent=''
    if(!res.receivers.length){
      const empty=document.createElement('p')
      const anyOk=Object.values(res.engineStates).some(s=>s==='ok')
      empty.textContent=anyOk
        ? 'Aucun appareil détecté sur le réseau local.'
        : 'Aucun moteur de diffusion natif disponible dans ce contexte.'
      listEl.append(empty)
      return
    }
    for(const rec of res.receivers){
      const row=document.createElement('div')
      row.style.display='flex'
      row.style.justifyContent='space-between'
      row.style.alignItems='center'
      row.style.margin='6px 0'
      const info=document.createElement('span')
      const modes=rec.routes.map(r=>PROTOCOL_LABELS[r.protocol]||r.protocol).join(' · ')
      info.textContent=rec.label+' ('+modes+')'
      const pick=button('Diffuser',async()=>{
        if(!eligible || view!==active) return
        report('Appareil sélectionné · '+rec.label)
        if(!confirm('Autoriser '+rec.label+' à lire ce fichier ? GUUU le déchiffre ici et le transmet en clair sur le réseau privé par HTTP pendant 15 minutes au maximum. Arrêtez depuis Diffuser. Les données reçues ne peuvent pas être rappelées.')) return report('Sélection annulée.')
        pick.disabled=true
        report('Connexion à '+rec.label+'…')
        try{
          const session=await coord.startSession({receiver:rec,mediaDescriptor:media,mediaId:view.entry.id,consentGiven:true})
          if(view!==active) return
          player.pause()
          report('Chargement sur '+rec.label+' · lecture à confirmer')
          if(dialog.open) monitor(session)
        }catch{report('Diffusion interrompue ou refusée. Vérifiez le format et le réseau.')}
        finally{pick.disabled=false}
      })
      pick.disabled=!eligible
      row.append(info,pick)
      listEl.append(row)
    }
  }

  const refreshBtn=button('Actualiser',()=>{ scan() })
  controls.append(refreshBtn)

  if(player){
    const info=diagnoseCastCapabilities(player)
    if(info.hasRemoteApi && info.source.compatible){
      controls.append(button('Sélecteur navigateur',async()=>{
        try { await player.remote.prompt() }
        catch(err){ statesEl.textContent=err?.name==='NotAllowedError'?'Sélection annulée.':'Sélecteur indisponible.' }
      }))
    }
    if(info.source.compatible && typeof player.webkitShowPlaybackTargetPicker==='function'){
      controls.append(button('AirPlay',()=>player.webkitShowPlaybackTargetPicker()))
    }
    if(!eligible) controls.append(element('p','Relais expérimental limité aux MP4, M4A et MP3 de 16 Mio maximum.'))
    if(!info.source.compatible) controls.append(element('p','Source locale. La recopie d’écran du système est distincte de la lecture distante. DLNA nécessite un pont local.'))
    if(eligible && media.mime==='video/mp4') installWebSender(controls,media,view.cancel.signal,report)
  }
  if(coord.getDiagnostics().bridgeAvailable){
    controls.append(button('Arrêter la diffusion',async()=>{
      await coord.stopSession()
      commands.replaceChildren()
      report('Accès local révoqué. Arrêt du téléviseur à vérifier.')
    }),commands)
    if(coord.getActiveSession()) monitor(coord.getActiveSession())
  }

  const closeBtn=button('Fermer',()=>{ dialog.close() })
  controls.append(closeBtn)
  dialog.append(title,statesEl,listEl,diagEl,controls)
  dialog.addEventListener('close',()=>{
    abortScan?.abort()
    clearTimeout(poll)
    coord.cancelDiscovery()
    dialog.remove()
  },{once:true})
  document.body.append(dialog)
  dialog.showModal()
  scan()
  return dialog
}

function remoteControl(player,actions,status) {
  const cast=button('Diffuser',()=>{
    openCastDialog({player,statusEl:status})
  })
  actions.append(cast)
}

// Keep WebKitGTK's video plane attached to the same widget. Only the GTK
// window and the layout of the existing dialog change during fullscreen.
function windowControls(view,head,status,showQueue){
  const {dialog,cancel}=view
  const options={signal:cancel.signal}
  const expanded=()=>dialog.classList.contains('gtk-fullscreen')
  const sync=value=>{
    dialog.classList.toggle('gtk-fullscreen',value)
    full.textContent=value?'Quitter le plein écran':'Plein écran'
    full.setAttribute('aria-pressed',String(value))
    if(!value) delete dialog.dataset.fullQueue
    view.syncOverlay?.()
    showQueue()
    dialog.scrollTop=0
  }
  let timer
  function settled(){
    clearTimeout(timer)
    delete dialog.dataset.requestFull
    full.disabled=false
  }
  function waitForState(){
    full.disabled=true
    timer=setTimeout(()=>{
      const wanted=dialog.dataset.requestFull==='true'
      settled()
      if(window.guuuFullscreenActive!==wanted) status.textContent='Changement de plein écran non confirmé.'
      sync(window.guuuFullscreenActive===true && !dialog.classList.contains('mini'))
    },2500)
  }
  function request(value){
    clearTimeout(timer)
    dialog.dataset.requestFull=String(value)
    waitForState()
    try{window.guuuFullscreen(value)}
    catch{
      settled()
      status.textContent='Plein écran indisponible sur cet appareil.'
    }
  }
  const full=button('',()=>request(!expanded()))
  full.id='viewer-fullscreen'
  head.append(full)
  view.exitWindow=()=>{
    if(!expanded() && dialog.dataset.requestFull!=='true') return false
    if(dialog.dataset.requestFull!=='false') request(false)
    return true
  }
  cancel.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
  window.addEventListener('guuu-fullscreen',event=>{
    if(typeof event.detail!=='boolean' || active!==view) return
    if(event.detail && dialog.dataset.requestFull==='false') return
    settled()
    if(event.detail && dialog.classList.contains('mini')) return
    sync(event.detail)
  },options)
  if(dialog.dataset.requestFull!==undefined) waitForState()
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape' && (expanded() || dialog.dataset.requestFull==='true')){
      event.preventDefault()
      event.stopPropagation()
      if(!event.repeat) view.exitWindow()
    }
  },{...options,capture:true})
  sync(expanded() || window.guuuFullscreenActive===true && !dialog.classList.contains('mini'))
}

function videoOverlay(view,panel,video){
  const {dialog,cancel}=view
  const full=dialog.querySelector('#viewer-fullscreen')
  const icon=button('',()=>full.click())
  icon.id='viewer-video-fullscreen'
  panel.append(icon)
  const controls=element('div')
  controls.className='video-overlay'
  panel.append(controls)
  const options={signal:cancel.signal,capture:true}
  let timer,keyboardFocus=false
  function wake(event){
    if(event?.type==='keydown' && event.key==='Tab') keyboardFocus=true
    if(event?.type==='pointerdown' || event?.type==='pointermove') keyboardFocus=false
    clearTimeout(timer)
    dialog.classList.remove('gtk-idle')
    if(video.paused || !dialog.classList.contains('gtk-fullscreen')) return
    timer=setTimeout(()=>{
      if(!video.paused && dialog.classList.contains('gtk-fullscreen') &&
         !dialog.querySelector('select:focus') && !(keyboardFocus && dialog.querySelector('button:focus'))) dialog.classList.add('gtk-idle')
    },2500)
  }
  view.syncOverlay=()=>{
    icon.title=full.textContent
    icon.setAttribute('aria-label',icon.title+' · Vidéo')
    icon.setAttribute('aria-pressed',full.getAttribute('aria-pressed'))
    wake()
  }
  for(const name of ['pointermove','pointerdown','keydown','focusin','focusout'])
    dialog.addEventListener(name,wake,options)
  for(const name of ['playing','pause','ended']) video.addEventListener(name,wake,options)
  cancel.signal.addEventListener('abort',()=>{
    clearTimeout(timer)
    dialog.classList.remove('gtk-idle')
  },{once:true})
  view.syncOverlay()
  return controls
}

export async function preview(session, entry, visibleEntries = [], mini=false, skipped=0) {
  const source=visibleEntries.length ? visibleEntries : session.entries
  const files=source.filter(item=>!item.folder)
  const entries=filterQueue(files,'Tous')
  return play(session,entry,{entries,filter:'Tous',expanded:true,skipped:skipped+files.length-entries.length},mini)
}

async function play(session,entry,state,mini,reuse) {
  if (session.access === 'inbox' || session.locked || session.signal?.aborted) return
  if(Number.isFinite(session.expires) && session.expires<=Date.now()) return
  const grant=session.fileSignal?.(entry.id)
  grant?.throwIfAborted()
  const handoff=nativeApp && active?.session===session && !!active.player && media(entry)
  const prefix=active?.session===session && active.pending?.id===entry.id
    ? active.pending.take() : new Map()
  const previous = closeViewer(handoff,!!reuse)
  const dialog = reuse || element('dialog')
  const stage = dialog.querySelector('.viewer-stage') || element('div')
  stage.className='viewer-stage'
  mini=mini && media(entry)
  const view = active = { dialog, session, entry, prefix, cancel: new AbortController() }
  const current = () => active === view && !session.locked
  const intent=view.intent=playbackIntent(session,view.cancel.signal,current)
  const invalidate=()=>{
    if(active===view && !intent.valid()) void closeViewer().catch(()=>{})
  }
  grant?.addEventListener('abort',()=>{
    if(active===view) void closeViewer().catch(()=>{})
  },{once:true,signal:view.cancel.signal})
  session.signal?.addEventListener('abort',invalidate,{once:true,signal:view.cancel.signal})
  document.addEventListener('visibilitychange',invalidate,{signal:view.cancel.signal})
  if(Number.isFinite(session.expires)){
    let timer
    const check=()=>{
      if(!intent.valid()) return invalidate()
      timer=setTimeout(check,Math.min(2147483647,session.expires-Date.now()))
    }
    view.cancel.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    check()
  }
  dialog.classList.add('guuu-viewer')
  dialog.setAttribute('aria-labelledby', 'guuu-view-title')
  const title = element('h2', entry.name)
  title.id = 'guuu-view-title'
  const head = element('header')
  const status = element('p', 'Déchiffrement en cours…')
  status.setAttribute('role','status')
  const layout=element('section')
  const body=element('div')
  body.className='viewer-body'
  const actions = element('footer')
  const finish = () => {
    if(current()) return closeViewer().catch(() => window.alert('Position de lecture non enregistrée.'))
  }
  const openingControls={stop:finish,pause:intent.pause}
  if(nativeApp && media(entry) && !handoff) notifyMedia('off',openingControls)
  if(handoff) {
    // Android cannot restart the foreground service from a hidden WebView.
    // Keep it paused only while opening the next track in this session.
    notifyMedia('paused',openingControls)
    view.transition=setTimeout(()=>{
      if(current() && (!view.player || view.player.paused)) notifyMedia('off')
    },30000)
  }
  dialog.oncancel = event => { event.preventDefault(); if(!view.exitWindow?.()) finish() }
  const close=button('Fermer',finish)
  close.id='viewer-close'
  close.setAttribute('aria-label','Fermer')
  head.append(title,close)
  const present=compact=>{
    const focus=document.activeElement
    if(dialog.open) dialog.close()
    dialog.classList.toggle('mini',compact)
    view.log?.(compact?'mini':'restore')
    resize.textContent=compact?'Restaurer le lecteur':'Réduire le lecteur'
    resize.setAttribute('aria-label',resize.textContent)
    if(compact) {
      dialog.show()
      if(focus && !dialog.contains(focus)) focus.focus({preventScroll:true})
    } else dialog.showModal()
  }
  const resize=button('',async()=>{
    if(view.exitWindow?.()) dialog.classList.remove('gtk-fullscreen')
    if(document.fullscreenElement===stage) await document.exitFullscreen()
    if(current()) present(!dialog.classList.contains('mini'))
  })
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
  const type=kind(entry)
  dialog.dataset.kind=type || 'unknown'
  const queue=queuePanel(state,entry,item=>{
    if(current() && (!session.hasEntry || session.hasEntry(item.id))) void play(session,item,state,dialog.classList.contains('mini'),dialog)
  })
  view.revision=session.revision
  view.pruneQueue=()=>{
    if(state.entries.every(item=>session.hasEntry(item.id))) return
    state.entries=state.entries.filter(item=>session.hasEntry(item.id))
    queue.apply()
    warm()
  }
  const {back,next}=queue
  function warm(){
    if(!current()) return
    const item=queue.upcoming()
    if(view.pending && item?.id!==view.pending.id){
      view.pending.cancel()
      view.pending=null
    }
    if(!view.player || view.player.paused || view.cancel.signal.aborted || view.pending ||
       navigator.connection?.saveData) return
    view.pending=prefetch(session,item,prefix.size)
  }
  queue.filter.addEventListener('change',warm)
  const toggle=button('',()=>{
    if(dialog.classList.contains('gtk-fullscreen')) dialog.dataset.fullQueue=String(queue.panel.hidden)
    else state.expanded=!state.expanded
    showQueue()
  })
  toggle.id='queue-toggle'
  function showQueue(){
    const visible=dialog.classList.contains('gtk-fullscreen')?type!=='video' && dialog.dataset.fullQueue==='true':state.expanded
    queue.panel.hidden=!visible
    toggle.setAttribute('aria-expanded',String(visible))
    toggle.textContent=visible?'Masquer la file':'Afficher la file'
    if(visible) queue.align()
  }
  actions.prepend(toggle)
  const gtk=window===window.top && typeof window.guuuFullscreen==='function'
  dialog.classList.toggle('gtk-window',gtk)
  if(gtk) windowControls(view,head,status,showQueue)
  else if(document.fullscreenEnabled && stage.requestFullscreen){
    const full=button('',async()=>{
      try{
        if(document.fullscreenElement===stage) await document.exitFullscreen()
        else await stage.requestFullscreen()
      }catch{status.textContent='Plein écran indisponible sur cet appareil.'}
    })
    full.id='viewer-fullscreen'
    stage.onfullscreenchange=()=>{
      full.textContent=document.fullscreenElement===stage?'Quitter le plein écran':'Plein écran'
    }
    stage.onfullscreenchange()
    head.append(full)
  }
  layout.append(body,queue.panel)
  body.append(queue.controls)
  stage.replaceChildren(head,layout,status,actions)
  if(!reuse) {
    dialog.append(stage)
    document.body.append(dialog)
  }
  if(!reuse || mini!==dialog.classList.contains('mini')) present(mini)
  else {
    resize.textContent=mini?'Restaurer le lecteur':'Réduire le lecteur'
    resize.setAttribute('aria-label',resize.textContent)
    if(!mini) close.focus({preventScroll:true})
  }
  showQueue()
  stage.scrollTop=dialog.scrollTop=0
  if(handoff){
    // A stalled resume PUT must not block a preloaded title while the
    // foreground service waits for its next playing notification.
    void previous.catch(()=>{
      if(current()) status.textContent='Position précédente non enregistrée.'
    })
  }else try { await previous } catch {
    if (current()) window.alert('Position précédente non enregistrée.')
  }
  if (!current()) return
  const largeMedia = entry.size > limit && media(entry)
  let progressive = false
  if (!type || !largeMedia && entry.size > (type === 'text' ? 2 * 1024 ** 2 : limit)) {
    status.textContent = !type ? 'Format sans aperçu. Téléchargez le fichier pour l’ouvrir.' :
      'Aperçu limité à ' + (type === 'text' ? 2 : 256) + ' Mio. Téléchargez le fichier pour l’ouvrir.'
    return
  }
  const container=['video/x-matroska','video/x-msvideo'].includes(format(entry))
  function openedDocument(){
    if(current() && session.access==='owner'){
      void session.resume(entry.id,0).catch(()=>{
        if(current()) status.textContent='Ouverture non enregistrée dans l’historique.'
      })
    }
  }
  async function readFile(){
    if(container && session.chunks) return readContainerBlob(session,entry,prefix,view.cancel.signal)
    let file
    if(prefix.size){
      const parts=[]
      for await(const chunk of bufferedChunks(session,entry.id,0,{signal:view.cancel.signal},prefix,entry.size))
        parts.push(chunk)
      file=new Blob(parts)
    }else file=await session.read(entry.id)
    if(file.size!==entry.size) throw new Error()
    return file
  }
  try {
    const node = element(media(entry) ? type : type === 'image' ? 'img' : 'iframe')
    if(media(entry)){
      view.log=observePlayback(session,node,format(entry),view.cancel.signal,entry.size)
      if(!largeMedia && !container) view.log('read')
    }
    let file=largeMedia || container ? null : await readFile()
    if (!current()) return
    if(file) view.log?.('read-ok')
    status.textContent = ''
    if (type === 'text') {
      const text = await file.text()
      if (current()){
        documentStage(dialog,body,element('pre',text),back,next)
        openedDocument()
      }
      return
    }
    let mp4, selected, audioSelect, switching, initialized=false, recovering=false
    // Save explicit choices only. Missing tracks and automatic fallbacks never
    // overwrite the account preference. Session writes are serialized.
    const manualChoices=new Map()
    async function rememberTrack(key,value){
      if(!current() || session.access!=='owner' || !session.preference ||
        !/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(value) || value.length>16 ||
        value==='und' || (value==='off' && key!=='subtitle')) return
      if((manualChoices.get(key)??session.preferences?.[key])===value) return
      manualChoices.set(key,value)
      try{
        await session.preference(key,value)
        if(current() && manualChoices.get(key)===value){
          const field=document.getElementById('pref-'+key)
          if(field && document.activeElement!==field) field.value=value
        }
      }catch{
        if(current() && manualChoices.get(key)===value){
          manualChoices.delete(key)
          status.textContent='Piste sélectionnée. Préférence non enregistrée. Vérifiez la connexion dans les paramètres.'
        }
      }
    }
    const preferAudio=items=>{
      const index=preferred(items,session.preferences?.audio)
      return index>=0?index:Math.max(0,items.findIndex(track=>track.enabled))
    }
    if(!node.audioTracks && ['audio/mp4','video/mp4'].includes(format(entry))){
      try{mp4=await inspectMp4(session,entry,file,view.cancel.signal,prefix)}
      catch{ /* An unrecognized container still gets native playback. */ }
      if(!current()) return
      if(mp4?.audio.length>1){
        selected=preferAudio(mp4.audio)
      }
    }
    // A new immutable source per choice. Keep the player, queue, native
    // controls and subtitle tracks installed on the same DOM element.
    async function source(index,useRanges=largeMedia){
      const mime=format(entry)
      if(useRanges){
        const patch=index===undefined?undefined:(bytes,offset)=>mp4.patch(index,bytes,offset)
        const report=code=>{
          if(!range || !intent.valid() || view.range!==range) return
          if(code==='retrying') status.textContent='Connexion interrompue. Nouvelle tentative…'
          else if(code==='resumed'){
            if(status.textContent==='Connexion interrompue. Nouvelle tentative…') status.textContent=''
          }else{
            const message={
              expired:'Accès expiré. Demandez un nouveau lien.',
              revoked:'Accès retiré. Lecture interrompue.',
              denied:'Lecture refusée. Vérifiez vos droits.',
              missing:'Fichier indisponible. Actualisez le Drive.',
              integrity:'Intégrité du média non confirmée. Lecture interrompue.',
              network:'Connexion interrompue. Vérifiez le réseau puis rouvrez le fichier.'
            }[code]
            if(message) failed(message)
          }
        }
        let range
        range=await openRange(session,entry,mime,view.cancel.signal,prefix,patch,report)
        if(!range) throw new Error()
        return {url:range.url,range}
      }
      if(!file) file=await readFile()
      const blob=index===undefined?file:mp4.blob(index)
      return {url:URL.createObjectURL(blob.slice(0,blob.size,mime))}
    }
    function install(next){
      if(!current() || view.cancel.signal.aborted){
        if(next.range) next.range.close()
        else URL.revokeObjectURL(next.url)
        return false
      }
      releaseRange(view)
      if(view.url) URL.revokeObjectURL(view.url)
      view.url=next.range?undefined:next.url
      view.range=next.range
      view.log?.(next.range?'range':'blob')
      node.src=next.url
      return true
    }
    async function switchAudio(index){
      if(!view.ready || !current() || index===selected || audioSelect.disabled) return
      audioSelect.disabled=true
      if(view.remux){
        const transport=view.remux
        switching={time:node.currentTime,playing:!node.paused,rate:node.playbackRate,choice:language(transport.audio[index]?.language)}
        view.switchPosition=switching.time
        view.ready=false
        selected=index
        status.textContent=openingStream
        try{await transport.start(index,-1,switching.time)}
        catch{if(view.remux===transport) void nativeFallback()}
        return
      }
      try{
        const next=await source(index)
        switching={time:node.currentTime,playing:!node.paused,rate:node.playbackRate,previous:selected,choice:language(mp4.audio[index]?.language)}
        view.ready=false
        if(install(next)) selected=index
      }catch{
        if(!current()) return
        audioSelect.disabled=false
        audioSelect.value=String(selected)
        status.textContent='Piste indisponible. La piste précédente reste sélectionnée.'
      }
    }
    // A native attempt is useful for codecs supported by the browser itself.
    // Never retry the same remux or load a large file fully into memory.
    let checkingOriginal=false, originalRejected=false
    async function originalAvi(){
      // WebKitGTK can use GStreamer directly. Keep the original video and
      // audio, using the same revocable, bounded reader as large MP4 files.
      if(!gtk || format(entry)!=='video/x-msvideo' || !node.canPlayType('video/x-msvideo')) return false
      let next
      try{next=await source(undefined,true)}catch{return false}
      if(!current() || view.cancel.signal.aborted){next.range.close();return false}
      checkingOriginal=true
      const decoded=await new Promise(resolve=>{
        const signal=view.cancel.signal
        const finish=()=>{
          clearTimeout(timer)
          signal.removeEventListener('abort',finish)
          node.removeEventListener('loadeddata',finish)
          node.removeEventListener('error',finish)
          resolve(!signal.aborted && !node.error && node.readyState>=2 && node.videoWidth>0 && node.videoHeight>0)
        }
        const timer=setTimeout(finish,15000)
        signal.addEventListener('abort',finish,{once:true})
        node.addEventListener('loadeddata',finish,{once:true})
        node.addEventListener('error',finish,{once:true})
        node.preload='auto'
        if(!install(next)) finish()
      })
      checkingOriginal=false
      if(!current() || view.cancel.signal.aborted) return false
      if(decoded){
        node.onloadedmetadata()
        return true
      }
      originalRejected=true
      releaseRange(view)
      node.removeAttribute('src')
      node.load()
      return false
    }
    async function nativeFallback(){
      if(!current() || recovering || view.cancel.signal.aborted) return
      if(originalRejected) return failed()
      recovering=true
      if(view.ready) switching={time:node.currentTime,playing:!node.paused,rate:node.playbackRate}
      view.ready=false
      const transport=view.remux
      if(switching){view.switchPosition=switching.time;delete switching.choice}
      view.remux=null
      transport?.close()
      selected=undefined
      audioSelect?.parentElement.remove()
      audioSelect=undefined
      status.textContent='Essai avec le lecteur natif…'
      try{
        const next=await source()
        recovering=false
        status.textContent=openingStream
        install(next)
      }catch{failed()}
    }
    function failed(message) {
      if (!current() || view.cancel.signal.aborted) return
      intent.pause()
      view.ready=false
      view.cancel.abort()
      view.cleanup?.()
      view.cleanup=undefined
      clearTimeout(view.transition)
      if(view.player){
        if(document.pictureInPictureElement===view.player) void document.exitPictureInPicture?.().catch(()=>{})
        view.player.pause()
        view.player.removeAttribute('src')
        view.player.load()
      }
      view.remux?.close()
      view.remux=undefined
      if(view.url) URL.revokeObjectURL(view.url)
      view.url=undefined
      releaseRange(view)
      view.pending?.cancel()
      discardPrefix(prefix)
      status.textContent = typeof message==='string' ? message : media(entry) ?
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
        view.log?.('mse')
        node.src = view.url
      } catch { failed() }
    }
    node.onerror = () => {
      // Only switch transports before metadata. Later errors must not restart
      // the title, discard the playhead or duplicate tracks and system hooks.
      if(!intent.valid() || recovering || checkingOriginal) return
      if(view.range) view.log?.('range-error')
      if(view.remux) return void nativeFallback()
      if(!view.ready && selected!==undefined && (!initialized || switching?.previous!==undefined)){
        // One rollback only. Never retry a failing track indefinitely.
        selected=switching?.previous
        if(switching){delete switching.previous;delete switching.choice}
        if(audioSelect) audioSelect.value=String(selected)
        status.textContent='Piste indisponible. Retour à la piste précédente ou par défaut.'
        void source(selected).then(install).catch(failed)
      }else if (view.range && !view.ready) fallback()
      else failed([undefined,'Lecture interrompue.','Source média inaccessible. Vérifiez la connexion.',
        'Échec du décodage. Vérifiez les codecs et l’intégrité du média.',
        'Source refusée ou format incompatible avec ce lecteur.'][node.error?.code])
    }
    if (media(entry)) {
      const panel = element('div')
      panel.className = 'player-panel'
      body.append(panel)
      const trackTime=type==='audio'?audioCard(view,panel,file,current):null
      panel.append(node)
      const controls=gtk && type==='video'?videoOverlay(view,panel,node):panel
      transport(dialog,node,controls,status,queue.controls)
      view.player = node
      if(type==='video' && node.requestVideoFrameCallback){
        const frame=node.requestVideoFrameCallback(()=>view.log?.('frame'))
        view.cancel.signal.addEventListener('abort',()=>node.cancelVideoFrameCallback?.(frame),{once:true})
      }
      if(type==='video'){
        const hint='Le lecteur réduit reste dans GUUU. Gardez cette page et votre compte ouverts.'
        resize.title=hint
        if(document.pictureInPictureEnabled && node.requestPictureInPicture && !node.disablePictureInPicture){
          const pip=button('Image dans l’image',async()=>{
            if(!current()) return
            try {
              if(document.pictureInPictureElement===node) await document.exitPictureInPicture()
              else{
                await node.requestPictureInPicture()
                if(!intent.valid() && document.pictureInPictureElement===node) await document.exitPictureInPicture()
              }
            } catch {
              if(current()) status.textContent='Fenêtre indisponible. '+hint
            }
          })
          actions.append(pip)
        } else actions.append(element('small',hint))
      }
      if(gtk && type==='video') node.setAttribute('controlslist','nofullscreen')
      node.controls = true
      node.playsInline = true
      remoteControl(node,actions,status)
      const stopControls=systemControls(node,status,back,next,finish,intent)
      const stopWake=keepVideoAwake(node,notifyVideo)
      view.cleanup=()=>{stopWake();stopControls()}
      node.onplay = () => {
        if(!intent.valid()) return node.pause()
        if(!node.paused) intent.play()
      }
      node.onpause = () => {
        if(current() && node.paused && !node.ended && view.ready) intent.pause()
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
        if(trackTime) trackTime.textContent=clock
        details.textContent = width && height ? clock + ' · ' + width + ' × ' + height + ' px' : clock
        if (session.access === 'owner' && !entry.media && !recorded && known && session.media) {
          recorded = true
          try { await session.media(entry.id,{duration,width,height}) }
          catch { if (current()) status.textContent = 'Informations du média non enregistrées.' }
        }
      }
      node.ondurationchange = node.onresize = metadata
      node.onloadedmetadata = () => {
        if (!intent.valid()) return
        if(view.ready || recovering || checkingOriginal) return
        if(!initialized){
          initialized=true
          controls.append(details,warning)
          if(selected!==undefined){
            const label=element('label','Audio')
            audioSelect=element('select')
            audioSelect.dataset.track='audio'
            const audio=(view.remux || mp4).audio
            audio.forEach((track,i)=>audioSelect.add(trackOption(track,i)))
            audioSelect.value=String(selected)
            audioSelect.onchange=()=>void switchAudio(Number(audioSelect.value))
            label.append(audioSelect)
            controls.append(label)
          }
          tracks(node,session.preferences,controls,!!view.remux,rememberTrack)
          if (type === 'video') void attachSubtitles(node,session,entry,current,warning)
        }
        const position=switching?.time ?? entry.resume
        const autoplay=switching?.playing ?? true
        if(switching) node.playbackRate=switching.rate
        if (!progressive && !view.remux && position > 0 && position < node.duration) node.currentTime = position
        if(audioSelect) audioSelect.disabled=false
        if(switching?.choice) void rememberTrack('audio',switching.choice)
        switching=null
        view.switchPosition=undefined
        view.ready = true
        void metadata()
        if(autoplay && intent.automatic()) startPlayback(node,status,startupHint)
        else if(status.textContent===openingStream) status.textContent=''
      }
      node.onplaying = () => {
        warm()
        clearTimeout(view.transition)
        if (current() && playbackStatus(status)) status.textContent = progressive ? streamingHint : ''
      }
      node.onended=()=>{if(node.ended && intent.automatic()) next()}
      node.addEventListener('timeupdate',()=>{if(prefix.size<12 && !view.pending) warm()})
    } else if (type === 'image') {
      node.alt = entry.name
    } else {
      node.title = entry.name
      node.setAttribute('sandbox','')
      status.textContent = 'Si le navigateur bloque le PDF isolé, utilisez Télécharger.'
    }
    if(container){
      status.textContent=openingStream
      if(await originalAvi() || !current() || view.cancel.signal.aborted) return
      let transport
      try{
        transport=await openRemux(session,entry,node,view.cancel.signal,{
          prefix,onError:()=>{if(transport && view.remux===transport) void nativeFallback()}
        })
        if(!current()){transport?.close();return}
        if(!transport) return nativeFallback()
        view.log?.('remux')
        view.remux=transport
        if(transport.audio.length>1) selected=preferAudio(transport.audio)
        const position=entry.resume>0 && entry.resume<transport.duration?entry.resume:0
        await transport.start(selected??0,-1,position)
      }catch{
        if(!transport || view.remux===transport) return nativeFallback()
      }
      return
    }
    if(!media(entry)) node.addEventListener('load',openedDocument,{once:true})
    if(largeMedia) status.textContent=openingStream
    try{
      if(!install(await source(selected))) return
    }catch{
      if(!current()) return
      if(largeMedia) return fallback()
      if(selected===undefined) throw new Error()
      selected=undefined
      if(!install(await source())) return
    }
    if (!media(entry)) documentStage(dialog,body,node,back,next)
  } catch(error) {
    view.log?.('read-error',error?.name)
    if (current()) status.textContent = 'Aperçu impossible. Vérifiez la connexion et l’intégrité du fichier.'
  }
}
