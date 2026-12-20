'use strict'
const context=cast.framework.CastReceiverContext.getInstance()
const ns='urn:x-cast:fr.guuu.media', video=document.querySelector('video')
const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0))
let owner,id,privateKey,aes,iv,buffer,offset=0,url,closed=false
function reply(type,data={}){
  if(owner && !closed) context.sendCustomMessage(ns,owner,{id,type,...data})
}
function stop(){
  if(closed) return
  closed=true
  video.pause()
  video.removeAttribute('src')
  video.load()
  if(url) URL.revokeObjectURL(url)
  buffer=aes=privateKey=null
  context.stop()
}
function fail(){reply('error');stop()}
video.onerror=fail
video.onended=stop
setInterval(()=>{if(url)reply('position',{time:video.currentTime,playing:!video.paused})},1000)
context.addEventListener(cast.framework.system.EventType.SENDER_DISCONNECTED,e=>{
  if(e.senderId===owner) stop()
})
async function receive({senderId,data:m}){
  if(closed) return
  if(!owner && m.type==='hello' && typeof m.id==='string' && m.id.length===36){
    owner=senderId
    id=m.id
    setTimeout(stop,900000)
    const keys=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['wrapKey','unwrapKey'])
    if(closed) return
    privateKey=keys.privateKey
    reply('key',{key:await crypto.subtle.exportKey('jwk',keys.publicKey)})
    return
  }
  if(!owner || owner!==senderId || id!==m.id) return
  switch(m.type){
    case 'begin':
      if(!privateKey || !Number.isInteger(m.size) || m.size<=16 || m.size>16*1024**2+16) throw Error()
      iv=decode(m.iv)
      aes=await crypto.subtle.unwrapKey('raw',decode(m.wrapped),privateKey,'RSA-OAEP','AES-GCM',false,['decrypt'])
      privateKey=null
      if(!closed) buffer=new Uint8Array(m.size)
      break
    case 'chunk':{
      if(offset!==m.offset) throw Error()
      const bytes=decode(m.data)
      buffer.set(bytes,offset)
      offset+=bytes.length
      break
    }
    case 'end':{
      if(offset!==buffer.length) throw Error()
      const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv},aes,buffer)
      buffer=aes=null
      if(closed) return
      url=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}))
      video.src=url
      await video.play()
      break
    }
    case 'pause':video.pause();break
    case 'play':await video.play();break
    case 'seek':if(url && Number.isFinite(m.time)) video.currentTime=Math.max(0,m.time);break
    case 'stop':stop();break
  }
}
let queue=Promise.resolve()
context.addCustomMessageListener(ns,event=>{queue=queue.then(()=>receive(event)).catch(fail)})
context.start({customNamespaces:{[ns]:cast.framework.system.MessageType.JSON}})
