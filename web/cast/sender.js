'use strict'
const vault='https://vault.invalid', appId='REPLACE_ME'
const id=location.hash.slice(1), ns='urn:x-cast:fr.guuu.media'
const pick=document.querySelector('#pick')
const statusText=text=>document.querySelector('p').textContent=text
const notify=(type,key)=>parent.postMessage({id,type,key},vault)
const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))
let session,closed=false,sending=false,last
async function send(type,data={}){
  if(closed) throw Error()
  await session.sendMessage(ns,{id,type,...data})
}
function stop(){
  if(closed) return
  closed=true
  session?.endSession(true)
  notify('stop')
}
function fail(){statusText('Connexion perdue ou média refusé.');stop()}
window.addEventListener('pagehide',stop)
window.addEventListener('message',async event=>{
  if(event.source!==parent || event.origin!==vault || event.data?.id!==id) return
  const {type,iv,wrapped,data}=event.data
  if(type==='stop') return stop()
  if(type!=='media' || sending || closed) return
  sending=true
  try{
    statusText('Chargement…')
    await send('begin',{iv:encode(iv),wrapped:encode(wrapped),size:data.byteLength})
    for(let offset=0;offset<data.byteLength;offset+=24576){
      await send('chunk',{offset,data:encode(data.slice(offset,offset+24576))})
    }
    await send('end')
  }catch{fail()}
})
window.__onGCastApiAvailable=available=>{
  if(!available || !/^[0-9A-F]{8}$/i.test(appId) || !id || parent===window) return
  const context=cast.framework.CastContext.getInstance()
  context.setOptions({receiverApplicationId:appId,autoJoinPolicy:chrome.cast.AutoJoinPolicy.PAGE_SCOPED})
  pick.disabled=false
  statusText('Choisissez votre téléviseur.')
  pick.onclick=async()=>{
    pick.disabled=true
    try{
      await context.requestSession()
      session=context.getCurrentSession()
      if(closed){session?.endSession(true);return}
      statusText('Appareil sélectionné. Connexion…')
      document.querySelector('div').hidden=false
      session.addMessageListener(ns,(_,raw)=>{
        const msg=typeof raw==='string'?JSON.parse(raw):raw
        if(msg.id!==id || closed) return
        if(msg.type==='key') notify('key',msg.key)
        if(msg.type==='error') fail()
        if(msg.type==='position'){
          const t=msg.time
          statusText(msg.playing && t>last && t-last<5?'Lecture confirmée · '+Math.floor(t)+' s':'Position · '+Math.floor(t)+' s')
          last=t
        }
      })
      await send('hello')
    }catch{statusText('Sélection annulée ou indisponible.');pick.disabled=false}
  }
}
for(const button of document.querySelectorAll('[data-action]')){
  button.onclick=()=>button.dataset.action==='stop'?stop():send(button.dataset.action,{time:document.querySelector('input').valueAsNumber||0}).catch(fail)
}
