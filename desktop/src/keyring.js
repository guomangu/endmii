// Injected at document start in the top frame only. The native capability is
// never a DOM attribute, a URL parameter, or part of the portable assets.
(()=>{
  const root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  const post=window.webkit.messageHandlers.guuuKeyring
  let pending
  Object.defineProperty(window,'guuuKeyringReturn',{value:(id,value)=>{
    if(!allowed() || pending?.id!==id) return
    const {resolve,reject}=pending
    pending=undefined
    if(value===null) reject(new Error())
    else resolve(value)
  }})
  Object.defineProperty(window,'takeGuuuKeyring',{configurable:true,value:()=>{
    delete window.takeGuuuKeyring
    const send=(op,data)=>new Promise((resolve,reject)=>{
      if(!allowed() || pending) return reject(new Error())
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
      pending={id,resolve,reject}
      try {post.postMessage(JSON.stringify({cap:'__CAP__',id,op,data}))}
      catch {pending=undefined;reject(new Error())}
      setTimeout(()=>{
        if(pending?.id===id){pending=undefined;reject(new Error())}
      },95000)
    })
    let tail,previous
    return (op,data=null)=>{
      const run=async()=>{
        if(op==='writeProfiles') data={previous,next:data}
        const result=await send(op,data)
        if(op==='readProfiles') previous=JSON.parse(JSON.stringify(result))
        return result
      }
      const result=tail ? tail.then(run) : run()
      tail=result.catch(()=>{})
      return result
    }
  }})
})()
