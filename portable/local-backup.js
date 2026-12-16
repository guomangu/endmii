// Même arborescence sur disque et via le sélecteur de dossiers Android.
import {sha256,randomId} from './crypto.js'

const MAX=8*1024**2
const object=/^(?:account\.key|journal\/[a-f0-9]{64}|data\/[a-f0-9]{64}\/\d{1,12})$/
function check(ok){if(!ok) throw new Error('Dossier de sauvegarde invalide ou accès refusé.')}
function conflict(){return Object.assign(new Error('Objet déjà présent.'),{code:'exists'})}
function diskPath(key){
  check(object.test(key))
  const [kind,id,number]=key.split('/')
  if(!id) return key
  return kind==='journal' ? 'journal/'+id.slice(0,2)+'/'+id :
    'data/'+id.slice(0,2)+'/'+id+'/'+Math.floor(Number(number)/512)+'/'+number
}
function logical(path){
  const parts=path.split('/')
  const key=parts.length===1 ? path : parts.length===3 ? 'journal/'+parts[2] : 'data/'+parts[2]+'/'+parts[4]
  return object.test(key)&&diskPath(key)===path ? key : null
}

async function browserFolder(base,root,write,signal){
  const dir=await base.getDirectoryHandle(root,{create:write})
  async function file(key,create){
    let d=dir
    const parts=diskPath(key).split('/'),name=parts.pop()
    try{
      for(const path of parts) d=await d.getDirectoryHandle(path,{create})
      return await d.getFileHandle(name,{create})
    }catch(error){if(!create&&error.name==='NotFoundError') return null;throw error}
  }
  return {
    async get(key,max){
      signal?.throwIfAborted()
      const handle=await file(key,false)
      if(!handle)return null
      const blob=await handle.getFile()
      if(!blob.size)return null // réservation interrompue avant fermeture atomique
      check(blob.size<=max&&blob.size<=MAX)
      return new Uint8Array(await blob.arrayBuffer())
    },
    async put(key,bytes){
      check(write&&bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=MAX)
      signal?.throwIfAborted()
      const handle=await file(key,true)
      const stream=await handle.createWritable({mode:'exclusive'})
      try{
        if((await handle.getFile()).size)throw conflict()
        await stream.write(bytes)
        signal?.throwIfAborted()
        await stream.close()
      }catch(error){await stream.abort().catch(()=>{});throw error}
    },
    async list(prefix=''){
      const keys=[]
      async function walk(d,path,depth){
        for await(const [name,handle] of d.entries()){
          signal?.throwIfAborted()
          const full=path+name
          if(handle.kind==='directory'&&depth<4&&/^(journal|data|[a-f0-9]{2}|[a-f0-9]{64}|[0-9]{1,10})$/.test(name)){
            if(depth||!prefix||prefix.startsWith(name+'/')) await walk(handle,full+'/',depth+1)
          }else if(handle.kind==='file'){
            const key=logical(full)
            if(key?.startsWith(prefix)&&(await handle.getFile()).size) keys.push(key)
          }
        }
      }
      await walk(dir,'',0)
      return keys
    }
  }
}

function to64(bytes){
  let binary=''
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(binary)
}
async function androidFolder(port,root,write,signal){
  const token=randomId()
  let queue=Promise.resolve()
  const send=(op,path='',payload='')=>{
    const run=queue.then(()=>new Promise((resolve,reject)=>{
      signal?.throwIfAborted()
      const id=randomId()
      const finish=()=>{port.onmessage=null;signal?.removeEventListener('abort',cancel)}
      function cancel(){finish();reject(signal.reason)}
      signal?.addEventListener('abort',cancel,{once:true})
      port.onmessage=({data})=>{
        if(!data.startsWith(id+' '))return
        finish()
        const result=data.slice(65)
        if(result==='exists')reject(conflict())
        else if(result==='error')reject(new Error('Accès au dossier Android impossible.'))
        else resolve(result)
      }
      port.postMessage([id,token,op,path,payload].join(' '))
    }))
    queue=run.catch(()=>{})
    return run
  }
  await send(write?'create':'open',root)
  return {
    async get(key,max){
      const data=await send('get',diskPath(key),String(Math.min(max,MAX)))
      if(data==='missing')return null
      const raw=atob(data)
      check(raw.length<=max&&raw.length<=MAX)
      const bytes=new Uint8Array(raw.length)
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
      return bytes
    },
    async put(key,bytes){
      check(write&&bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=MAX)
      await send('put',diskPath(key),to64(bytes))
    },
    async list(prefix=''){
      const result=await send('list',prefix.split('/')[0])
      return result.split('\n').map(logical).filter(k=>k?.startsWith(prefix))
    }
  }
}

export async function pickBackupStore(mode,name,signal){
  const write=mode==='export'
  const root=sha256('GUUU-backup-v2\n'+name.trim().normalize('NFC'))
  if(window.guuuDirectory)return androidFolder(window.guuuDirectory,'GUUU-'+await root,write,signal)
  const folder=await window.showDirectoryPicker({mode:write?'readwrite':'read',id:'guuu-backup'})
  return browserFolder(folder,'GUUU-'+await root,write,signal)
}
