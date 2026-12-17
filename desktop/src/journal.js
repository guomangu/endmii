(()=>{
  let live=true,taken=false
  const allowed=()=>live && window===window.top && location.href==='__ROOT__'
  if(!allowed()) return
  const handler=window.webkit.messageHandlers.guuuJournal
  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
  const port={onmessage:null,postMessage(data){
    if(!allowed() || typeof data!=='string' || data.length>2048) throw new Error()
    handler.postMessage(JSON.stringify({cap:'__CAP__',nonce,data}))
  }}
  Object.defineProperty(window,'guuuJournalReturn',{value:(token,data)=>{
    if(allowed() && nonce===token) port.onmessage?.({data})
  }})
  Object.defineProperty(window,'takeGuuuJournal',{configurable:true,value:()=>{
    if(taken || !allowed()) return
    taken=true
    delete window.takeGuuuJournal
    return port
  }})
  window.addEventListener('pagehide',()=>{live=false;port.onmessage=null},{once:true})
})()
