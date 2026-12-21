import {castContainer} from './cast-range.js'
import {scanTV} from './cast-camera.js'
import {channel} from './cast-channel.js'

function button(label,action){
  const node=document.createElement('button')
  node.type='button'
  node.textContent=label
  node.onclick=action
  return node
}

function webLink(origin,id,box,receive,signal){
  const frame=document.createElement('iframe')
  frame.title='Sélecteur Google Cast'
  frame.allow='presentation'
  frame.referrerPolicy='no-referrer'
  frame.src=origin+'/sender.html#'+id
  frame.style.maxWidth='100%'
  let ack
  window.addEventListener('message',event=>{
    if(event.source!==frame.contentWindow || event.origin!==origin || event.data?.id!==id) return
    const m=event.data.message
    if(m?.id!==id) return
    if(m.type==='sent'){
      if(ack?.n===m.n) ack.resolve()
      return
    }
    if(m.type==='connected') frame.hidden=true
    receive(m)
  },{signal})
  box.append(frame)
  const post=message=>frame.contentWindow?.postMessage({id,message},origin)
  return {
    async send(message){
      let timer
      try{
        await new Promise((resolve,reject)=>{
          timer=setTimeout(()=>reject(Error('Cast timeout')),15000)
          ack={n:message.n||0,resolve,reject}
          post(message)
        })
      }finally{clearTimeout(timer);ack=null}
    },
    close(){
      ack?.reject(Error('Closed'))
      post({id,type:'close'})
      setTimeout(()=>frame.remove(),250)
    }
  }
}

function nativeLink(route,id,receive){
  const handler=(session,message)=>{
    if(session===id && message?.id===id) receive(message)
  }
  window.guuuSecureMessage=handler
  const call=(op,args={})=>window.guuuCast(op,{id,...args})
  return {
    async connect(){
      await call('secure-open',{route})
      if(window.guuuSecureMessage!==handler) return call('secure-close')
      receive({type:'connected',id})
    },
    send:message=>call('secure-send',{message}),
    close(){
      if(window.guuuSecureMessage===handler) window.guuuSecureMessage=null
      void call('secure-close').catch(()=>{})
    }
  }
}

function pairing(box,id,signal,submit,report){
  const label=document.createElement('label')
  label.textContent='Code secret affiché sur la TV (8 groupes de 4)'
  const input=document.createElement('input')
  input.type='password'
  input.autocomplete='off'
  input.maxLength=48
  input.placeholder='XXXX XXXX …'
  input.setAttribute('data-tv-code','')
  label.append(input)
  const camera=new AbortController()
  signal.addEventListener('abort',()=>camera.abort(),{once:true})
  const validate=()=>{
    const code=input.value.toLowerCase().replace(/[\s-]/g,'')
    if(!/^[a-f0-9]{32}$/.test(code)) return report('Saisissez les 32 caractères du téléviseur.')
    input.value=''
    camera.abort()
    submit(code)
  }
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();validate()}}
  box.replaceChildren(label,button('Associer et diffuser',validate))
  if(globalThis.BarcodeDetector && navigator.mediaDevices){
    const scan=button('Scanner le QR de la TV',async event=>{
      scan.disabled=true
      try{
        const code=await scanTV(event,box,id,camera.signal)
        if(code && !camera.signal.aborted){
          input.value=code
          validate()
        }
      }catch{if(!camera.signal.aborted) report('Caméra indisponible. Saisissez le code de la TV.')}
      finally{scan.disabled=false}
    })
    box.append(scan)
  }
}

