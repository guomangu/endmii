// The isolated sender never receives a vault credential, media URL or plaintext.
export function installWebSender(controls,media,signal,report){
  const origin=document.querySelector('meta[name="guuu-cast-origin"]')?.content
  if(!origin || !isSecureContext || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) || origin===location.origin) return
  const open=document.createElement('button')
  open.textContent='Chromecast · lecture en streaming'
  open.onclick=()=>{
    if(signal.aborted || !confirm('Autoriser le téléviseur choisi à lire ce film ? '+origin+' relaie les blocs chiffrés. Gardez cette fenêtre ouverte au premier plan. Fermer ce panneau arrête les envois.')) return
    const id=crypto.randomUUID(), life=new AbortController()
    const frame=document.createElement('iframe')
    frame.title='Émetteur Google Cast'
    frame.allow='presentation'
    frame.src=origin+'/sender.html#'+id
    frame.referrerPolicy='no-referrer'
    frame.style.maxWidth='100%'
    let used=false, aes, busy=false, serial=0
    const send=(type,data={})=>frame.contentWindow?.postMessage({id,type,...data},origin)
    const stop=()=>{
      if(life.signal.aborted) return
      life.abort()
      aes=null
      send('stop')
      window.removeEventListener('message',receive)
      signal.removeEventListener('abort',stop)
      window.removeEventListener('pagehide',stop)
      setTimeout(()=>frame.remove(),250)
      open.disabled=false
    }
    async function receive(event){
      if(event.origin!==origin || event.source!==frame.contentWindow || event.data?.id!==id || life.signal.aborted) return
      const {type,key,offset,length,seq}=event.data
      if(type==='stop') return stop()
      if(type==='playing' && used){
        media.onPlaying?.()
        report('Lecture confirmée sur le Chromecast.')
        return
      }
      try{
        if(type==='key' && !used){
          used=true
          const receiver=await crypto.subtle.importKey('jwk',key,{name:'RSA-OAEP',hash:'SHA-256'},false,['wrapKey'])
          const fresh=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
          const wrapped=await crypto.subtle.wrapKey('raw',fresh,receiver,'RSA-OAEP')
          if(life.signal.aborted) return
          aes=fresh
          send('begin',{wrapped,size:media.size})
        }else if(type==='read' && aes && !busy && seq===serial+1){
          busy=true
          serial=seq
          const bytes=await media.readRange(offset,length,life.signal)
          life.signal.throwIfAborted()
          const iv=crypto.getRandomValues(new Uint8Array(12))
          const additionalData=new TextEncoder().encode(JSON.stringify([id,seq,offset,length,media.size]))
          const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},aes,bytes)
          if(!life.signal.aborted) send('range',{seq,iv,data})
          busy=false
        }
      }catch{if(!life.signal.aborted){stop();report('Lecture distante interrompue. Vérifiez le réseau et le coffre.')}}
    }
    window.addEventListener('message',receive)
    signal.addEventListener('abort',stop,{once:true})
    window.addEventListener('pagehide',stop,{once:true})
    controls.closest('dialog').addEventListener('close',stop,{once:true})
    open.disabled=true
    controls.append(frame)
  }
  controls.append(open)
}
