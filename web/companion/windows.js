// Le serveur autorise une seule extraction audio. Les sélections abandonnées
// sont ignorées avant l'envoi et dès le retour de la requête en cours.
let extraction=Promise.resolve()
export function attachWindow(media,fetchBytes,fail){
  let muted=media.muted,closed=false,loading=false,part,next,cancel,failedStart
  const controls=document.createElement('div')
  controls.className='track-options'
  const toggle=document.createElement('button')
  toggle.type='button'
  const slider=document.createElement('input')
  slider.type='range'
  slider.min='0'
  slider.max='1'
  slider.step='0.01'
  slider.setAttribute('aria-label','Volume de la piste audio')
  controls.append(toggle,slider)
  media.after(controls)
  const contains=(p,time)=>p && p.start<=time && time<p.start+120
  function release(p){
    if(!p)return
    p.node.onerror=p.node.onloadedmetadata=null
    p.node.pause()
    p.node.removeAttribute('src')
    p.node.load()
    URL.revokeObjectURL(p.url)
  }
  function stop(){
    if(closed)return
    closed=true
    cancel?.()
    events.forEach(name=>media.removeEventListener(name,sync))
    media.removeEventListener('volumechange',volume)
    controls.remove()
    release(part)
    release(next)
    media.muted=muted
  }
  function failure(){
    if(closed)return
    stop()
    fail('Piste audio indisponible. Retour à la source originale.')
  }
  async function prepare(start){
    if(loading||closed)return
    loading=true
    let pending
    const relevant=()=>!closed && media.currentTime>=start-20 && media.currentTime<start+120
    try{
      const request=extraction.then(()=>relevant()?fetchBytes(start):undefined)
      extraction=request.then(()=>{},()=>{})
      const data=await request
      if(!data||!relevant())return
      const node=new Audio()
      const url=URL.createObjectURL(new Blob([data],{type:'audio/ogg'}))
      pending={start,url,node}
      node.preload='auto'
      await new Promise((ok,no)=>{
        const timeout=setTimeout(no,10000)
        cancel=()=>{clearTimeout(timeout);no()}
        node.onloadedmetadata=()=>{clearTimeout(timeout);ok()}
        node.onerror=cancel
        node.src=url
      })
      node.onloadedmetadata=null
      if(!relevant())return
      node.onerror=()=>{
        if(part?.node===node)failure()
        else if(next?.node===node){failedStart=start;release(next);next=undefined}
      }
      release(next)
      next=pending
      pending=undefined
    }catch{
      if(!media.seeking && relevant()){
        if(contains(part,media.currentTime))failedStart=start
        else failure()
      }
    }finally{
      cancel=undefined
      release(pending)
      loading=false
      if(!closed)sync()
    }
  }
  function sync(){
    if(closed)return
    const time=media.currentTime
    if(!Number.isFinite(time)||media.ended||media.seeking){
      part?.node.pause()
      if(media.seeking)cancel?.()
      return
    }
    if(!contains(part,time)){
      part?.node.pause()
      if(!contains(next,time)){
        if(!loading)void prepare(Math.floor(time))
        return
      }
      release(part)
      part=next
      next=undefined
      failedStart=undefined
    }
    const current=part
    const node=current.node
    node.muted=muted
    node.volume=media.volume
    node.playbackRate=media.playbackRate
    const offset=time-current.start
    if(offset>=node.duration){node.pause();return}
    if(Math.abs(offset-node.currentTime)>.2)node.currentTime=offset
    if(media.paused||media.readyState<3)node.pause()
    else if(node.paused&&!current.playing&&!node.ended){
      current.playing=true
      node.play().catch(error=>{
        if(part===current&&!media.paused&&!media.seeking&&error.name!=='AbortError')failure()
      }).finally(()=>{current.playing=false})
    }
    const end=current.start+120
    if(!next&&!loading&&failedStart!==end&&time>end-20&&end<media.duration-.1)void prepare(end)
  }
  function volume(){
    if(!media.muted){media.muted=true;muted=false}
    toggle.textContent=muted?'Activer le son de la piste':'Couper le son de la piste'
    slider.value=String(media.volume)
    sync()
  }
  toggle.onclick=()=>{muted=!muted;volume()}
  slider.oninput=()=>{media.volume=Number(slider.value);muted=false;volume()}
  media.muted=true
  const events=['playing','timeupdate','seeked','seeking','ratechange','canplay','waiting','pause','ended']
  events.forEach(name=>media.addEventListener(name,sync))
  media.addEventListener('volumechange',volume)
  volume()
  return stop
}

// Les deux lecteurs ne publient ni URL, ni pochette, ni nom de fichier.
// Chaque démontage retire aussi les handlers installés sur le navigateur.
export function systemPlayback(media, close) {
  const session=navigator.mediaSession
  if(!session)return ()=>{}
  const installed=[]
  function bind(action,handler){
    try{session.setActionHandler(action,handler);installed.push(action)}catch{/* action facultative */}
  }
  function seek(seconds){
    if(Number.isFinite(media.duration))media.currentTime=Math.max(0,Math.min(media.duration,seconds))
  }
  function update(){
    session.playbackState=media.paused||media.ended?'paused':'playing'
  }
  try{session.metadata=new MediaMetadata({title:'GUUU'})}catch{/* WebView partiel */}
  bind('play',()=>media.play().catch(()=>{}))
  bind('pause',()=>media.pause())
  bind('stop',close)
  bind('seekbackward',e=>seek(media.currentTime-(e.seekOffset||10)))
  bind('seekforward',e=>seek(media.currentTime+(e.seekOffset||10)))
  bind('seekto',e=>seek(e.seekTime))
  const events=['play','pause','ended']
  for(const name of events)media.addEventListener(name,update)
  update()
  return ()=>{
    for(const name of events)media.removeEventListener(name,update)
    for(const action of installed)session.setActionHandler(action,null)
    session.metadata=null
    session.playbackState='none'
  }
}

export function canRoute(media){
  return !!media && !media.disableRemotePlayback &&
    !!(media.remote?.prompt || media.webkitShowPlaybackTargetPicker)
}

// Le choix du récepteur et le transport restent entièrement natifs.
export async function routeMedia(media){
  try{
    if(media.remote?.prompt)await media.remote.prompt()
    else media.webkitShowPlaybackTargetPicker()
    return true
  }catch(error){return error.name==='NotAllowedError'||error.name==='AbortError'}
}
