// Adaptateur SAF limité à l'export. Le port conserve les URI côté natif.
// Ni parcours du dossier, ni lecture en dehors des fichiers réservés par GUUU.
import {nativeApp} from './background.js'

const fragment=128*1024
let channel
const failure=(name='InvalidStateError')=>new DOMException('Opération locale impossible.',name)
function assert(ok) {
  if(!ok) throw failure()
}
function valid(name) {
  assert(typeof name==='string' && name.trim() && !/[\\/\x00-\x1f]/.test(name) && name!=='.' && name!=='..')
  return name
}
function encode(bytes) {
  let binary=''
  for(let i=0;i<bytes.length;i+=4096) binary+=String.fromCharCode(...bytes.subarray(i,i+4096))
  return btoa(binary)
}
function connect(port) {
  const pending=new Map()
  let counter=0, closed=false
  function close() {
    closed=true
    port.close()
    for(const request of pending.values()) request.reject(failure('AbortError'))
    pending.clear()
  }
  port.onmessageerror=close
  port.onmessage=({data})=>{
    let result
    try { result=JSON.parse(data) } catch { close(); return }
    const request=pending.get(result?.id)
    if(!request) {
      // A user may return from the system picker after our timeout.
      if(result?.ok && typeof result.token==='string')
        void call('release',{token:result.token,path:[]}).catch(()=>{})
      return
    }
    pending.delete(result.id)
    if(result.ok===true) request.resolve(result)
    else request.reject(failure(result.error))
  }
  function call(op,fields={}) {
    return new Promise((resolve,reject)=>{
      assert(!closed)
      const id=String(++counter)
      const timer=setTimeout(()=>{pending.delete(id);reject(failure('TimeoutError'))},op==='pick'?600000:120000)
      pending.set(id,{
        resolve:value=>{clearTimeout(timer);resolve(value)},
        reject:error=>{clearTimeout(timer);reject(error)}
      })
      try { port.postMessage(JSON.stringify({id,op,...fields})) }
      catch { close() }
    })
  }
  return {call,close}
}

function directory(call,path=[]) {
  const child=name=>[...path,valid(name)]
  return {
    async getDirectoryHandle(name) {
      const next=child(name)
      await call('mkdir',next)
      return directory(call,next)
    },
    async getFileHandle(name,{create=false}={}) {
      const next=child(name)
      if(create) await call('touch',next)
      else if((await call('stat',next)).kind!=='file') throw failure('TypeMismatchError')
      return fileHandle(call,next)
    },
    authorize(name,marker,offset,prior) {
      return call('authorize',child(name),{marker:valid(marker),offset,prior})
    },
    removeMarker(name,target) {
      return call('remove',child(name),{target:valid(target)})
    }
  }
}

function fileHandle(call,path) {
  async function getFile() {
    const {size,lastModified,kind}=await call('stat',path)
    assert(kind==='file' && Number.isSafeInteger(size) && size>=0 && Number.isSafeInteger(lastModified))
    async function read(start,end) {
      const bytes=new Uint8Array(end-start)
      for(let offset=start;offset<end;offset+=fragment) {
        const length=Math.min(fragment,end-offset)
        const {data}=await call('read',path,{offset,length})
        const binary=atob(data)
        assert(binary.length===length)
        for(let i=0;i<length;i++) bytes[offset-start+i]=binary.charCodeAt(i)
      }
      return bytes
    }
    return {
      size,lastModified,
      slice(start,end) {
        const limit=Math.min(size,end)
        assert(Number.isSafeInteger(start) && Number.isSafeInteger(limit) &&
          start>=0 && limit>=start && limit-start<=4*1024**2)
        return {arrayBuffer:async()=>(await read(start,limit)).buffer}
      },
      async text() {
        assert(size<=65536)
        return new TextDecoder('utf-8',{fatal:true}).decode(await read(0,size))
      }
    }
  }
  async function createWritable({keepExistingData=false,mode}) {
    assert(mode==='exclusive')
    let offset=keepExistingData?(await getFile()).size:0
    await call('begin',path,{keepExistingData,offset})
    return {
      seek(position) { assert(position===offset) },
      async write(value) {
        const bytes=typeof value==='string'?new TextEncoder().encode(value):value
        assert(bytes instanceof Uint8Array)
        for(let index=0;index<bytes.length;index+=fragment) {
          const block=bytes.subarray(index,index+fragment)
          await call('write',path,{offset,data:encode(block)})
          offset+=block.length
        }
      },
      close:()=>call('close',path),
      abort:()=>call('abort',path)
    }
  }
  return {getFile,createWritable,checkpointBytes:64*1024**2}
}

if(nativeApp) {
  window.addEventListener('message',event=>{
    if(event.source || event.data!=='guuu-files' || event.ports.length!==1) return
    if(event.origin && event.origin!=='null' && event.origin!==location.origin) return
    channel?.close()
    channel=connect(event.ports[0])
    window.guuuDirectoryPicker=async()=>{
      const bridge=channel
      let {token}=await bridge.call('pick',{mode:'export'})
      assert(typeof token==='string' && token.length>0)
      const call=(op,path,fields)=>{
        assert(token)
        return bridge.call(op,{token,path,...fields})
      }
      const root=directory(call)
      root.release=()=>{
        if(!token) return
        const result=call('release',[]).catch(()=>{})
        token=null
        return result
      }
      return root
    }
  })
}
