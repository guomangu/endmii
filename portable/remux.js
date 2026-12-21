// Local transmuxing with optional audio conversion. Never expose a bucket URL to a decoder.
const PART=4*1024**2
function check(value){if(!value) throw new Error('Format non pris en charge.')}
// WebKitGTK may repeat the timestamp and duration of an entire PCM batch
// on every Opus packet. Count the encoded samples instead (RFC 6716 §3).
export function opusClock(){
  let origin, samples=0
  return packet=>{
    const data=packet.data
    check(data.length)
    const config=data[0]>>3, code=data[0]&3
    const frames=code===0?1:code===3?(data[1]&63):2
    const perFrame=config<12 ? [480,960,1920,2880][config%4] :
      config<16 ? [480,960][config%2] : [120,240,480,960][config%4]
    const count=frames*perFrame
    check(count>0 && count<=5760)
    // Keep the first presentation time including codec delay and seek offset.
    origin??=packet.timestamp
    packet.timestamp=origin+samples/48000
    packet.duration=count/48000
    samples+=count
  }
}
// Keep the next two authenticated reads in flight while the demuxer consumes
// the current block. Speculative reads never delay metadata or feed subtitles.
export function createBlockReader(session,entry,signal,prefix=new Map(),scan=()=>{}){
  const cache=new Map(),used=new Map()
  let pending=0,closed=false
  const active=()=>{signal.throwIfAborted();check(!closed && !session.locked)}
  function load(i){
    const result=(async()=>{
      let data=prefix.get(i)
      if(data) prefix.delete(i)
      else for await(const bytes of session.chunks(entry.id,i,{signal})){data=bytes;break}
      active()
      check(data instanceof Uint8Array && data.length===Math.min(PART,entry.size-i*PART))
      return data
    })()
    cache.set(i,result)
    if(cache.size>6){
      const oldest=cache.keys().next().value
      cache.delete(oldest)
      used.delete(oldest)
    }
    result.catch(()=>{if(cache.get(i)===result) cache.delete(i)})
    return result
  }
  async function block(i){
    active()
    check(Number.isSafeInteger(i) && i>=0 && i*PART<entry.size)
    const result=cache.get(i) || load(i)
    cache.delete(i)
    cache.set(i,result)
    for(let n=i+1;n<=i+2 && n*PART<entry.size && pending<2;n++){
      if(cache.has(n)) continue
      pending++
      const release=()=>{pending--}
      load(n).then(release,release)
    }
    const data=await result
    active()
    if(used.get(i)!==data){
      if(cache.get(i)===result) used.set(i,data)
      scan(data,i)
    }
    return data
  }
  block.cache=cache
  block.rescan=()=>{for(const i of [...used.keys()].sort((a,b)=>a-b)) scan(used.get(i),i)}
  block.clear=()=>{closed=true;cache.clear();used.clear()}
  signal.addEventListener('abort',block.clear,{once:true})
  return block
}

