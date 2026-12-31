// Synthetic loopback load only. Browser B reads the authenticated journal
// written by A, not the original File or an unencrypted fixture URL.
const size=4*1024**2+65536, mime='video/webm; codecs="vp8"'
let active
function check(ok){
  if(!ok)throw Error('Charge multimédia Drive invalide')
}
function local(session){
  check(location.protocol==='http:' && location.hostname==='127.0.0.1' && session.version===2)
}
async function digest(data){
  const hash=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}
export async function seed(session,file){
  local(session)
  check(file instanceof File && file.size>0 && file.size<=8*1024**2)
  const raw=new Uint8Array(size)
  for(let i=0;i<size;i+=65536)crypto.getRandomValues(raw.subarray(i,i+65536))
  const video='mixed-'+await digest(await file.arrayBuffer())+'.webm'
  const binary='mixed-'+await digest(raw)+'.bin'
  await session.upload('',[new File([file],video,{type:'video/webm'}),
    new File([raw],binary,{type:'application/octet-stream'})])
}
function once(target,event,trigger){
  return new Promise((resolve,reject)=>{
    const listen=new AbortController()
    function finish(ok){
      clearTimeout(timeout)
      listen.abort()
      if(ok)resolve()
      else reject(Error('Flux WebM interrompu'))
    }
    const timeout=setTimeout(()=>finish(false),15000)
    target.addEventListener(event,()=>finish(true),{signal:listen.signal})
    target.addEventListener('error',()=>finish(false),{signal:listen.signal})
    try{trigger()}catch{finish(false)}
  })
}
async function feed(session,file,media){
  const source=media.addSourceBuffer(mime)
  const plain=new Uint8Array(file.size)
  let offset=0
  for await(const block of session.chunks(file.id)){
    plain.set(block,offset)
    offset+=block.length
    for(let i=0;i<block.length;i+=65536){
      await once(source,'updateend',()=>source.appendBuffer(block.subarray(i,i+65536)))
    }
  }
  check(offset===file.size && await digest(plain)===file.name.slice(6,-5))
  media.endOfStream()
}
async function download(session,file,state){
  const plain=new Uint8Array(size)
  while(!state.done){
    let offset=0
    for await(const block of session.chunks(file.id)){
      plain.set(block,offset)
      offset+=block.byteLength
    }
    check(offset===size && await digest(plain)===file.name.slice(6,-4))
    state.downloads++
    state.bytes+=offset
    await new Promise(resolve=>setTimeout(resolve,100))
  }
}
function release(state){
  state.video.pause()
  state.video.removeAttribute('src')
  state.video.load()
  state.video.remove()
  URL.revokeObjectURL(state.url)
  active=null
}
export async function start(session){
  local(session)
  check(!active && MediaSource.isTypeSupported(mime))
  const entries=session.entries.filter(e=>/^mixed-[a-f0-9]{64}\.(webm|bin)$/.test(e.name))
  const clip=entries.find(e=>e.name.endsWith('.webm'))
  const binary=entries.find(e=>e.name.endsWith('.bin'))
  check(entries.length===2 && clip?.size>0 && clip.size<=8*1024**2 && binary?.size===size)
  const video=document.createElement('video'),media=new MediaSource()
  video.muted=video.loop=video.playsInline=true
  document.body.append(video)
  const state=active={video,url:URL.createObjectURL(media),downloads:0,bytes:0,interruptions:0,done:false}
  let waiting=false
  video.onplaying=()=>{waiting=false}
  video.onwaiting=video.onstalled=()=>{
    if(state.started && !waiting){
      state.interruptions++
      waiting=true
    }
  }
  video.onerror=()=>{state.failed=true}
  try{
    await once(media,'sourceopen',()=>{video.src=state.url})
    state.pending=download(session,binary,state).catch(()=>{state.failed=state.done=true})
    const playing=once(video,'playing',()=>{video.play().catch(()=>{state.failed=true})})
    await Promise.all([feed(session,clip,media),playing])
    check(!state.failed)
    state.started=performance.now()
  }catch(error){
    state.done=true
    await state.pending
    release(state)
    throw error
  }
}
export async function stop(){
  const state=active
  check(state && state.started && !state.stopping)
  state.stopping=state.done=true
  try{
    await state.pending
    const {video,bytes,downloads,interruptions}=state
    const quality=video.getVideoPlaybackQuality()
    const frames=quality.totalVideoFrames,droppedFrames=quality.droppedVideoFrames
    check(!state.failed && !video.error && !video.paused && frames>droppedFrames && downloads>0)
    return {interruptions,durationMs:performance.now()-state.started,bytes,downloads,integrity:true,frames,droppedFrames}
  }finally{release(state)}
}
