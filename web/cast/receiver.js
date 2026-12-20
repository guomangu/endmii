import {openRemux} from './remux.js'
import * as library from './mediabunny.min.mjs'

const context=cast.framework.CastReceiverContext.getInstance()
const ns='urn:x-cast:fr.guuu.media',video=document.querySelector('video')
const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0))
const life=new AbortController()
let owner,id,privateKey,aes,size,player,watchdog,pending,seq=0,tail=Promise.resolve()
function reply(type,data={}){
  if(owner && !life.signal.aborted) context.sendCustomMessage(ns,owner,{id,type,...data})
}
function touch(){
  clearTimeout(watchdog)
  watchdog=setTimeout(stop,60000)
}
function stop(){
  if(life.signal.aborted) return
  life.abort()
  clearTimeout(watchdog)
  pending?.reject(new Error('Closed'))
  pending=null
  player?.close()
  video.pause()
  video.removeAttribute('src')
  video.load()
  aes=privateKey=null
  context.stop()
}
function fail(){reply('error');stop()}
video.onerror=fail
video.onended=()=>{reply('ended');stop()}
setInterval(()=>{if(player)reply('position',{time:video.currentTime,playing:!video.paused})},1000)
context.addEventListener(cast.framework.system.EventType.SENDER_DISCONNECTED,e=>{
  if(e.senderId===owner) stop()
})

// Serialize the two MSE tracks. One authenticated window at a time, even on seek.
function readRange(offset,length,signal){
  tail=tail.then(async()=>{
    signal.throwIfAborted()
    life.signal.throwIfAborted()
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(length)||length<1||
      length>262144||offset>size-length) throw Error()
    const n=++seq
    const {iv,bytes}=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Read timeout')),45000)
      pending={bytes:new Uint8Array(length+16),at:0,resolve,reject,timer}
      reply('read',{seq:n,offset,length})
    }).finally(()=>{clearTimeout(pending?.timer);pending=null})
    const additionalData=new TextEncoder().encode(JSON.stringify([id,n,offset,length,size]))
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData},aes,bytes)
    life.signal.throwIfAborted()
    return new Uint8Array(raw)
  })
  return tail
}
async function play(){
  player=await openRemux({}, {name:'film.mp4',size},video,life.signal,{readRange,library,onError:fail})
  life.signal.throwIfAborted()
  await player.start()
  await video.play()
}
async function receive({senderId,data:m}){
  if(life.signal.aborted) return
  if(!owner && m.type==='hello' && typeof m.id==='string' && m.id.length===36){
    owner=senderId
    id=m.id
    touch()
    const keys=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['wrapKey','unwrapKey'])
    if(life.signal.aborted) return
    privateKey=keys.privateKey
    reply('key',{key:await crypto.subtle.exportKey('jwk',keys.publicKey)})
    return
  }
  if(!owner || owner!==senderId || id!==m.id) return
  touch()
  switch(m.type){
    case 'begin':
      if(!privateKey || !Number.isSafeInteger(m.size) || m.size<1) throw Error()
      size=m.size
      aes=await crypto.subtle.unwrapKey('raw',decode(m.wrapped),privateKey,'RSA-OAEP','AES-GCM',false,['decrypt'])
      privateKey=null
      if(!life.signal.aborted) void play().catch(fail)
      break
    case 'chunk':{
      if(!pending || m.seq!==seq || pending.at!==m.offset) throw Error()
      const bytes=decode(m.data)
      pending.bytes.set(bytes,pending.at)
      pending.at+=bytes.length
      break
    }
    case 'end':
      if(!pending || m.seq!==seq || pending.at!==pending.bytes.length) throw Error()
      pending.resolve({iv:decode(m.iv),bytes:pending.bytes})
      break
    case 'pause':video.pause();break
    case 'play':if(player) await video.play();break
    case 'seek':if(player && Number.isFinite(m.time)) video.currentTime=Math.max(0,Math.min(player.duration,m.time));break
    case 'stop':stop();break
  }
}
let queue=Promise.resolve()
context.addCustomMessageListener(ns,event=>{queue=queue.then(()=>receive(event)).catch(fail)})
context.start({disableIdleTimeout:true,customNamespaces:{[ns]:cast.framework.system.MessageType.JSON}})
