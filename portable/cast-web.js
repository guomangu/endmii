// Disabled until the operator configures a dedicated, trusted HTTPS origin.
export function installWebSender(controls,media,signal,report){
  const origin=document.querySelector('meta[name="guuu-cast-origin"]')?.content
  if(!origin || !isSecureContext || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) || origin===location.origin) return
  const open=document.createElement('button')
  open.textContent='Chromecast expérimental'
  open.onclick=()=>{
    if(!confirm('Autoriser le récepteur Cast choisi à déchiffrer ce MP4 ? Le service émetteur '+origin+' relaie les messages. La session dure 15 minutes au maximum. Fermer ce panneau demande l’arrêt sans effacer les copies déjà reçues.')) return
    const id=crypto.randomUUID()
    const frame=document.createElement('iframe')
    frame.title='Émetteur Google Cast'
    frame.src=origin+'/sender.html#'+id
    frame.referrerPolicy='no-referrer'
    frame.style.maxWidth='100%'
    let used=false, closed=false
    const send=(type,data={})=>frame.contentWindow?.postMessage({id,type,...data},origin)
    const stop=()=>{
      if(closed) return
      closed=true
      clearTimeout(timer)
      send('stop')
      window.removeEventListener('message',receive)
      signal.removeEventListener('abort',stop)
      setTimeout(()=>frame.remove(),250)
      open.disabled=false
    }
    const timer=setTimeout(stop,900000)
    async function receive(event){
      if(event.origin!==origin || event.source!==frame.contentWindow || event.data?.id!==id || closed) return
      const {type,key}=event.data
      if(type==='stop') return stop()
      if(type!=='key' || used) return
      used=true
      try{
        const receiver=await crypto.subtle.importKey('jwk',key,{name:'RSA-OAEP',hash:'SHA-256'},false,['wrapKey'])
        const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt'])
        const wrapped=await crypto.subtle.wrapKey('raw',aes,receiver,'RSA-OAEP')
        const iv=crypto.getRandomValues(new Uint8Array(12))
        const blob=await media.read()
        if(closed || blob.size!==media.size) throw Error()
        const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,await blob.arrayBuffer())
        if(!closed) send('media',{iv,wrapped,data})
      }catch{stop();report('Lecture ou chiffrement du média impossible.')}
    }
    window.addEventListener('message',receive)
    signal.addEventListener('abort',stop,{once:true})
    controls.closest('dialog').addEventListener('close',stop,{once:true})
    open.disabled=true
    controls.append(frame)
  }
  controls.append(open)
}
