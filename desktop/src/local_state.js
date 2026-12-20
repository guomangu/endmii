// Only the initial top-level Drive may use this narrow native store.
(()=>{
  const root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  Object.defineProperty(window,'guuuCatalogSegments',{value:true})
  const channel=window.webkit.messageHandlers.guuuLocalState
  const post=channel.postMessage.bind(channel)
  let pending,tail=Promise.resolve()
  const fail=()=>new Error('Stockage local indisponible.')
  Object.defineProperty(window,'guuuLocalStateReturn',{value:(id,result)=>{
    if(!allowed() || !pending || pending.id!==id) return
    const {resolve,reject,timer}=pending
    pending=undefined
    clearTimeout(timer)
    if(result===null) reject(fail())
    else resolve(result.value)
  }})
  Object.defineProperty(window,'guuuLocalState',{value:(op,key,value,expected)=>{
    const run=()=>new Promise((resolve,reject)=>{
      if(!allowed() || typeof key!=='string' || typeof op!=='string' ||
        (op==='set'?typeof value!=='string':value!==undefined)) return reject(fail())
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
      const timer=setTimeout(()=>{
        if(pending?.id===id){pending=undefined;reject(fail())}
      },15000)
      pending={id,resolve,reject,timer}
      try{post(JSON.stringify({cap:'__CAP__',id,op,key,value,expected}))}
      catch{clearTimeout(timer);pending=undefined;reject(fail())}
    })
    const result=tail.then(run)
    tail=result.catch(()=>{})
    return result
  }})
})()
