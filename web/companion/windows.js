// La vidéo garde sa chronologie. Une seule fenêtre audio supplémentaire est préchargée.
export function attachWindow(media,fetchBytes,fail){
  const wasMuted=media.muted
  let muted=wasMuted, closed=false, loading=false, playing=false
  let part, next
  const pause=()=>part?.node.pause()
  const release=p=>{
    if(!p)return
    p.node.pause()
    p.node.removeAttribute('src')
    p.node.load()
    URL.revokeObjectURL(p.url)
  }
  const contains=(p,time)=>p && p.start<=time && time<p.start+120
  const failure=()=>{if(!closed)fail('Piste audio indisponible. Retour à la source originale.')}
  async function prepare(start){
    if(loading||closed)return
    loading=true
    try{
      const data=await fetchBytes(start)
      if(closed)return
      const url=URL.createObjectURL(new Blob([data],{type:'audio/ogg'}))
      const node=new Audio()
      node.preload='auto'
      node.src=url
      await new Promise((ok,no)=>{
        node.onloadedmetadata=ok
        node.onerror=no
      }).catch(e=>{release({node,url});throw e})
      node.onerror=node.onloadedmetadata=null
      if(closed || media.currentTime>=start+120 || media.currentTime<start-25)release({node,url})
      else {
        release(next)
        next={start,url,node}
      }
    }catch{failure()}
    finally{loading=false;if(!closed)sync()}
  }
  function sync(){
    if(closed)return
    const time=media.currentTime
    if(!Number.isFinite(time))return
    if(!contains(part,time)){
      pause()
      if(!contains(next,time)){
        if(!loading)void prepare(Math.floor(time))
        return
      }
      release(part)
      part=next
      next=undefined
    }
    const node=part.node
    node.volume=muted?0:media.volume
    node.playbackRate=media.playbackRate
    if(Math.abs(time-part.start-node.currentTime)>.25)node.currentTime=Math.max(0,time-part.start)
    if(media.paused||media.seeking||media.readyState<3)pause()
    else if(node.paused&&!playing){
      playing=true
      node.play().catch(()=>{if(part?.node===node&&!media.paused&&!media.seeking)failure()}).finally(()=>{playing=false})
    }
    const end=part.start+120
    if(!next&&!loading&&time>end-20&&end<media.duration-.1)void prepare(end)
  }
  // Ne jamais superposer le son original à la piste choisie.
  media.muted=true
  function volume(){
    if(!media.muted){muted=false;media.muted=true}
    sync()
  }
  const events=['playing','timeupdate','seeked','seeking','ratechange','canplay','waiting','pause','ended']
  events.forEach(name=>media.addEventListener(name,sync))
  media.addEventListener('volumechange',volume)
  sync()
  return ()=>{
    closed=true
    events.forEach(name=>media.removeEventListener(name,sync))
    media.removeEventListener('volumechange',volume)
    release(part)
    release(next)
    media.muted=wasMuted
  }
}
