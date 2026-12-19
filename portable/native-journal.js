// The packaged top frame can send one signed GET at a time per lane.
// No password, secret access key or plaintext event crosses the channel.
const host=/^https:\/\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.s3\.[a-z0-9-]+\.idrivee2\.com$/
let port,sequence=0
const waiting=new Map()

function detach(){
  const old=port
  port=undefined
  for(const job of [...waiting.values()]) job.finish(null)
  old?.close?.()
}

function attach(channel){
  if(!channel?.postMessage || port) return
  port=channel
  channel.onmessage=({data})=>{
    if(port!==channel) return
    try{
      if(typeof data!=='string' || data.length>44000) return detach()
      const {id,status,body}=JSON.parse(data)
      const job=waiting.get(id)
      if(!job) return // A cancelled read can finish after the next one starts.
      if(status===0) return detach()
      if(!Number.isInteger(status) || status<200 || status>599 || typeof body!=='string')
        throw Error()
      const bytes=status===200 ? Uint8Array.from(atob(body),c=>c.charCodeAt(0)) : null
      if(bytes?.length>16384) throw Error()
      job.finish(new Response(bytes,{status}))
    }catch{detach()}
  }
  channel.onmessageerror=()=>{if(channel===port) detach()}
}

if(typeof window!=='undefined' && window===window.top){
  if(location.href==='https://appassets.androidplatform.net/portable/'){
    window.addEventListener('message',event=>{
      if(!event.isTrusted || event.source || event.data!=='guuu-journal' || event.ports.length!==1) return
      if(event.origin && event.origin!=='null' && event.origin!==location.origin) return
      attach(event.ports[0])
    })
  }else if(location.hostname==='127.0.0.1'){
    try{attach(window.takeGuuuJournal?.())}catch{ /* Ordinary browser transport. */ }
  }
}

export function nativeAvailable(origin){
  return !!port && host.test(origin)
}

export function journalRead(origin,path,headers,signal){
  if(!nativeAvailable(origin) || waiting.size>=(location.hostname==="127.0.0.1"?48:24) ||
    !/^\/guuu-portable-v1\/[a-f0-9]{64}\/journal\/[a-f0-9]{64}$/.test(path)) return null
  signal.throwIfAborted()
  const id=++sequence
  return new Promise((resolve,reject)=>{
    const channel=port
    function finish(response){
      waiting.delete(id)
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      if(signal.aborted) reject(signal.reason)
      else resolve(response)
    }
    function cancel(){
      finish(null)
      try{channel.postMessage(JSON.stringify({id,cancel:true}))}catch{}
    }
    const timer=setTimeout(()=>{cancel();detach()},20000)
    waiting.set(id,{finish})
    signal.addEventListener('abort',cancel,{once:true})
    try{
      channel.postMessage(JSON.stringify({id,url:origin+path,
        authorization:headers.Authorization,date:headers['x-amz-date']}))
    }catch{detach()}
  })
}
