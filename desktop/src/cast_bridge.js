// Installed only in the top frame of the ephemeral Linux Drive.
(()=>{
  const root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  const channel=window.webkit.messageHandlers.guuuCast
  const post=channel.postMessage.bind(channel)
  const pending=new Map()
  const hex=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
  Object.defineProperty(window,'guuuCastReturn',{value:(id,result)=>{
    if(!allowed()) return
    const item=pending.get(id)
    if(!item) return
    pending.delete(id)
    clearTimeout(item.timer)
    if(result && result.error) item.reject(Object.assign(new Error(result.message||'Diffusion indisponible.'),{code:result.error}))
    else item.resolve(result?.value ?? null)
  }})
  window.addEventListener('pagehide',()=>{
    post(JSON.stringify({cap:'__CAP__',id:hex(),op:'stop',payload:{}}))
    for(const item of pending.values()){ clearTimeout(item.timer); item.reject(new Error('Fermeture')) }
    pending.clear()
  },{once:true})
  let sending=Promise.resolve()
  const request=(op,payload)=>{
    if(!allowed()) return Promise.reject(Object.assign(new Error('Origine non autorisée.'),{code:'forbidden'}))
    const id=hex()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        pending.delete(id)
        reject(Object.assign(new Error('Délai du pont Cast dépassé.'),{code:'timeout'}))
      },30000)
      pending.set(id,{resolve,reject,timer})
      try{
        post(JSON.stringify({cap:'__CAP__',id,op,payload}))
      }catch(err){
        clearTimeout(timer)
        pending.delete(id)
        reject(err)
      }
    })
  }
  Object.defineProperty(window,'guuuCast',{value:(op,payload={})=>{
    if(op!=='secure-send') return request(op,payload)
    const result=sending.then(()=>request(op,payload))
    sending=result.catch(()=>{})
    return result
  }})
})()
