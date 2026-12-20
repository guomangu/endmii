// Only the initial top-level Drive may use this narrow native store.
(()=>{
  const root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  Object.defineProperty(window,'guuuCatalogSegments',{value:true})
  const channel=window.webkit.messageHandlers.guuuLocalState
  const post=channel.postMessage.bind(channel)
  let pending,tail=Promise.resolve(),cover
  // The cover service takes a MusicBrainz release ID only. A network wait
  // must never serialize unrelated commits to the local Drive store.
  Object.defineProperty(window,'guuuCoverIndex',{value:(key,next=false)=>new Promise((resolve,reject)=>{
    if(!allowed()||cover||typeof key!=='string'||!/^[a-f0-9-]{36}$/.test(key)) return reject(fail())
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
    const timer=setTimeout(()=>{if(cover?.id===id){cover=undefined;reject(fail())}},10000)
    cover={id,resolve,reject,timer}
    try{post(JSON.stringify({cap:'__CAP__',id,key,op:next?'coverNext':'coverIndex'}))}
    catch{clearTimeout(timer);cover=undefined;reject(fail())}
  })})
  const fail=()=>new Error('Stockage local indisponible.')
  Object.defineProperty(window,'guuuLocalStateReturn',{value:(id,result)=>{
    if(!allowed()) return
    if(cover?.id===id && cover){
      const job=cover
      cover=undefined
      clearTimeout(job.timer)
      if(result?.value) job.resolve(result.value)
      else job.reject(fail())
      return
    }
    if(!pending || pending.id!==id) return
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
