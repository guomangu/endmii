import {openRemux} from './remux.js'
import * as library from './mediabunny.min.mjs'
import {channel,pairingCode} from './cast-channel.js'
import {drawQR} from './qr.js'

const context=cast.framework.CastReceiverContext.getInstance()
const ns='urn:x-cast:fr.guuu.media',video=document.querySelector('video')
const panel=document.querySelector('main'),code=panel.querySelector('strong'),qr=panel.querySelector('canvas')
const life=new AbortController()
let sequenced=false,waiting=false,announced=false,container,owner,id,keys,size,player,watchdog,pending,seq=0,tail=Promise.resolve(),out=Promise.resolve()
function reply(type,data={}){
  if(!keys || life.signal.aborted) return
  out=out.then(async()=>{
    const packet=await keys.seal({type,...data})
    if(!life.signal.aborted) context.sendCustomMessage(ns,owner,packet)
  }).catch(stop)
}
function touch(delay=60000){
  clearTimeout(watchdog)
  watchdog=setTimeout(stop,delay)
}
function hide(){
  panel.hidden=true
  code.textContent=''
  qr.width=qr.height=0
}
function stop(){
  if(life.signal.aborted) return
  life.abort()
  hide()
  clearTimeout(watchdog)
  clearTimeout(pending?.timer)
  pending?.reject(new Error('Closed'))
  pending=null
  keys?.close()
  player?.close()
  video.pause()
  video.removeAttribute('src')
  video.load()
  context.stop()
}
function finish(type){
  if(owner && !life.signal.aborted){
    try{context.sendCustomMessage(ns,owner,{id,type})}catch{}
  }
  stop()
}
function fail(){finish('error')}
video.onerror=fail
video.onended=()=>finish('ended')
setInterval(()=>{if(player)reply('position',{time:video.currentTime,playing:!video.paused})},1000)
context.addEventListener(cast.framework.system.EventType.SENDER_DISCONNECTED,e=>{
  if(e.senderId===owner) stop()
})
function readRange(offset,length,signal){
  tail=tail.catch(()=>{}).then(async()=>{
    signal.throwIfAborted()
    life.signal.throwIfAborted()
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(length)||length<1||
      length>262144||offset>size-length) throw Error()
    if(seq>=0xffffffff) throw Error()
    const number=++seq
    const cancel=()=>{
      if(!pending || pending.at===length) return
      reply('cancel',{seq:number})
      pending.reject(signal.reason)
    }
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Read timeout')),45000)
      if(sequenced) signal.addEventListener('abort',cancel,{once:true})
      pending={number,bytes:new Uint8Array(length),at:0,resolve,reject,timer}
      reply('read',{seq:number,offset,length})
    }).finally(()=>{
      signal.removeEventListener('abort',cancel)
      clearTimeout(pending?.timer)
      pending=null
    })
  })
  return tail
}
async function play(){
  let codec=container
  try{
    player=await openRemux({}, {name:'film.'+container,size},video,life.signal,
      {readRange,library,cancelRanges:sequenced,onError:fail,onCodec:value=>{codec=value}})
    if(!player) throw Error()
  }catch{
    reply('unsupported',{codec})
    touch(5000)
    return
  }
  life.signal.throwIfAborted()
  if(sequenced){
    waiting=true
    reply('tracks',player.offer)
    return
  }
  await player.start()
  await video.play()
}
async function receive({senderId,data:packet}){
  if(life.signal.aborted) return
  if(!owner && packet.type==='hello' && /^[a-f0-9-]{36}$/.test(packet.id)){
    owner=senderId
    id=packet.id
    touch(180000)
    const secret=pairingCode()
    keys=await channel(id,secret,true)
    if(life.signal.aborted) return
    code.textContent=secret.toUpperCase().match(/.{4}/g).join(' ')
    drawQR(qr,'GUUU-TV:'+id+':'+secret)
    panel.hidden=false
    context.sendCustomMessage(ns,owner,{id,type:'pair'})
    return
  }
  if(!owner || owner!==senderId || id!==packet.id) return
  const m=await keys.open(packet)
  life.signal.throwIfAborted()
  touch()
  if(m instanceof Uint8Array){
    let bytes=m
    if(sequenced){
      if(m.length<=4) throw Error()
      const number=new DataView(m.buffer,m.byteOffset,4).getUint32(0)
      if(!number || number>seq) throw Error()
      if(number!==pending?.number) return
      bytes=m.subarray(4)
    }
    if(!pending || !bytes.length) throw Error()
    pending.bytes.set(bytes,pending.at)
    pending.at+=bytes.length
    if(pending.at===pending.bytes.length) pending.resolve(pending.bytes)
    return
  }
  switch(m.type){
    case 'begin':
      if(size || !Number.isSafeInteger(m.size) || m.size<1) throw Error()
      size=m.size
      hide()
      if(m.version===2){
        announced=true
        const containers=['mp4','mkv','webm']
        if(globalThis.VideoEncoder) containers.push('avi')
        sequenced=m.sequenced===true
        reply('ready',{version:2,containers,sequenced})
      }else{
        container='mp4'
        reply('ready')
        void play().catch(fail)
      }
      break
    case 'format':
      if(!announced || container || !['mp4','mkv','webm','avi'].includes(m.container)) throw Error()
      container=m.container
      void play().catch(fail)
      break
    case 'select':
      if(!waiting || !Number.isInteger(m.index) || m.index<0 || m.index>=Math.max(1,player.audio.length)) throw Error()
      waiting=false
      void player.start(m.index).then(()=>video.play()).catch(fail)
      break
    case 'pause':video.pause();break
    case 'play':if(player) void video.play().catch(fail);break
    case 'seek':if(player && Number.isFinite(m.time)) video.currentTime=Math.max(0,Math.min(player.duration,m.time));break
    case 'stop':stop();break
    case 'ping':reply('pong');break
    default:throw Error()
  }
}
let queue=Promise.resolve()
context.addCustomMessageListener(ns,event=>{queue=queue.then(()=>receive(event)).catch(fail)})
touch(180000)
context.start({disableIdleTimeout:true,customNamespaces:{[ns]:cast.framework.system.MessageType.JSON}})
