// Only the explicitly authorized loopback web session can serve old data.
// The fragment is stripped before any API call and never leaves this origin.
let bearer = location.hostname==='127.0.0.1' && location.protocol==='http:' &&
  /^#[0-9a-f]{64}$/.test(location.hash) ? location.hash.slice(1) : ''
if (location.hash) history.replaceState(null,'',location.pathname)
const button=document.getElementById('migrate')
const status=document.getElementById('status')
let current, migrating=false
const controller=new AbortController()
async function legacy(command,args={}) {
  if(!bearer) throw Error()
  const response=await fetch('/api/portable_'+command,{
    method:'POST',body:JSON.stringify(args),headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
    credentials:'omit',cache:'no-store',mode:'same-origin',redirect:'error',signal:controller.signal
  })
  if(!response.ok) throw Error()
  return response
}
window.addEventListener('pagehide',()=>{bearer='';current=null;controller.abort()})
if(button && bearer){
  document.addEventListener('portable-active',e=>{
    current=e.detail
    button.hidden=false
  })
  button.onclick=async()=>{
    if(!current || migrating) return
    const account=current
    const check=()=>{if(current!==account || account.locked) throw Error()}
    migrating=button.disabled=true
    const drive=document.getElementById('drive')
    try{
      const items=await (await legacy('index')).json()
      check()
      if(!items.length){status.textContent='Votre coffre Linux est vide.';return}
      const count=items.filter(e=>!e.folder).length
      if(!confirm('Copier '+count+' fichiers et leur arborescence dans '+account.label+' sur '+document.getElementById('account').selectedOptions[0].text+' ? Les originaux resteront intacts. Chaque essai crée un dossier distinct.')) return
      drive.inert=true
      const root=await account.mkdir('','Import Linux '+new Date().toISOString().replaceAll(':','-'))
      const directories=new Map([['',root]])
      const byId=new Map(items.map(e=>[e.id,e]))
      async function folder(id,depth=0){
        check()
        if(directories.has(id)) return directories.get(id)
        const entry=byId.get(id)
        if(!entry?.folder || depth>=62) throw Error()
        const parent=await folder(entry.parent,depth+1)
        const dest=await account.mkdir(parent,entry.name)
        directories.set(id,dest)
        return dest
      }
      let done=0
      for(const entry of items){
        check()
        if(entry.folder){await folder(entry.id);continue}
        const parent=await folder(entry.parent)
        const file={name:entry.name,type:'',size:entry.size,
          slice:(start,end)=>({arrayBuffer:async()=>{
            check()
            const response=await legacy('part',{id:entry.id,start,len:Math.min(end,entry.size)-start})
            check()
            return response.arrayBuffer()
          }})}
        await account.upload(parent,[file],msg=>{status.textContent='Copie '+(done+1)+' / '+count+' · '+msg})
        done++
      }
      check()
      if(items.some(e=>Object.keys(e.metadata||{}).length)) {
        const meta=items.map(({name,id,parent,metadata})=>({name,id,parent,metadata}))
        await account.upload(root,[new File([JSON.stringify(meta)],'Métadonnées GUUU.json',{type:'application/json'})])
      }
      status.textContent='Copie terminée. Vérifiez le contenu puis arrêtez le web local sur le bureau.'
      button.hidden=true
      bearer=''
    }catch{
      status.textContent='Copie interrompue. Vérifiez la session Linux et les accès S3. Les copies déjà effectuées sont conservées.'
    }finally{
      drive.inert=false
      migrating=button.disabled=false
      if(current===account && !account.locked) document.getElementById('refresh').click()
    }
  }
}