export async function openRemux(session,entry,player,signal,options={}){
  if(/\.avi$/i.test(entry.name)) return (await import('./avi.js')).openAvi(session,entry,player,signal,options)
  const remote=typeof options.readRange==='function'
  check((remote || /\.mkv$/i.test(entry.name)) && globalThis.MediaSource && Number.isSafeInteger(entry.size) && entry.size>0)
  const {prefix=new Map(),onError=()=>{}}=options
  const {CustomSource,Input,MATROSKA,WEBM,MP4,EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource,
    Output,Mp4OutputFormat,NullTarget,AudioSample,AudioSampleSource}=options.library || await import('./bunny.js')
  const life=new AbortController()
  let input,run,url,duration,captionsReader,feedSignal
  const active=()=>{life.signal.throwIfAborted();signal?.throwIfAborted();check(!session.locked)}
  const block=createBlockReader(session,entry,life.signal,prefix,(data,i)=>captionsReader?.scan(data,i))
  async function read(start,end){
    active()
    check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end<=entry.size&&
      start<end&&end-start<=4*PART)
    const requestSignal=feedSignal||life.signal
    const data=new Uint8Array(end-start)
    for(let n=start;n<end;){
      if(remote){
        const length=Math.min(256*1024,end-n)
        const bytes=await options.readRange(n,length,requestSignal)
        active()
        check(bytes.byteLength===length)
        data.set(bytes,n-start)
        n+=length
        continue
      }
      const offset=n%PART
      const bytes=await block(Math.floor(n/PART))
      const length=Math.min(bytes.length-offset,end-n)
      data.set(bytes.subarray(offset,offset+length),n-start)
      n+=length
    }
    return data
  }
  function stop(){
    run?.abort()
    run=null
    if(url) URL.revokeObjectURL(url)
    url=null
  }
  function close(){
    if(life.signal.aborted) return
    life.abort()
    stop()
    captionsReader?.close()
    input?.dispose()
    block.clear()
    session.signal?.removeEventListener('abort',close)
    signal?.removeEventListener('abort',close)
  }
  signal?.addEventListener('abort',close,{once:true})
  session.signal?.addEventListener('abort',close,{once:true})
  async function describe(track,kind){
    const codec=await track.getCodec()
    options.onCodec?.(codec)
    // Decode unsupported cinema audio locally. Probe the actual encoder
    // and MSE combination before exposing a selectable language.
    if(kind==='audio' && ['dts','ac3','eac3','mp3'].includes(codec) && globalThis.AudioEncoder){
      for(const [target,parameter] of [['opus','opus'],['aac','mp4a.40.2']]){
        const mime='audio/mp4; codecs="'+parameter+'"'
        if(!MediaSource.isTypeSupported(mime)) continue
        const options={codec:parameter,numberOfChannels:2,sampleRate:48000,bitrate:128000}
        const support=await AudioEncoder.isConfigSupported(options).catch(()=>null)
        if(support?.supported) return {track,kind,mime,codec:target,convert:codec==='dts'?'dca':codec}
      }
    }
    const parameter=await track.getCodecParameterString()
    const mime=kind+'/mp4; codecs="'+parameter+'"'
    const format=new Mp4OutputFormat()
    if(!codec || !format.getSupportedCodecs().includes(codec) || !MediaSource.isTypeSupported(mime)) return null
    const decoderConfig=await track.getDecoderConfig()
    if(!decoderConfig) return null
    if(remote && kind==='video' && globalThis.cast?.framework?.CastReceiverContext){
      const ctx=cast.framework.CastReceiverContext.getInstance()
      if(ctx.canDisplayType && !ctx.canDisplayType('video/mp4',parameter,
        decoderConfig.codedWidth,decoderConfig.codedHeight)) return null
    }
    return {track,kind,codec,mime,decoderConfig}
  }
  try{
    active()
    input=new Input({formats:[/\.mp4$/i.test(entry.name)?MP4:entry.name.endsWith('.webm')?WEBM:MATROSKA],source:new CustomSource({
      getSize:()=>entry.size,read,maxCacheSize:2*PART,prefetchProfile:'fileSystem'
    })})
    const [videoTrack]=await input.getVideoTracks()
    check(videoTrack)
    const video=await describe(videoTrack,'video')
    check(video)
    duration=await input.getDurationFromMetadata()
    check(Number.isFinite(duration)&&duration>0)
    const tracks=[],audio=[]
    const candidates=await input.getAudioTracks()
    check(candidates.length<=64)
    for(const track of candidates){
      const info=await describe(track,'audio').catch(()=>null)
      if(!info) continue
      tracks.push(info)
      const lang=language(await track.getLanguageCode())
      audio.push({language:lang,label:await track.getName()||'Piste '+tracks.length,enabled:(await track.getDisposition()).default})
    }
    check(!candidates.length||tracks.length)
    active()
    async function pump(info,buffer,time,cancel){
      const {track,kind,codec,decoderConfig,convert}=info
      const sink=new EncodedPacketSink(track)
      const first=time>0 ? await sink.getKeyPacket(time) : null
      cancel.throwIfAborted()
      let pending=[],size=0,fragmentBytes=0,packets=0,fragmentStart
      const boundaries=[]
      const push=bytes=>{size+=bytes.length;check(size<=8*PART);pending.push(bytes)}
      const format=new Mp4OutputFormat({fastStart:'fragmented',minimumFragmentDuration:1,
        onFtyp:push,onMoov:push,onMoof:(bytes,offset,start)=>{
          push(bytes)
          fragmentStart=start
        },onMdat:bytes=>{
          push(bytes)
          fragmentBytes=0
          packets=0
        }})
      const output=new Output({format,target:new NullTarget()})
      const source=kind==='video'?new EncodedVideoPacketSource(codec):
        convert?new AudioSampleSource({codec,bitrate:128000,onEncodedPacket:codec==='opus'?opusClock():undefined,transform:{sampleRate:48000,numberOfChannels:2}})
          :new EncodedAudioPacketSource(codec)
      if(kind==='video') output.addVideoTrack(source)
      else output.addAudioTrack(source)
      await output.start()
      const append=async(timestamp)=>{
        if(!size) return
        const data=new Uint8Array(size)
        let offset=0
        for(const bytes of pending){data.set(bytes,offset);offset+=bytes.length}
        pending=[];size=0
        cancel.throwIfAborted()
        // MSE may extend a removal up to the following random access
        // point. Never cut inside the GOP containing the current frame.
        const trim=async keep=>{
          const cutoff=boundaries.findLast(start=>start<=player.currentTime-keep)
          if(!cutoff || !buffer.buffered.length || buffer.buffered.start(0)>=cutoff-0.001) return false
          await change(buffer,cancel,()=>buffer.remove(0,cutoff-0.001))
          return true
        }
        if(player.currentTime>45 && buffer.buffered.length && buffer.buffered.start(0)<player.currentTime-45)
          await trim(30)
        try{
          await change(buffer,cancel,()=>buffer.appendBuffer(data))
        }catch(error){
          // A full WebKit buffer can reject an append synchronously. Retry
          // only the rejected fragment, never replay the entire stream.
          if(error.name!=='QuotaExceededError' || !await trim(5)) throw error
          await change(buffer,cancel,()=>buffer.appendBuffer(data))
        }
        if(Number.isFinite(fragmentStart)){
          boundaries.push(fragmentStart)
          if(boundaries.length>96) boundaries.shift()
        }
        // The muxer may retain a complete GOP until the *next* keyframe.
        // Throttling incoming packets can strand playback at the previous
        // fragment boundary. Apply backpressure only to committed media.
        if(timestamp!==undefined){
          while(timestamp>Math.max(time,player.currentTime)+25){
            cancel.throwIfAborted()
            const ranges=buffer.buffered, position=Math.max(time,player.currentTime)
            let ahead=false
            for(let i=0;i<ranges.length;i++){
              if(ranges.start(i)<=position+0.1 && ranges.end(i)>position+25) ahead=true
            }
            if(!ahead) break
            await new Promise(resolve=>setTimeout(resolve,200))
          }
          cancel.throwIfAborted()
        }
      }
      let initial=true,complete=false,decoder,emitted=false
      try{
        if(convert){
          const module=await import('./decoders.js')
          cancel.throwIfAborted()
          decoder=await module.decoder(convert)
          cancel.throwIfAborted()
        }
        for await(const packet of sink.packets(first||undefined)){
          cancel.throwIfAborted()
          // Bound the bytes and packet objects held before a fragment is
          // emitted, even if a damaged track never supplies another keyframe.
          const length=packet.data.byteLength
          check(fragmentBytes+length<=8*PART && packets<65536)
          if(convert){
            check(packet.data.byteLength<=1024**2)
            const frames=decoder.decode(packet.data,packet.timestamp)
            check(Array.isArray(frames)&&frames.length<=64)
            for(const {time,channels,rate,pcm} of frames){
              cancel.throwIfAborted()
              check(pcm instanceof Float32Array && pcm.length>0 && pcm.length<=1024**2 &&
                Number.isInteger(channels) && channels>0 && channels<=8 && pcm.length%channels===0 &&
                Number.isInteger(rate) && rate>=8000 && rate<=192000 && Number.isFinite(time))
              const sample=new AudioSample({format:'f32',numberOfChannels:channels,sampleRate:rate,
                data:pcm,timestamp:time})
              try{await source.add(sample);emitted=true}finally{sample.close()}
            }
          }else await source.add(packet,initial?{decoderConfig}:undefined)
          fragmentBytes+=length
          packets++
          initial=false
          await append(packet.timestamp)
        }
        check(!initial && (!convert || emitted))
        await output.finalize()
        complete=true
        await append()
      }finally{
        decoder?.close()
        if(!complete) await output.cancel().catch(()=>{})
      }
    }
    async function start(index=0,subtitle=-1,time=0){
      active()
      check(!tracks.length || !!tracks[index])
      check(Number.isFinite(time)&&time>=0)
      stop()
      const controller=run=new AbortController()
      const media=new MediaSource()
      url=URL.createObjectURL(media)
      const local=controller.signal
      const fail=()=>{
        if(!local.aborted){controller.abort();onError(new Error('Lecture MKV impossible.'))}
      }
      media.addEventListener('sourceopen',()=>{
        if(local.aborted) return
        try{
          media.duration=duration
          const streams=[video,tracks[index]].filter(Boolean).map(info=>({info,buffer:media.addSourceBuffer(info.mime)}))
          let generation, feedStart
          function covered(t){
            // After a restart, other islands may belong to a previous feed.
            // Reuse only a continuous range anchored at this feed's position.
            if(t<feedStart) return false
            return streams.every(({buffer})=>{
              const ranges=buffer.buffered
              for(let i=0;i<ranges.length;i++){
                if(ranges.start(i)<=Math.min(t,feedStart+0.1) &&
                  ranges.end(i)>=Math.min(duration,t+1)) return true
              }
              return false
            })
          }
          function feed(position){
            feedStart=position
            generation?.abort()
            generation=new AbortController()
            const cancel=AbortSignal.any([local,generation.signal])
            if(options.cancelRanges) feedSignal=cancel
            // A seek may overlap remove(). Let the outstanding operation
            // finish before handing each buffer to the latest generation.
            Promise.all(streams.map(async({info,buffer})=>{
              if(buffer.updating) await change(buffer,cancel)
              cancel.throwIfAborted()
              await pump(info,buffer,position,cancel)
            })).then(()=>{
              if(!cancel.aborted && media.readyState==='open') media.endOfStream()
            }).catch(()=>{if(!cancel.aborted) fail()})
          }
          const target=time<duration ? time : 0
          if(target) player.currentTime=target
          let last=target
          player.addEventListener('seeking',()=>{
            if(local.aborted || player.currentTime>=duration) return
            const t=player.currentTime
            if(Math.abs(last-t)<0.05){last=-1;return}
            last=-1
            try{if(!covered(t)) feed(t)}catch{fail()}
          },{signal:local})
          feed(target)
        }catch{fail()}
      },{once:true,signal:local})
      player.src=url
    }
    if(remote){
      const preferred=tracks.findIndex(info=>!info.convert)
      if(preferred>0){
        tracks.unshift(...tracks.splice(preferred,1))
        audio.unshift(...audio.splice(preferred,1))
      }
      return {audio,subtitles:[],duration,start,close,offer:{
        video:video.codec,width:video.decoderConfig.codedWidth,height:video.decoderConfig.codedHeight,
        audio:tracks.map(t=>t.codec),mode:tracks[0]?.convert?'audio':'remux'
      }}
    }
    const {createPgs}=await import('./pgs.js')
    active()
    captionsReader=captions(player,duration,createPgs,life.signal)
    const subtitles=captionsReader.init(await block(0))
    block.rescan()
    active()
    return {audio,subtitles,duration,start,close}
  }catch(error){close();throw error}
}

