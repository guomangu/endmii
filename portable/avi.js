// Interleaved RIFF AVI. Decode JPEG frames locally and feed short WebM clusters
// to the same seekable <video> element as the other Drive formats.
import {bufferedChunks} from './play-queue.js'

const part=4194304
const four=(b,i)=>String.fromCharCode(...b.subarray(i,i+4))
const word=(b,i)=>new DataView(b.buffer,b.byteOffset,b.length).getUint32(i,true)
const next=(i,n)=>i+8+n+(n%2)
function check(ok){if(!ok) throw Error('Format AVI non pris en charge')}

function inspect(b){
  check(four(b,0)==='RIFF' && four(b,8)==='AVI ')
  let video,start,end
  const audio=[]
  let index=0
  function walk(offset,limit,depth){
    check(depth<=2)
    let n
    for(let i=offset;i+8<=limit;i=next(i,n)){
      n=word(b,i+4)
      const id=four(b,i),p=i+8
      if(id!=='LIST') continue
      const type=four(b,p)
      if(!depth && type==='movi'){start=p+4;end=p+n;break}
      check(p+n<=limit)
      if(type==='hdrl') walk(p+4,p+n,depth+1)
      if(type!=='strl')continue
      const track={index:index++}
      for(let j=p+4;j+8<=p+n;){
        const len=word(b,j+4),k=j+8
        check(k+len<=p+n)
        if(four(b,j)==='strh' && len>=48){
          track.kind=four(b,k)
          track.scale=word(b,k+20)
          track.rate=word(b,k+24)
          track.count=word(b,k+32)
        }
        if(four(b,j)==='strf' && len>=16){
          if(track.kind==='vids' && len>=20){
            check(!video&&four(b,k+16)==='MJPG'&&word(b,k+4)*word(b,k+8)<=8294400)
            video=track
          }else if(track.kind==='auds'){
            track.channels=word(b,k)>>>16
            track.hz=word(b,k+4)
            check((word(b,k)&65535)===1 && (word(b,k+12)>>>16)===16 &&
              [1,2].includes(track.channels)&&[8000,12000,16000,24000,44100,48000].includes(track.hz))
            audio.push({...track,label:'Audio '+(audio.length+1),language:'',enabled:!audio.length})
          }
        }
        j=next(j,len)
      }
    }
  }
  walk(12,b.length,0)
  const fps=video?.rate/video?.scale
  check(start && fps>0 && fps<=120 && video.count && audio.length<=16)
  return {start,end,video,audio,fps,duration:video.count/fps}
}

function event(target,name,signal){
  return new Promise((resolve,reject)=>{
    const done=e=>{
      target.removeEventListener(name,done)
      target.removeEventListener('error',done)
      signal.removeEventListener('abort',done)
      if(e.type===name)resolve()
      else reject(Error('AVI interrompu'))
    }
    target.addEventListener(name,done)
    target.addEventListener('error',done)
    signal.addEventListener('abort',done)
  })
}