let activeStop
export function startSecureCast(controls,media,signal,report,{origin,route,done}){
  if(signal.aborted || activeStop) return false
  if(!globalThis.crypto?.subtle || !crypto.randomUUID){
    report('Chiffrement indisponible. Diffusion refusée.')
    return false
  }
  const life=new AbortController(),id=crypto.randomUUID()
  const box=document.createElement('div'),dialog=controls.closest('dialog')
  const cancel=button('Arrêter la diffusion',()=>stop('Diffusion arrêtée.'))
  const transport=route?nativeLink(route,id,receive):webLink(origin,id,controls,receive,life.signal)
  let sequenced=false,request,selected,trackInfo='',state='connecting',keys,serial=0,last,heartbeat,watchdog
  let outgoing=Promise.resolve(),incoming=Promise.resolve()
  const touch=delay=>{
    clearTimeout(watchdog)
    watchdog=setTimeout(()=>stop('Téléviseur sans réponse. Diffusion arrêtée.'),delay)
  }
  function stop(reason='Diffusion arrêtée.'){
    if(life.signal.aborted) return
    life.abort()
    clearInterval(heartbeat)
    clearTimeout(watchdog)
    keys?.close()
    transport.close()
    box.replaceChildren()
    box.remove()
    cancel.remove()
    activeStop=null
    done?.()
    report(reason)
  }
  function fail(){
    stop(state==='playing'?'Connexion sécurisée interrompue.':'Association refusée ou récepteur incompatible. Aucun repli en clair.')
  }
  function send(data){
    outgoing=outgoing.then(async()=>{
      life.signal.throwIfAborted()
      const packet=await keys.seal(data)
      life.signal.throwIfAborted()
      await transport.send(packet)
    })
    return outgoing
  }
  async function associate(code){
    if(state!=='pairing' || life.signal.aborted) return
    state='auth'
    box.replaceChildren()
    touch(30000)
    report('Vérification du téléviseur…')
    try{
      keys=await channel(id,code)
      await send({type:'begin',version:2,sequenced:true,size:media.size})
    }catch{fail()}
  }
  function showControls(){
    const seek=document.createElement('input')
    seek.type='number'
    seek.min='0'
    seek.placeholder='Secondes'
    seek.setAttribute('aria-label','Position en secondes')
    const action=(title,type)=>button(title,()=>{
      if(type==='seek' && (!seek.value || !seek.checkValidity())) return
      send({type,time:seek.valueAsNumber||0}).catch(fail)
    })
    box.replaceChildren(action('Pause TV','pause'),action('Reprendre TV','play'),seek,action('Aller à','seek'))
  }
  function receive(packet){
    incoming=incoming.then(async()=>{
      if(life.signal.aborted) return
      if(packet.type==='ended') return stop()
      if(packet.type==='connected' && state==='connecting'){
        state='hello'
        touch(30000)
        return transport.send({id,type:'hello'})
      }
      if(packet.type==='pair' && state==='hello'){
        state='pairing'
        touch(180000)
        report('Vérifiez que le code apparaît sur votre téléviseur. Saisissez-le uniquement ici.')
        return pairing(box,id,life.signal,associate,report)
      }
      if(!keys || packet.type!=='packet') throw Error()
      const m=await keys.open(packet)
      life.signal.throwIfAborted()
      touch(60000)
      if(state==='auth' && m.type==='ready'){
        const length=Math.min(4096,media.size)
        const container=castContainer(await media.readRange(0,length,life.signal))
        if(!container) return stop('En-tête vidéo inconnu ou incomplet. Lecture locale conservée.')
        if(m.version===2){
          sequenced=m.sequenced===true
          if(!m.containers?.includes(container)) return stop('Format indisponible sur cette TV. Lecture locale conservée.')
          await send({type:'format',container})
        }else if(container!=='mp4') return stop('Mettez à jour le récepteur GUUU pour ce format.')
        state='playing'
        heartbeat=setInterval(()=>send({type:'ping'}).catch(fail),10000)
        report('Téléviseur associé. Chargement chiffré…')
        showControls()
        return
      }
      if(state!=='playing') throw Error()
      if(m.type==='unsupported'){
        const codec=/^[a-z0-9_-]{1,16}$/i.test(m.codec)?m.codec:'inconnu'
        return stop('Codec ou conteneur incompatible ('+codec+'). Continuez la lecture locale.')
      }
      if(sequenced && m.type==='tracks'){
        const codec=value=>typeof value==='string' && /^[a-z0-9_-]{1,16}$/i.test(value)
        if(selected || !codec(m.video) || !Array.isArray(m.audio) || m.audio.length>64 || !m.audio.every(codec) ||
          !['remux','audio','video'].includes(m.mode) || ![m.width,m.height].every(v=>Number.isSafeInteger(v)&&v>0&&v<=65536)) throw Error()
        selected=true
        trackInfo=' · '+m.width+'×'+m.height+' · '+[m.video,m.audio[0]].filter(Boolean).join('/')
        report('Pistes TV'+trackInfo)
        return send({type:'select',index:0})
      }
      if(sequenced && m.type==='cancel'){
        if(m.seq!==serial) throw Error()
        request?.abort()
        return
      }
      if(m.type==='pong') return
      if(m.type==='position'){
        const t=m.time
        if(!Number.isFinite(t) || t<0) throw Error()
        const moving=m.playing && t>last && t-last<5
        if(moving) media.onPlaying?.()
        report((moving?'Lecture sécurisée · ':'Position TV · ')+Math.floor(t)+' s'+trackInfo)
        last=t
        return
      }
      if(m.type!=='read' || m.seq!==++serial || !Number.isSafeInteger(m.offset) || m.offset<0 ||
        !Number.isInteger(m.length) || m.length<1 || m.length>262144 || m.offset>media.size-m.length) throw Error()
      if(!sequenced) return transfer(m,life.signal)
      request?.abort()
      request=new AbortController()
      const signal=AbortSignal.any([request.signal,life.signal])
      // Keep receiving authenticated cancellation while storage is pending.
      transfer(m,signal).catch(()=>{if(!signal.aborted) fail()})
    }).catch(fail)
  }
  async function transfer(m,signal){
    const bytes=await media.readRange(m.offset,m.length,signal)
    if(bytes.length!==m.length) throw Error()
    const limit=sequenced?24572:24576
    for(let pos=0;pos<bytes.length;pos+=limit){
      signal.throwIfAborted()
      const chunk=bytes.subarray(pos,pos+limit)
      if(!sequenced) await send(chunk)
      else{
        const frame=new Uint8Array(chunk.length+4)
        new DataView(frame.buffer).setUint32(0,m.seq)
        frame.set(chunk,4)
        await send(frame)
      }
    }
  }
  activeStop=stop
  controls.append(box,cancel)
  for(const [target,event] of [[window,'pagehide'],[signal,'abort'],[dialog,'close']]){
    target.addEventListener(event,()=>stop(),{signal:life.signal})
  }
  touch(180000)
  report('Connexion au récepteur sécurisé…')
  transport.connect?.().catch(()=>stop('Connexion impossible. Vérifiez le réseau local et la configuration du récepteur Cast Fedora.'))
  return true
}

export function installWebSender(controls,media,signal,report){
  const origin=document.querySelector('meta[name="guuu-cast-origin"]')?.content
  if(!origin || !isSecureContext || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) || origin===location.origin) return false
  const open=button('Associer un Chromecast',()=>{
    open.disabled=startSecureCast(controls,media,signal,report,{origin,done:()=>{open.disabled=false}})
  })
  controls.append(open)
  return true
}
