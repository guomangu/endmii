// Only an intercepted HTTP test origin is eligible. This is not a provider grant.
import {S3} from '../s3.js'
import {randomId} from '../crypto.js'

const origin='https://docs.s3.example.invalid'
const strong=value=>typeof value==='string' && /^"[A-Za-z0-9._-]{1,128}"$/.test(value)
function check(ok){
  if(!ok) throw Error('Stockage documentaire simulé non qualifié.')
}

export async function qualifyDocumentStore({config,prefix,space,signal}){
  check(config?.url===origin && typeof space==='string' && /^[a-f0-9]{64}$/.test(space))
  const s3=new S3(config,prefix,signal)
  check(s3.origin===origin)
  const root='documents/v1/'+space+'/'
  const guard=()=>signal?.throwIfAborted()

  function limit(path){
    check(typeof path==='string' && path.startsWith(root))
    const name=path.slice(root.length)
    if(/^[a-f0-9]{64}\/head$/.test(name)) return 1024
    if(/^[a-f0-9]{64}\/revisions\/[a-f0-9]{64}$/.test(name)) return 65536+29
    check(/^[a-f0-9]{64}\/blocks\/[a-f0-9]{64}\/(?:[0-9]|1[0-5])$/.test(name))
    return 4*1024*1024+29
  }

  async function read(path,max){
    guard()
    const {bytes,etag}=await s3.getWithETag(path,max)
    guard()
    if(bytes===null) return null
    if(!strong(etag)) throw Error('ETag fort requis et visible via CORS.')
    check(bytes instanceof Uint8Array && bytes.length<=max)
    return {bytes,etag}
  }

  // A 412 is insufficient if the service applied the refused write anyway.
  // Reread both payload and validator after each negative test.
  const probe=root+'probes/'+randomId()
  async function attempt(bytes,condition,expectRefusal=false){
    guard()
    let refused=false,result
    try{ result=await s3.putDocument(probe,bytes,condition) }
    catch(error){
      if(error.status!==412) throw error
      refused=true
    }
    guard()
    check(refused===expectRefusal)
    if(!refused){
      check(strong(result?.etag))
      return result.etag
    }
  }
  async function verify(expected){
    const row=await read(probe,32)
    check(row?.bytes.length===expected.length && expected.every((b,i)=>row.bytes[i]===b))
    return row.etag
  }
  const first=crypto.getRandomValues(new Uint8Array(32))
  const second=crypto.getRandomValues(new Uint8Array(32))
  const original=await attempt(first,{create:true})
  check(await verify(first)===original)
  await attempt(second,{create:true},true)
  check(await verify(first)===original)
  const current=await attempt(second,{match:original})
  check(await verify(second)===current)
  check(current!==original)
  await attempt(first,{match:original},true)
  check(await verify(second)===current)
  guard()

  return Object.freeze({
    simulated:true,qualified:true,
    async get(path){
      return read(path,limit(path))
    },
    async put(path,bytes,condition){
      guard()
      const max=limit(path)
      check(bytes instanceof Uint8Array && bytes.length>=29 && bytes.length<=max)
      check(condition && Object.getPrototypeOf(condition)===Object.prototype && Reflect.ownKeys(condition).length===1)
      const {create,match}=condition
      if(create===true) check(Object.hasOwn(condition,'create') && match===undefined)
      else check(Object.hasOwn(condition,'match') && create===undefined && path.endsWith('/head') && strong(match))
      const result=await s3.putDocument(path,bytes,create===true?{create:true}:{match})
      guard()
      check(strong(result?.etag))
      return result
    },
    async list(path,cursor=null){
      guard()
      check(cursor===null && typeof path==='string' && path.startsWith(root) &&
        (path===root || /^[a-f0-9]{64}\/revisions\/$/.test(path.slice(root.length))))
      // S3.list consumes all continuation tokens before returning.
      const rows=await s3.list(path)
      guard()
      const keys=[]
      for(const key of rows){
        check(typeof key==='string' && key.startsWith(path))
        if(/^probes\/[a-f0-9]{64}$/.test(key.slice(root.length))) continue
        limit(key)
        keys.push(key)
      }
      return {keys,next:null}
    }
  })
}
