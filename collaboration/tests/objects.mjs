// Disposable, path-style S3 oracle. Never print a signed URL or a payload.
import assert from 'node:assert/strict'
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'

const mac=(key,value)=>createHmac('sha256',key).update(value).digest()
function verify(req,host,access,secret){
  const put=req.method==='PUT'
  assert(put || req.method==='GET')
  assert(req.headers.host===host)
  assert(!req.headers.authorization && !req.headers.cookie)
  const url=new URL(req.url,'http://'+host)
  assert(req.url.startsWith(url.pathname+'?') && /^\/guuu-lab\/snapshots\/[a-f0-9]{64}\.bin$/.test(url.pathname))
  const q=url.searchParams
  const get=name=>q.get('X-Amz-'+name)
  const algorithm='AWS4-HMAC-SHA256'
  assert(q.size===6 && get('Algorithm')===algorithm && get('Expires')==='30')
  const time=get('Date')
  assert(/^\d{8}T\d{6}Z$/.test(time))
  const delta=Date.now()-Date.parse(time.replace(/^(....)(..)(..)T(..)(..)(..)Z$/,'$1-$2-$3T$4:$5:$6Z'))
  assert(delta>=0 && delta<30000)
  const day=time.slice(0,8), scope=day+'/us-east-1/s3/aws4_request'
  assert(get('Credential')===access+'/'+scope)
  const names=put?'host;if-none-match':'host'
  assert(get('SignedHeaders')===names)
  if(put)assert(req.headers['if-none-match']==='*')
  const signature=get('Signature')
  assert(/^[a-f0-9]{64}$/.test(signature))
  q.delete('X-Amz-Signature')
  const query=[...q].map(([k,v])=>k+'='+encodeURIComponent(v)).sort().join('&')
  const headers=names.split(';').map(k=>k+':'+req.headers[k]+'\n').join('')
  const canonical=[req.method,url.pathname,query,headers,names,'UNSIGNED-PAYLOAD'].join('\n')
  const signed=[algorithm,time,scope,createHash('sha256').update(canonical).digest('hex')].join('\n')
  const key=scope.split('/').reduce(mac,'AWS4'+secret)
  assert(timingSafeEqual(mac(key,signed),Buffer.from(signature,'hex')))
  return url.pathname
}

// Process-local only. No inventory endpoint, credentials or mutable map escape.
const archives=new WeakMap()
export function localObjects(control){
  const files=archives.get(control)
  if(!files || control.fail)throw new Error('Stockage de laboratoire indisponible')
  const path=key=>{
    if(typeof key!=='string'||!/^snapshots\/[a-f0-9]{64}\.bin$/.test(key))throw new Error('Clé objet invalide')
    return '/guuu-lab/'+key
  }
  return {
    keys:()=>Array.from(files.keys(),name=>name.slice('/guuu-lab/'.length)),
    read(key){
      const bytes=files.get(path(key))
      if(!bytes)throw new Error('Objet absent')
      return Buffer.from(bytes)
    },
    insert(key,bytes){
      const name=path(key)
      if(files.has(name)||!Buffer.isBuffer(bytes)||bytes.length<29||bytes.length>675000)
        throw new Error('Insertion objet refusée')
      files.set(name,Buffer.from(bytes))
    }
  }
}

export async function objects(privateValues,confidential){
  const access=randomBytes(10).toString('hex'),secret=randomBytes(32).toString('hex')
  privateValues.push(access,secret,'X-Amz-Signature=')
  const files=new Map(),events=[]
  const control={events,fail:null,onPut:null}
  let fault,closing
  const server=createServer(async(req,res)=>{
    try{
      const path=verify(req,host,access,secret)
      const send=(code,data)=>{events.push(req.method+code);res.writeHead(code).end(data)}
      if(req.method==='GET'){
        const data=files.get(path)
        if(control.fail==='down')return send(503)
        if(!data)return send(404)
        if(control.fail==='corrupt'){
          const changed=Buffer.from(data)
          changed[0]^=1
          return send(200,changed)
        }
        return send(200,data)
      }
      const chunks=[]
      let length=0
      for await(const chunk of req){length+=chunk.length;assert(length<=675000);chunks.push(chunk)}
      const data=Buffer.concat(chunks)
      assert(data.length>=29)
      confidential(data)
      if(files.has(path))return send(412)
      if(control.fail==='conflict'){control.fail=null;return send(409)}
      if(control.fail==='collision'){
        control.fail=null
        files.set(path,Buffer.alloc(data.length))
        return send(412)
      }
      files.set(path,data)
      if(control.onPut){const fn=control.onPut;control.onPut=null;fn()}
      if(control.fail==='lost'){control.fail=null;events.push('lost');return res.destroy()}
      return send(200)
    }catch(error){
      fault=error.stack?.match(/objects\.mjs:(\d+)/)?.[1]??'?'
      res.writeHead(403).end()
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const host='127.0.0.1:'+server.address().port
  archives.set(control,files)
  return Object.assign(control,{
    env:{GUUU_S3_ENDPOINT:'http://'+host,GUUU_S3_ACCESS:access,GUUU_S3_SECRET:secret},
    close(){
      return closing??=shutdown()
    }
  })
  async function shutdown(){
    const closed=once(server,'close')
    server.close()
    server.closeAllConnections()
    await closed
    assert(!fault,'Requête S3 invalide, ligne '+fault)
  }
}
