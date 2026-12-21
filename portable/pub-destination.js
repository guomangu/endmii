// Separate transport. No vault prefix, generic request or replace operation is exposed.
import {normalize,suggestBucketHost,sign,bounded,retryDelay,pause} from './s3.js'

const randomId=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
  .replaceAll('+','-').replaceAll('/','_').slice(0,22)
const valid=id=>typeof id==='string' && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(id)
function bucket({url,region}){
  const match=/^https:\/\/([a-z0-9-]+)\.(.+)$/.exec(url)
  const canonical=match && suggestBucketHost(match[2]+'/'+match[1])
  if(!canonical || canonical.url!==url || canonical.region!==region)
    throw new Error('Origine ou région du bucket ambiguë. Utilisez une adresse S3 régionale reconnue.')
  return match[1]
}

export function destination(source,config){
  const target=normalize({...config,username:'publication'})
  if(!source?.accessKey?.trim() || !config || config.isolated!==true ||
     source.accessKey.trim()===target.accessKey || bucket(source)===bucket(target))
    throw new Error('Bucket privé distinct et clé dédiée sans suppression requis.')

  async function request(method,path,bytes,signal){
    for(let attempt=0;;attempt++){
      signal?.throwIfAborted()
      const writing=method==='PUT'
      const headers=await sign(target,method,path,{},writing?bytes:new Uint8Array(),new Date(),writing)
      let response
      try{
        const timeout=AbortSignal.timeout(90000)
        response=await fetch(target.url+path,{method,headers,body:writing?bytes:undefined,
          credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
          signal:signal?AbortSignal.any([signal,timeout]):timeout})
      }catch{
        signal?.throwIfAborted()
      }
      if(response?.status===200 && !writing) return bounded(response,bytes.length)
      await response?.body?.cancel().catch(()=>{})
      if(writing && [200,201,204,412].includes(response?.status)) return response.status
      const status=response?.status||0
      const delay=retryDelay(status,attempt,response?.headers.get('Retry-After'))
      if(delay===null) throw Object.assign(new Error('Destination inaccessible ou refusée.'),{status})
      await pause(delay,signal)
    }
  }
  async function verify(path,bytes,signal){
    const actual=await request('GET',path,bytes,signal)
    if(actual.length!==bytes.length || !actual.every((b,i)=>b===bytes[i]))
      throw Object.assign(new Error('Objet différent sur la destination.'),{status:412})
  }
  // Local receipt, encrypted together with the operator-approved settings.
  const receipt=async()=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest(
    'SHA-256',new TextEncoder().encode(JSON.stringify(['probe-v1',source.url,source.region,
      source.accessKey,target.url,target.region,target.accessKey,target.secretKey]))))))
  let approved=config.proof
  return Object.freeze({
    async probe(signal){
      approved=null
      const path='/permanent/v1/'+randomId()+'/'+randomId()
      const bytes=crypto.getRandomValues(new Uint8Array(64))
      if(await request('PUT',path,bytes,signal)===412 ||
         await request('PUT',path,new Uint8Array(64),signal)!==412)
        throw new Error('Création conditionnelle non confirmée. Publication désactivée.')
      await verify(path,bytes,signal)
      approved=await receipt()
      return approved
    },
    async matches(id,{objectId,size,digest},signal){
      if(!valid(id)||!valid(objectId)||!Number.isSafeInteger(size)||size<1||size>4194304+1024)
        throw new Error('Référence de reprise invalide.')
      if(!approved || approved!==await receipt()) throw new Error('Vérifiez la destination avant de publier.')
      const path='/permanent/v1/'+id+'/'+objectId
      try{
        const bytes=await request('GET',path,{length:size},signal)
        const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
        return bytes.length===size && btoa(String.fromCharCode(...hash)).replaceAll('+','-').replaceAll('/','_').slice(0,43)===digest
      }catch(error){
        if(error.status===404)return false
        throw error
      }
    },
    async put(id,objectId,input,signal){
      if(!valid(id)||!valid(objectId)||!(input instanceof Uint8Array)||!input.length||input.length>4194304+1024)
        throw new Error('Objet de publication invalide.')
      if(!approved || approved!==await receipt()) throw new Error('Vérifiez la destination avant de publier.')
      const path='/permanent/v1/'+id+'/'+objectId
      const bytes=new Uint8Array(input)
      if(await request('PUT',path,bytes,signal)===412) await verify(path,bytes,signal)
    }
  })
}
