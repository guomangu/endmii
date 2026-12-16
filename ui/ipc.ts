import {invoke as tauriInvoke,isTauri} from '@tauri-apps/api/core'

export const desktop=isTauri()
const local=!desktop && location.protocol==='http:' && location.hostname==='127.0.0.1' &&
  !!location.port && location.pathname==='/' && !location.search
let bearer=local && /^#[a-f0-9]{64}$/.test(location.hash) ? location.hash.slice(1) : ''
if(local && location.hash) history.replaceState(null,'','/')
if(!desktop && location.href==='https://guuu.fr/'){
  const handoff=new CustomEvent<{take?:()=>string}>('guuu-client-ready',{detail:{}})
  window.dispatchEvent(handoff)
  const value=handoff.detail.take?.()
  if(value && /^[a-f0-9]{64}$/.test(value)) bearer=value
}
export const web=!!bearer
export const connected=desktop || web
const restricted=new Set(['unlock','lock','start_web','start_remote','stop_web','start_companion','stop_companion','companion_active','web_active'])
const session=new AbortController()
let cleanup=()=>{}
let timer:number|undefined

function post(command:string,args:object={}){
  return fetch('/api/'+command,{
    method:'POST',headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'},
    body:JSON.stringify(args),mode:'same-origin',credentials:'omit',cache:'no-store',
    redirect:'error',referrerPolicy:'no-referrer',keepalive:command==='end',
    signal:command==='ping'?AbortSignal.timeout(10000):command==='end'?undefined:session.signal
  })
}

function purge(){
  if(!bearer) return
  bearer=''
  clearTimeout(timer)
  session.abort()
  cleanup()
  const message=document.createElement('main')
  message.className='empty'
  message.setAttribute('role','status')
  message.textContent='Session web terminée. Pour accéder au coffre, créez un nouveau lien dans GUUU sur le poste déverrouillé.'
  document.body.replaceChildren(message)
}

export function endWeb(){
  if(!bearer) return
  const revocation=post('end')
  purge()
  void revocation.then(response=>{
    if(!response.ok) throw new Error()
  }).catch(()=>{
    const message=document.querySelector('main[role="status"]')
    if(message) message.textContent='Vue fermée. Arrêt non confirmé. Arrêtez le web dans GUUU ou verrouillez le coffre.'
  })
}

export function monitor(unmount:()=>void){
  if(!web) return
  cleanup=unmount
  window.addEventListener('pagehide',purge,{once:true})
  let checking=false
  const ping=async()=>{
    if(!bearer || checking) return
    checking=true
    try{
      await invoke('ping')
      if(bearer) timer=window.setTimeout(ping,15000)
    }catch{purge()}finally{checking=false}
  }
  timer=window.setTimeout(ping,15000)
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && bearer){
      clearTimeout(timer)
      void ping()
    }
  },{signal:session.signal})
}

export async function invoke<T>(command:string,args?:Record<string,unknown>):Promise<T>{
  if(desktop) return tauriInvoke<T>(command,args)
  if(!bearer || restricted.has(command) || !/^[a-z0-9_]+$/.test(command)) throw new Error()
  const response=await post(command,args)
  if(response.status===403) purge()
  if(response.status===422) throw await response.json()
  if(!response.ok) throw new Error()
  const type=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if(type==='application/octet-stream') return await response.arrayBuffer() as T
  if(type==='application/json') return response.json()
  throw new Error()
}
