// Memory only. Never copy a URL, exception, identifier or title from the source.
const events=[]
let enabled=false, serial=0, track=0, active
const sessions=new WeakMap()
const allowed=new Set(('open read read-ok read-error loadedmetadata canplay play-ok play-error frame mse remux close mini restore range blob range-error expired user-pause system-pause playing pause waiting stalled suspend ended error enterpictureinpicture leavepictureinpicture visibilitychange freeze resume pagehide pageshow offline online progress ready detached notifications-denied stop timeout denied play next previous media-stop').split(' '))
export function diagnostics(on){
  enabled=on===true
  events.length=0
}
export function historySnapshot(){return events.map(row=>({...row}))}
export function nativeEvent(event){active?.(event)}
export function observePlayback(session,player,mime,signal,size){
  if(!sessions.has(session)) sessions.set(session,++serial)
  const started=performance.now()
  const context={
    size:!Number.isSafeInteger(size)?'unknown':size<=5*1024**2?'≤5MiB':size<=256*1024**2?'≤256MiB':'>256MiB',
    session:sessions.get(session),track:++track,
    access:['owner','reader','guest','share'].includes(session.access)?session.access:'other',
    format:/^(audio|video)\/(mpeg|aac|mp4|ogg|webm|wav|flac|x-matroska|x-msvideo)$/.test(mime)?mime:'other'
  }
  let last=-Infinity
  function record(event,exception){
    if(!enabled || !allowed.has(event) || active!==record) return
    const at=Math.floor(performance.now())
    if(event==='progress'){
      if(at-last<5000) return
      last=at
    }
    const name=['AbortError','NotAllowedError','NotSupportedError','NetworkError','SecurityError'].includes(exception)?exception:exception?'Other':undefined
    events.push({...context,event,at,elapsed:Math.round(performance.now()-started),
      readyState:player.readyState,networkState:player.networkState,code:player.error?.code,name,hidden:document.hidden,seconds:Math.floor(player.currentTime)||0})
    if(events.length>256) events.shift()
  }
  active=record
  record('open')
  for(const [target,names] of [
    [player,'loadedmetadata canplay playing pause waiting stalled suspend ended error enterpictureinpicture leavepictureinpicture'],
    [document,'visibilitychange freeze resume'],[window,'pagehide pageshow offline online']
  ]) for(const name of names.split(' ')) target.addEventListener(name,()=>record(name),{signal})
  player.addEventListener('timeupdate',()=>record('progress'),{signal})
  signal.addEventListener('abort',()=>{
    if(session.access==='reader' && Date.now()>=session.expires) record('expired')
    record('close')
    if(active===record) active=undefined
  },{once:true})
  return record
}

// One intent per player. Loading metadata, visibility and transport retries
// never grant permission to resume after a pause.
export function playbackIntent(session,signal,current){
  let paused=false
  const valid=()=>!signal.aborted && !session.signal?.aborted && !session.locked &&
    (!Number.isFinite(session.expires) || Date.now()<session.expires) && current()
  return {
    valid,
    pause(){paused=true},
    play(){if(valid()) paused=false},
    automatic:()=>!paused && valid()
  }
}
