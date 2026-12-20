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
  const readers=new Map()
  const digits=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'))
  Object.defineProperty(window,'guuuCastReader',{value:(id,read)=>{
    if(!allowed() || !/^[0-9a-f]{32}$/.test(id)) throw Error('Session non autorisée')
    if(read===null) readers.delete(id)
    else if(typeof read==='function') readers.set(id,read)
    else throw Error('Lecteur absent')
  }})
  Object.defineProperty(window,'guuuCastRead',{value:async(session,id,offset,length)=>{
    if(!allowed()) return
    const read=readers.get(session)
    let payload=''
    try{
      if(read && Number.isSafeInteger(offset) && offset>=0 && Number.isInteger(length) && length>0 && length<=262144){
        const bytes=await read(offset,length)
        if(readers.get(session)===read && bytes instanceof Uint8Array && bytes.length===length){
          const parts=[]
          for(let i=0;i<bytes.length;i+=4096) parts.push(Array.from(bytes.subarray(i,i+4096),v=>digits[v]).join(''))
          payload=parts.join('')
        }
      }
    }catch{ /* Return an empty range on lock, abort or invalid data. */ }
    if(allowed()) post(JSON.stringify({cap:'__CAP__',id,op:'range',payload}))
  }})
  window.addEventListener('pagehide',()=>{
    readers.clear()
    post(JSON.stringify({cap:'__CAP__',id:hex(),op:'stop',payload:{}}))
    for(const item of pending.values()){ clearTimeout(item.timer); item.reject(new Error('Fermeture')) }
    pending.clear()
  },{once:true})
  Object.defineProperty(window,'guuuCast',{value:(op,payload={})=>{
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
  }})
})()