export async function openAvi(session,entry,player,signal,{prefix=new Map(),onError}={}){
  if(!globalThis.VideoEncoder || !globalThis.MediaSource)return null
  let cache,index=-1,run,url
  async function bytes(offset,n,abort){
    check(n<=16777216 && offset+n<=entry.size)
    const result=new Uint8Array(n)
    for(let at=0;at<n;){
      abort.throwIfAborted()
      const i=Math.floor(offset/part)
      if(index!==i){
        for await(const data of bufferedChunks(session,entry.id,i,{signal:abort},prefix,entry.size)){
          abort.throwIfAborted()
          index=i;cache=data;break
        }
      }
      check(index===i && cache.length>offset%part)
      const chunk=cache.subarray(offset%part,offset%part+n-at)
      result.set(chunk,at)
      at+=chunk.length;offset+=chunk.length
    }
    return result
  }
  const {start,end,video,audio,fps,duration}=inspect(await bytes(0,Math.min(part,entry.size),signal))
  check(end<=entry.size)
  const mime='video/webm; codecs="vp8'+(audio.length?',opus':'')+'"'
  if(!MediaSource.isTypeSupported(mime))return null
  const {WebMOutputFormat,VideoSampleSource,AudioSampleSource,VideoSample,AudioSample,Output,NullTarget}=await import('./bunny.js')
  function stop(){
    run?.abort()
    if(url)URL.revokeObjectURL(url)
    url=null
  }
  function close(){
    stop();cache=null;index=-1
    signal.removeEventListener('abort',close)
  }
  signal.throwIfAborted()
  signal.addEventListener('abort',close,{once:true})
  async function pump(source,track,abort){
    const buffer=source.addSourceBuffer(mime)
    source.duration=duration
    const queue=[]
    let pending=0
    const push=data=>{
      pending+=data.length
      check(pending<=8*part)
      queue.push(data)
    }
    const output=new Output({format:new WebMOutputFormat({appendOnly:true,minimumClusterDuration:0.4,
      onEbmlHeader:push,onSegmentHeader:push,onCluster:push}),target:new NullTarget()})
    const frames=new VideoSampleSource({codec:'vp8',bitrate:2500000,keyFrameInterval:1,latencyMode:'realtime'})
    const sound=track && new AudioSampleSource({codec:'opus',bitrate:96000})
    output.addVideoTrack(frames,{frameRate:fps})
    if(sound)output.addAudioTrack(sound)
    let frame=0,samples=0
    async function flush(){
      while(queue.length){
        abort.throwIfAborted()
        const data=queue.shift()
        pending-=data.length
        buffer.appendBuffer(data)
        await event(buffer,'updateend',abort)
      }
    }
    try{
      await output.start()
      for(let pos=start;pos+8<=end;){
        abort.throwIfAborted()
        const h=await bytes(pos,8,abort),id=four(h,0),n=word(h,4),i=Number(id.slice(0,2))
        check(pos+8+n<=end)
        if(id==='LIST' && n>=4){pos+=12;continue}
        if(i===video.index && /^\d\dd[bc]$/.test(id)){
          while(frame/fps>player.currentTime+10){
            await new Promise(resolve=>setTimeout(resolve,150))
            abort.throwIfAborted()
          }
          if(sound) check(frame/fps<samples/track.hz+15)
          if(n){
            const image=await createImageBitmap(new Blob([await bytes(pos+8,n,abort)],{type:'image/jpeg'}))
            try{
              check(image.width*image.height<=8294400)
              const sample=new VideoSample(image,{timestamp:frame/fps,duration:1/fps})
              try{await frames.add(sample)}finally{sample.close()}
            }finally{image.close()}
          }
          frame++
        }else if(sound && i===track.index && id.endsWith('wb') && n){
          check(n%(2*track.channels)===0 && samples/track.hz<frame/fps+15)
          const sample=new AudioSample({format:'s16',sampleRate:track.hz,numberOfChannels:track.channels,
            timestamp:samples/track.hz,data:await bytes(pos+8,n,abort)})
          try{await sound.add(sample)}finally{sample.close()}
          samples+=n/(2*track.channels)
        }
        pos=next(pos,n)
        await flush()
        if(buffer.buffered.length && player.currentTime-buffer.buffered.start(0)>40){
          buffer.remove(0,player.currentTime-20)
          await event(buffer,'updateend',abort)
        }
      }
      check(frame>0)
      await output.finalize()
      await flush()
      abort.throwIfAborted()
      source.endOfStream()
    }finally{
      if(output.state!=='finalized')await output.cancel()
    }
  }
  return {duration,audio,subtitles:[],close,async start(choice=0,sub=-1,time=0){
    signal.throwIfAborted()
    stop()
    run=new AbortController()
    const abort=run.signal,source=new MediaSource()
    url=URL.createObjectURL(source)
    const ready=event(source,'sourceopen',abort)
    player.src=url
    await ready
    if(time>0)player.currentTime=Math.min(duration,time)
    pump(source,audio[choice],abort).catch(err=>{if(!abort.aborted)onError?.(err)})
  }}
}