function change(buffer,signal,apply){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const done=event=>{
      // A queued updateend can arrive after a new operation has started.
      if(event.type==='updateend' && buffer.updating) return
      buffer.removeEventListener('updateend',done)
      buffer.removeEventListener('error',done)
      signal.removeEventListener('abort',done)
      if(event.type==='updateend') resolve()
      else reject(event.cause || new Error('Lecture interrompue.'))
    }
    buffer.addEventListener('updateend',done)
    buffer.addEventListener('error',done)
    signal.addEventListener('abort',done)
    try{apply?.()}catch(cause){done({type:'error',cause})}
  })
}

function language(code){
  const value=String(code||'').toLowerCase()
  if(!/^[a-z]{2,3}(-[a-z0-9]+)*$/.test(value) || value==='und') return ''
  try{return new Intl.Locale(value).toString()}catch{return value}
}

// Passive Matroska text extraction: only inspect blocks the playback reader
// has already authenticated. Never fetch an attachment or execute styling.
function captions(player,duration,createPgs,signal){
  let graphics=0
  const tracks=new Map(),seen=new Set()
  let scale=0.001,total=0,previous,previousIndex=-1
  function vint(bytes,p,id=false){
    const first=bytes[p]
    check(first)
    const length=8-Math.floor(Math.log2(first))
    check(length<=(id?4:8) && p+length<=bytes.length)
    let n=id?first:first & (255>>length)
    for(let i=1;i<length;i++) n=n*256+bytes[p+i]
    return [n,p+length]
  }
  function* children(bytes,start=0,end=bytes.length){
    let count=0
    for(let p=start;p<end && p<bytes.length && ++count<=30000;){
      const [id,q]=vint(bytes,p,true),[size,r]=vint(bytes,q)
      check(r+size<=end)
      if(r+size>bytes.length) break
      yield [id,bytes.subarray(r,r+size)]
      p=r+size
    }
  }
  const uint=bytes=>{
    check(bytes?.length>0 && bytes.length<=6)
    return bytes.reduce((v,b)=>v*256+b,0)
  }
  const text=bytes=>new TextDecoder().decode(bytes?.subarray(0,4096)||new Uint8Array())
  function init(bytes){
    for(const [id,body] of children(bytes,0,Infinity)){
      if(id===0x1549a966){
        const clock=new Map(children(body)).get(0x2ad7b1)
        if(clock) scale=uint(clock)/1e9
      }
      if(id!==0x1654ae6b) continue
      for(const [key,data] of children(body)){
        if(key!==0xae || tracks.size>=16) continue
        const fields=new Map(children(data))
        const codec=text(fields.get(0x86))
        const pgs=codec==='S_HDMV/PGS'
        if(fields.has(0x6d80) || (pgs ? ++graphics>4 : !['S_TEXT/UTF8','S_TEXT/ASS','S_TEXT/SSA'].includes(codec))) continue
        const number=uint(fields.get(0xd7))
        const lang=language(text(fields.get(0x22b59d)||fields.get(0x22b59c)))
        const label=text(fields.get(0x536e)).slice(0,100)||'Sous-titres '+(tracks.size+1)
        const track=player.addTextTrack('subtitles',label,lang)
        const renderer=pgs?createPgs(player,player.parentElement,signal,track):null
        tracks.set(number,{track,lang,label,codec,cues:[],renderer})
      }
      break
    }
  }
  function scan(bytes){
    if(!tracks.size || total>=2*1024**2) return
    let clusters=0
    for(let p=0;p<bytes.length-5 && clusters<128;){
      p=bytes.indexOf(31,p)
      if(p<0) break
      if(bytes[p+1]!==67 || bytes[p+2]!==182 || bytes[p+3]!==117){p++;continue}
      clusters++
      try{
        const [size,body]=vint(bytes,p+4)
        let base
        for(const [id,data] of children(bytes,body,body+size)){
          if(id===0xe7) base=uint(data)
          if((id!==0xa0 && id!==0xa3) || base===undefined || data.length>2*1024**2) continue
          const group=id===0xa0?new Map(children(data)):null
          const block=group?group.get(0xa1):data
          if(!block?.length) continue
          const [number,start]=vint(block,0),item=tracks.get(number)
          if(!item || start+3>=block.length || (block[start+2]&6)) continue
          const offset=(block[start]<<24>>16)|block[start+1]
          const time=(base+offset)*scale
          if(time<0 || time>=duration) continue
          const end=group?.has(0x9b)?time+uint(group.get(0x9b))*scale:undefined
          if(item.renderer){
            item.renderer.push(block.subarray(start+3),time,end)
            continue
          }
          if(end===undefined || data.length>65536) continue
          const key=number+':'+time
          if(time<0 || time>=duration || end<=time || seen.has(key)) continue
          let value=text(block.subarray(start+3))
          if(item.codec!=='S_TEXT/UTF8') value=value.split(',').slice(8).join(',').replace(/\{[^}]*\}/g,'').replace(/\\N/g,'\n')
          value=value.replace(/<[^>]*>/g,'').trim()
          if(!value) continue
          const cue=new VTTCue(time,Math.min(end,duration),value)
          item.track.addCue(cue)
          item.cues.push(cue)
          seen.add(key)
          total+=value.length
          if(seen.size>=20000 || total>=2*1024**2){total=Infinity;return}
        }
        p=body+size
      }catch{p++}
    }
  }
  return {
    init(bytes){
      try{
        for(const [id,data] of children(bytes,0,Infinity)){
          if(id===0x1a45dfa3){
            const [,after]=vint(bytes,4)
            const segment=after+data.length
            const [type,q]=vint(bytes,segment,true)
            if(type===0x18538067) init(bytes.subarray(vint(bytes,q)[1]))
            break
          }
        }
      }catch{}
      return [...tracks.values()].map(({label,lang})=>({label,language:lang}))
    },
    scan(bytes,index){
      if(!tracks.size || total>=2*1024**2) return
      if(previous && previousIndex+1===index){
        // Revisit a cluster split across two consecutive authenticated blocks.
        const window=new Uint8Array(previous.length+bytes.length)
        window.set(previous)
        window.set(bytes,previous.length)
        scan(window)
      }else scan(bytes)
      previous=bytes
      previousIndex=index
    },
    close(){
      previous=null
      for(const {track,cues,renderer} of tracks.values()){
        renderer?.close()
        track.mode='disabled'
        for(const cue of cues) if(cue.track===track) track.removeCue(cue)
      }
      tracks.clear()
    }
  }
}
