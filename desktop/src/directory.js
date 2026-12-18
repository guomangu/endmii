// Installed only in the top frame of the ephemeral Linux Drive.
(()=>{
  const root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  const handler=window.webkit.messageHandlers.guuuDirectory
  const post=handler.postMessage.bind(handler)
  const error=message=>Object.assign(new Error(message),{code:'guuu_directory'})
  const expired=()=>error('Sélection expirée. Choisissez à nouveau le dossier.')
  const aborted=()=>new DOMException('Import annulé','AbortError')
  let gesture=false, current
  window.addEventListener('click',event=>{
    const button=document.getElementById('upload-folder')
    gesture=!!(event.isTrusted && button && !button.disabled && button.contains(event.target) &&
      button.getClientRects().length && allowed())
    if(gesture) setTimeout(()=>{gesture=false},0)
  },true)
  window.addEventListener('pagehide',()=>current?.close(),{once:true})
  Object.defineProperty(window,'guuuDirectoryReturn',{value:(token,id,response)=>{
    if(allowed() && current?.token===token) current.reply(id,response)
  }})
  Object.defineProperty(window,'guuuPickDirectory',{value:async({signal})=>{
    if(!gesture || !allowed() || !signal || current) throw error('Sélection indisponible. Réessayez depuis le Drive.')
    gesture=false
    signal.throwIfAborted()
    const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
    let serial=0,pending,timer
    const send=(action,args={})=>post(JSON.stringify({cap:'__CAP__',token,id:++serial,action,...args}))
    function close(reason){
      if(current?.token!==token) return
      current=undefined
      clearTimeout(timer)
      signal.removeEventListener('abort',close)
      pending?.reject(reason instanceof Error?reason:aborted())
      pending=undefined
      try{send('close')}catch{}
    }
    function reply(id,{data,error:message}){
      if(!pending || id!==serial) return
      const {resolve,reject}=pending
      pending=undefined
      if(message) reject(error(message))
      else resolve(data)
    }
    function ask(action,args){
      if(signal.aborted) throw aborted()
      if(!allowed() || current?.token!==token) throw expired()
      if(pending) throw error('Une lecture est déjà en cours.')
      clearTimeout(timer)
      timer=setTimeout(()=>close(expired()),900000)
      return new Promise((resolve,reject)=>{
        pending={resolve,reject}
        send(action,args)
      })
    }
    function file(index,path,size,lastModified){
      const name=path.split('/').at(-1)
      return Object.freeze({name,webkitRelativePath:path,size,lastModified,type:'',
        slice(start=0,end=size){
          if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<start ||
             start>size || Math.min(end,size)-start>4*1024**2) throw new RangeError()
          const length=Math.min(end,size)-start
          return {size:length,async arrayBuffer(){
            const bytes=new Uint8Array(length)
            if(!length) await ask('read',{index,offset:start,length:0})
            for(let pos=0;pos<length;){
              const count=Math.min(length-pos,512*1024)
              const part=atob(await ask('read',{index,offset:start+pos,length:count}))
              if(part.length!==count) throw error('Lecture incomplète.')
              for(let i=0;i<count;i++) bytes[pos++]=part.charCodeAt(i)
            }
            return bytes.buffer
          }}
        }
      })
    }
    current={token,close,reply}
    signal.addEventListener('abort',close,{once:true})
    try{
      if(!await ask('pick')){close();return null}
      const directories=[],files=[]
      let index=0
      for(;;){
        const {rows,done}=await ask('page',{index})
        for(const [path,isDir,size,modified] of rows){
          if(isDir) directories.push(path)
          else files.push(file(index,path,size,modified))
          index++
        }
        if(done) return {files,directories,close,verify:()=>ask('verify')}
      }
    }catch(cause){close();throw cause}
  }})
})()
