// Interleaved RIFF AVI. Decode frames locally and feed short WebM clusters
// to the same seekable <video> element as the other Drive formats.
import {bufferedChunks} from './play-queue.js'

const part=4194304
const four=(b,i)=>String.fromCharCode(...b.subarray(i,i+4))
const word=(b,i)=>new DataView(b.buffer,b.byteOffset,b.length).getUint32(i,true)
const next=(i,n)=>i+8+n+(n%2)
function check(ok){if(!ok) throw Error('Format AVI non pris en charge')}

// Keep the full raster and frame cadence. The old 2.5 Mbit/s budget remains
// a floor for small clips. Allow more bits per second as pixel throughput rises.
export function aviVideoProfile(width,height,fps){
  check(Number.isSafeInteger(width) && width>0 && Number.isSafeInteger(height) && height>0 &&
    width*height<=8294400 && fps>0 && fps<=120)
  const bitrate=Math.min(48000000,Math.max(2500000,Math.ceil(width*height*fps*0.26)))
  // Target 48 MiB across one window ahead and up to two behind, including
  // Opus. VBR bursts and keyframe boundaries can temporarily exceed the target.
  const windowSeconds=Math.min(10,48*1024**2*8/(3*(bitrate+96000)))
  return {bitrate,bitrateMode:'variable',latencyMode:'quality',windowSeconds}
}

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
            const codec=four(b,k+16).toUpperCase()
            track.codec=codec==='MJPG'?'jpeg':['DIV3','MP43'].includes(codec)?'msmpeg4v3':
              ['XVID','DIVX','DX50','FMP4','MP4V','M4S2'].includes(codec)?'mpeg4':null
            const width=word(b,k+4),height=word(b,k+8)
            check(!video && track.codec && width && height && width*height<=8294400 && len<=65576)
            track.width=width;track.height=height
            track.extra=b.slice(k+40,k+len)
            video=track
          }else if(track.kind==='auds'){
            track.channels=word(b,k)>>>16
            track.hz=word(b,k+4)
            track.mp3=(word(b,k)&65535)===85
            check((track.mp3 || (word(b,k)&65535)===1 && (word(b,k+12)>>>16)===16) &&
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
  check(start && video.count/fps<=604800 && fps>0 && fps<=120 && video.count && audio.length<=16)
  return {start,end,video,audio,fps,duration:video.count/fps}
}

// MPEG layer III chunks can contain several frames or split a frame in two.
function mp3Size(b,i,hz){
  const version=(b[i+1]>>3)&3,rate=(b[i+2]>>2)&3
  check(b[i]===255 && (b[i+1]&230)===226 && version!==1 && rate!==3)
  const bitrate=(version===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:
    [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[b[i+2]>>4]
  check(bitrate && hz===[44100,48000,32000][rate]/(version===3?1:version===2?2:4))
  return Math.floor((version===3?144000:72000)*bitrate/hz)+((b[i+2]>>1)&1)
}

function event(target,name,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const done=e=>{
      if(e.type==='updateend' && target.updating) return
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

export async function openAvi(session,entry,player,signal,{prefix=new Map(),onError,library,readRange,onCodec}={}){
  if(!globalThis.VideoEncoder || !globalThis.MediaSource)return null
  const blocks=new Map()
  let pendingPrefetch=0,run,url
  function fetchBlock(i,abort){
    if(blocks.has(i)) return blocks.get(i)
    if(blocks.size>=4){
      const oldest=blocks.keys().next().value
      if(oldest!==i) blocks.delete(oldest)
    }
    pendingPrefetch++
    const promise=(async()=>{
      if(readRange){
        const data=new Uint8Array(Math.min(part,entry.size-i*part))
        for(let at=0;at<data.length;at+=262144){
          abort.throwIfAborted()
          const length=Math.min(262144,data.length-at)
          const chunk=await readRange(i*part+at,length,abort)
          check(chunk.length===length)
          data.set(chunk,at)
        }
        return data
      }
      let data
      for await(const chunk of bufferedChunks(session,entry.id,i,{signal:abort},prefix,entry.size)){
        data=chunk;break
      }
      check(data instanceof Uint8Array && data.length===Math.min(part,entry.size-i*part))
      return data
    })().finally(()=>{ pendingPrefetch-- })
    promise.catch(()=>{ if(blocks.get(i)===promise) blocks.delete(i) })
    blocks.set(i,promise)
    return promise
  }
  async function bytes(offset,n,abort){
    check(n<=16777216 && offset+n<=entry.size)
    const result=new Uint8Array(n)
    for(let at=0;at<n;){
      abort.throwIfAborted()
      const i=Math.floor(offset/part)
      const data=await fetchBlock(i,abort)
      abort.throwIfAborted()
      for(let nextIdx=i+1;!readRange && nextIdx<=i+2 && nextIdx*part<entry.size && pendingPrefetch<2;nextIdx++){
        if(!blocks.has(nextIdx)) fetchBlock(nextIdx,signal)
      }
      check(data.length>offset%part)
      const chunk=data.subarray(offset%part,offset%part+n-at)
      result.set(chunk,at)
      at+=chunk.length;offset+=chunk.length
    }
    return result
  }
  const {start,end,video,audio,fps,duration}=inspect(await bytes(0,Math.min(part,entry.size),signal))
  onCodec?.(video.codec)
  check(end<=entry.size)
  const {windowSeconds,...encoding}=aviVideoProfile(video.width,video.height,fps)
  const mime='video/webm; codecs="vp8'+(audio.length?',opus':'')+'"'
  if(!MediaSource.isTypeSupported(mime))return null
  const {WebMOutputFormat,VideoSampleSource,AudioSampleSource,VideoSample,AudioSample,Output,NullTarget}=library || await import('./bunny.js')
  const needsDecoder=video.codec!=='jpeg'||audio.some(track=>track.mp3)
  const decoder=needsDecoder?(await import('./decoders.js')).decoder:null
  // Use only verified idx1 chunk addresses. Unindexed files restart at movi.
  async function checkpoint(time,track,abort){
    const zero={pos:start,frame:0,samples:0}
    const at=end+end%2
    if(time<4 || at+8>entry.size) return zero
    const head=await bytes(at,8,abort),size=word(head,4)
    if(four(head,0)!=='idx1'||!size||size%16||size>4*part||at+8+size>entry.size)return zero
    if(track?.mp3 && (!track.scale || !track.rate || track.scale/track.rate>0.15))return zero
    const items=await bytes(at+8,size,abort)
    let frame=0,samples=0,result=zero
    const base=word(items,8)===4?start-4:0
    for(let i=0;i<size && frame/fps<time-2;i+=16){
      const id=four(items,i),stream=Number(id.slice(0,2)),n=word(items,i+12)
      if(stream===video.index && /^\d\dd[bc]$/.test(id)){
        const pos=base+word(items,i+8)
        if((word(items,i+4)&16) && n && pos>=start && pos+n+8<=end)
          result={pos,frame,samples,id,n}
        frame++
      }else if(stream===track?.index && id.endsWith('wb')){
        samples+=track.mp3?Math.round(track.scale/track.rate*track.hz):n/(2*track.channels)
      }
    }
    if(!result.id || track && Math.abs(result.samples/track.hz-result.frame/fps)>1)return zero
    const h=await bytes(result.pos,8,abort)
    return four(h,0)===result.id && word(h,4)===result.n?result:zero
  }
  function stop(){
    run?.abort()
    if(url)URL.revokeObjectURL(url)
    url=null
  }
  function close(){
    stop();blocks.clear()
    signal.removeEventListener('abort',close)
  }
  signal.throwIfAborted()
  signal.addEventListener('abort',close,{once:true})
  async function pump(source,buffer,track,abort,time){
    const point=await checkpoint(time,track,abort)
    abort.throwIfAborted()
    const queue=[]
    let pending=0
    const push=data=>{
      pending+=data.length
      check(pending<=8*part)
      queue.push(data)
    }
    const output=new Output({format:new WebMOutputFormat({appendOnly:true,minimumClusterDuration:0.4,
      onEbmlHeader:push,onSegmentHeader:push,onCluster:push}),target:new NullTarget()})
    let submitted=0,encoded=0
    const frames=new VideoSampleSource({codec:'vp8',...encoding,keyFrameInterval:1,
      onEncodedPacket:()=>{encoded++}})
    async function addFrame(sample){
      try{
        abort.throwIfAborted()
        check(sample.codedWidth===video.width && sample.codedHeight===video.height)
        await frames.add(sample)
        submitted++
      }finally{sample.close()}
    }
    const sound=track && new AudioSampleSource({codec:'opus',bitrate:96000})
    output.addVideoTrack(frames,{frameRate:fps})
    if(sound)output.addAudioTrack(sound)
    let frame=point.frame,samples=point.samples,decoded=point.frame
    let videoDecoder,audioDecoder,tail=new Uint8Array()
    async function emitVideo(images){
      for(const {width,height,rgba} of images){
        abort.throwIfAborted()
        check(width*height<=8294400 && rgba.length===width*height*4)
        const sample=new VideoSample(rgba,{format:'RGBA',codedWidth:width,codedHeight:height,
          timestamp:decoded++/fps,duration:1/fps})
        await addFrame(sample)
      }
    }
    async function emitAudio(packets){
      for(const {channels,rate,pcm} of packets){
        abort.throwIfAborted()
        check(channels===track.channels && rate===track.hz && pcm.length%channels===0)
        const sample=new AudioSample({format:'f32',sampleRate:rate,numberOfChannels:channels,
          timestamp:samples/rate,data:pcm})
        try{await sound.add(sample)}finally{sample.close()}
        samples+=pcm.length/channels
      }
    }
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
      if(video.codec!=='jpeg') videoDecoder=await decoder(video.codec,video.extra,video.width,video.height)
      abort.throwIfAborted()
      if(track?.mp3) audioDecoder=await decoder('mp3')
      let packets=0
      for(let pos=point.pos;pos+8<=end;){
        check(++packets<=4000000)
        abort.throwIfAborted()
        const h=await bytes(pos,8,abort),id=four(h,0),n=word(h,4),i=Number(id.slice(0,2))
        check(pos+8+n<=end)
        if(id==='LIST' && n>=4){pos+=12;continue}
        if(i===video.index && /^\d\dd[bc]$/.test(id)){
          while(frame/fps>Math.max(time,player.currentTime)+windowSeconds){
            await new Promise(resolve=>setTimeout(resolve,150))
            abort.throwIfAborted()
          }
          if(sound) check(frame/fps<samples/track.hz+15)
          if(n && videoDecoder){
            const data=await bytes(pos+8,n,abort)
            abort.throwIfAborted()
            await emitVideo(videoDecoder.decode(data,frame/fps))
          }else if(n){
            const image=await createImageBitmap(new Blob([await bytes(pos+8,n,abort)],{type:'image/jpeg'}))
            try{
              check(image.width*image.height<=8294400)
              const sample=new VideoSample(image,{timestamp:frame/fps,duration:1/fps})
              await addFrame(sample)
            }finally{image.close()}
          }
          if(!n) decoded++
          frame++
        }else if(audioDecoder && i===track.index && id.endsWith('wb') && n){
          check(n<=part && samples/track.hz<frame/fps+15)
          const data=new Uint8Array(tail.length+n)
          data.set(tail)
          data.set(await bytes(pos+8,n,abort),tail.length)
          let offset=0
          while(data.length-offset>=4){
            abort.throwIfAborted()
            const length=mp3Size(data,offset,track.hz)
            if(offset+length>data.length)break
            await emitAudio(audioDecoder.decode(data.subarray(offset,offset+length),samples/track.hz))
            offset+=length
          }
          tail=data.slice(offset)
        }else if(sound && i===track.index && id.endsWith('wb') && n){
          check(n%(2*track.channels)===0 && samples/track.hz<frame/fps+15)
          const sample=new AudioSample({format:'s16',sampleRate:track.hz,numberOfChannels:track.channels,
            timestamp:samples/track.hz,data:await bytes(pos+8,n,abort)})
          try{await sound.add(sample)}finally{sample.close()}
          samples+=n/(2*track.channels)
        }
        pos=next(pos,n)
        await flush()
        abort.throwIfAborted()
        if(buffer.buffered.length && player.currentTime-buffer.buffered.start(0)>2*windowSeconds){
          buffer.remove(0,player.currentTime-windowSeconds)
          await event(buffer,'updateend',abort)
        }
      }
      check(frame>point.frame && !tail.length)
      abort.throwIfAborted()
      if(videoDecoder)await emitVideo(videoDecoder.decode(new Uint8Array(),frame/fps))
      if(audioDecoder)await emitAudio(audioDecoder.decode(new Uint8Array(),samples/track.hz))
      await output.finalize()
      check(submitted>0 && encoded===submitted)
      await flush()
      abort.throwIfAborted()
      source.endOfStream()
    }finally{
      videoDecoder?.close()
      audioDecoder?.close()
      if(output.state!=='finalized')await output.cancel()
    }
  }
  return {duration,audio,subtitles:[],close,offer:{
    video:'vp8',width:video.width,height:video.height,audio:audio.map(()=>'opus'),mode:'video'
  },async start(choice=0,sub=-1,time=0){
    signal.throwIfAborted()
    stop()
    run=new AbortController()
    const abort=run.signal,source=new MediaSource()
    url=URL.createObjectURL(source)
    const ready=event(source,'sourceopen',abort)
    player.src=url
    await ready
    abort.throwIfAborted()
    const buffer=source.addSourceBuffer(mime)
    source.duration=duration
    let generation
    const feed=position=>{
      generation?.abort()
      if(readRange && generation) blocks.clear()
      generation=new AbortController()
      const local=AbortSignal.any([abort,generation.signal])
      async function restart(){
        // WebKit forbids abort during a SourceBuffer.remove operation.
        // Leave the in-flight append or removal intact across a seek.
        if(buffer.updating) await event(buffer,'updateend',local)
        local.throwIfAborted()
        await pump(source,buffer,audio[choice],local,position)
      }
      restart().catch(err=>{if(!local.aborted)onError?.(err)})
    }
    const target=time>0 && time<duration?time:0
    if(target)player.currentTime=target
    let last=target
    player.addEventListener('seeking',()=>{
      const t=player.currentTime
      if(abort.aborted || t>=duration)return
      if(Math.abs(last-t)<0.05){last=-1;return}
      last=-1
      for(let i=0;i<buffer.buffered.length;i++)
        if(t>=buffer.buffered.start(i)&&t<buffer.buffered.end(i))return
      try{feed(t)}catch(error){onError?.(error)}
    },{signal:abort})
    feed(target)
  }}
}
