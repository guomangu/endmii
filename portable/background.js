// The native channel carries only activity flags. No titles, paths or account data.
let port, heartbeat, commands, watchdog, tagged=false, generation=0, observe
export function observeNative(callback) { observe=callback }
export const nativeApp=globalThis.location?.href==='https://appassets.androidplatform.net/portable/' && window===window.top
let media='off', lastSent=0, video=false
const transfers=new Map()
function active() {
  for(const running of transfers.values()) if(running) return true
  return false
}
function snapshot() {
  if(!port) return
  lastSent=performance.now()
  const transfer=active()
  const state={media,transfer}
  if(video && media==='playing' && !document.hidden) state.video=true
  if(tagged) state.generation=generation
  port.postMessage(JSON.stringify(state))
  if(media==='playing' || transfer) {
    heartbeat ??= setInterval(snapshot,30000)
  } else {
    clearInterval(heartbeat)
    heartbeat=undefined
  }
}
// A hidden WebView may throttle intervals while playback or I/O still advances.
export function pulse() {
  if(port && heartbeat!=null && performance.now()-lastSent>=30000) snapshot()
}
export function notifyTransfer(task, state) {
  const running=state==='running'
  if(state==='queued' || state==='paused' || running) {
    if(transfers.get(task)===running) return pulse()
    transfers.set(task,running)
  } else if(!transfers.delete(task)) return
  // A queued job may start synchronously when the previous job completes.
  // Avoid stopping a native service between the two jobs.
  if(running) snapshot()
  else queueMicrotask(snapshot)
}
export function notifyVideo(active) {
  video=active
  snapshot()
}
export function notifyMedia(state,handlers) {
  if(handlers!==commands || state!==media) generation++
  media=state
  commands=handlers
  snapshot()
}

function notice(message) {
  const status=document.getElementById('error')
  if(status) status.textContent=message
}
function receive({data}) {
  if(tagged) {
    const command=/^(play|pause|next|previous|media-stop):([0-9]+)$/.exec(data)
    if(command) {
      if(command[2]!==String(generation)) return
      observe?.(command[1])
      commands?.[command[1]==='media-stop'?'stop':command[1]]?.()
      return
    }
    if(['play','pause','next','previous'].includes(data)) return
  }
  observe?.(data)
  if(data==='ready') {
    clearTimeout(watchdog)
    snapshot()
  } else if(data==='detached') {
    clearInterval(heartbeat)
    heartbeat=undefined
    port?.close()
    port=null
    notice('Contrôles Android déconnectés. Gardez GUUU ouvert au premier plan.')
  } else if(data==='notifications-denied') {
    notice('Notifications désactivées. Autorisez-les dans les paramètres Android pour afficher les contrôles.')
  } else if(data==='stop' || data==='timeout') {
    // Cancel waiting jobs first, so none can be promoted as the active job stops.
    for(const [task] of Array.from(transfers).reverse()) task.cancel()
    if(data==='stop') commands?.stop()
    else notice('Android a interrompu les transferts en arrière-plan. Rouvrez les mêmes lots pour reprendre.')
  } else if(data==='denied') {
    notice('Service Android indisponible. Gardez GUUU ouvert au premier plan.')
  } else if(['play','pause','next','previous'].includes(data)) commands?.[data]?.()
}
if(nativeApp) {
  watchdog=setTimeout(()=>{
    if(!port) notice('Service Android non détecté. Gardez GUUU ouvert au premier plan.')
  },5000)
  document.addEventListener('visibilitychange',snapshot)
  window.addEventListener('message',event=>{
    if(event.source || !['guuu-background','guuu-background-v2'].includes(event.data) || event.ports.length!==1) return
    if(event.origin && event.origin!=='null' && event.origin!==location.origin) return
    port?.close()
    tagged=event.data==='guuu-background-v2'
    const channel=port=event.ports[0]
    channel.onmessage=event=>{ if(port===channel) receive(event) }
    snapshot()
  })
}
