// The SDK frame relays opaque authenticated packets. Pairing stays in GUUU.
'use strict'
const vault='https://vault.invalid', appId='REPLACE_ME'
const id=location.hash.slice(1), ns='urn:x-cast:fr.guuu.media'
const pick=document.querySelector('#pick')
const notify=message=>parent.postMessage({id,message},vault)
let session,closed=false
function stop(){
  if(closed) return
  closed=true
  session?.endSession(true)
  notify({id,type:'ended'})
}
window.addEventListener('pagehide',stop)
window.addEventListener('message',async event=>{
  if(event.source!==parent || event.origin!==vault || event.data?.id!==id || closed) return
  const {message}=event.data
  if(message?.id!==id) return
  if(message.type==='close') return stop()
  if(!session || !['packet','hello'].includes(message.type)) return
  try{
    await session.sendMessage(ns,message)
    notify({id,type:'sent',n:message.n||0})
  }catch{stop()}
})
window.__onGCastApiAvailable=available=>{
  if(!available || !/^[0-9A-F]{8}$/i.test(appId) || !id || parent===window) return
  const context=cast.framework.CastContext.getInstance()
  context.setOptions({receiverApplicationId:appId,autoJoinPolicy:chrome.cast.AutoJoinPolicy.PAGE_SCOPED})
  pick.disabled=false
  document.querySelector('p').textContent='Choisissez votre téléviseur.'
  pick.onclick=async()=>{
    pick.disabled=true
    try{
      await context.requestSession()
      session=context.getCurrentSession()
      if(closed){session?.endSession(true);return}
      session.addMessageListener(ns,(_,raw)=>{
        const msg=typeof raw==='string'?JSON.parse(raw):raw
        if(msg?.id===id && !closed) notify(msg)
      })
      notify({id,type:'connected'})
    }catch{stop()}
  }
}
