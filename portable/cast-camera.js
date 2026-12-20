// Reviewed, video-only QR input. Never return images or the stream to the caller.
export async function scanTV(event,box,id,signal){
  if(!event.isTrusted || event.type!=='click' || signal.aborted || document.hidden) return
  const reader=new BarcodeDetector({formats:['qr_code']})
  const video=document.createElement('video')
  video.muted=true
  video.playsInline=true
  video.disableRemotePlayback=true
  video.style.maxWidth='100%'
  let stream,closed=false
  const close=()=>{
    closed=true
    stream?.getTracks().forEach(track=>track.stop())
    video.srcObject=null
    video.remove()
  }
  const timer=setTimeout(close,30000)
  signal.addEventListener('abort',close,{once:true})
  document.addEventListener('visibilitychange',close,{once:true})
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'environment'}})
    if(closed) return
    video.srcObject=stream
    box.append(video)
    await video.play()
    const prefix='GUUU-TV:'+id+':'
    while(!closed){
      const values=await reader.detect(video)
      if(closed) return
      for(const {rawValue} of values){
        if(rawValue.startsWith(prefix) && /^[a-f0-9]{32}$/.test(rawValue.slice(prefix.length)))
          return rawValue.slice(prefix.length)
      }
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',close)
    document.removeEventListener('visibilitychange',close)
    close()
  }
}
