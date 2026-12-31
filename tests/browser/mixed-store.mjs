// Disposable, single-process object store for synthetic measurements only.
// The index is in memory. File replacement and precondition checks run together.
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {dirname,extname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'

const browser=dirname(fileURLToPath(import.meta.url))
const portable=realpathSync(join(browser,'../../portable'))
const sha=data=>createHash('sha256').update(data).digest('hex')
const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm',
  '.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml',
  '.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'}

function asset(path,res){
  if(path==='/mixed.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
    return res.end('<!doctype html><html lang="fr"><meta charset="utf-8"><title>Stockage mixte</title><body><input id="files" type="file" multiple><script type="module" src="/mixed-page.js"></script></body></html>')
  }
  const root=/^\/mixed-[\w-]+\.js$/.test(path)?browser:portable
  const mime=types[extname(path)]
  if(mime && /^\/(?:[\w-]+\/)*[\w.-]+$/.test(path)){
    const file=join(root,path)
    try{
      if(realpathSync(file)===file){
        const bytes=readFileSync(file)
        res.writeHead(200,{'Content-Type':mime})
        return res.end(bytes)
      }
    }catch{/* missing asset */}
  }
  res.writeHead(404).end()
}

export async function mixedServer(){
  const dir=mkdtempSync('/tmp/guuu-mixed-')
  const index=new Map()
  let samples,url,host,closed
  function reset(){
    samples=Object.fromEntries(['GET','PUT','LIST'].map(name=>[name,{times:[],bytes:0,errors:0}]))
  }
  function stats(){
    return Object.fromEntries(Object.entries(samples).map(([name,{times,bytes,errors}])=>{
      const sorted=times.slice().sort((a,b)=>a-b),count=sorted.length
      return [name,{count,bytes,p95:sorted[Math.ceil(count*.95)-1]??0,errors}]
    }))
  }
  reset()
  async function handle(req,res){
    const path=req.url
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; media-src blob:; frame-ancestors 'none'")
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(req.headers.host!==host || (req.headers.origin && req.headers.origin!==url)
      || ['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return res.writeHead(403).end()
    const list=path==='/store'
    if(!list && !path.startsWith('/store/'))return req.method==='GET'?asset(path,res):res.writeHead(405).end()
    if(req.method!=='GET' && (req.method!=='PUT'||list))return res.writeHead(405).end()
    const start=performance.now(),sample=samples[list?'LIST':req.method]
    let size=0
    async function reply(status,data,tag){
      await wait(25)
      sample.times.push(performance.now()-start)
      sample.bytes+=size+(data?.length??0)
      if(status>=400)sample.errors++
      if(tag)res.setHeader('ETag',tag)
      res.setHeader('Content-Type',list?'application/json':'application/octet-stream')
      res.writeHead(status).end(data)
    }
    await wait(25)
    if(list)return reply(200,Buffer.from(JSON.stringify([...index.keys()].sort())))
    let key
    try{key=decodeURIComponent(path.slice(7))}catch{return reply(400)}
    if(!key || encodeURIComponent(key)!==path.slice(7) || Buffer.byteLength(key)>1024)return reply(400)
    const file=join(dir,sha(key))
    if(req.method==='GET'){
      if(!index.has(key))return reply(404)
      return reply(200,readFileSync(file),index.get(key))
    }
    const parts=[]
    for await(const chunk of req){
      size+=chunk.length
      if(size>64*1024*1024)return reply(413)
      parts.push(chunk)
    }
    const match=req.headers['if-match'],absent=req.headers['if-none-match'],prior=index.get(key)
    if(match!==undefined && absent!==undefined)return reply(400)
    if((match!==undefined && (!prior || (match!=='*' && match!==prior)))
      || (absent!==undefined && prior && (absent==='*'||absent===prior)))return reply(412)
    const data=Buffer.concat(parts),tag='"'+sha(data)+'"'
    writeFileSync(file+'.tmp',data,{mode:0o600,flag:'wx'})
    renameSync(file+'.tmp',file)
    index.set(key,tag)
    return reply(200,undefined,tag)
  }
  const server=createServer((req,res)=>handle(req,res).catch(()=>res.writeHead(500).end()))
  try{
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    host='127.0.0.1:'+server.address().port
    url='http://'+host
  }catch(error){rmSync(dir,{recursive:true});throw error}
  async function shutdown(){
    const done=once(server,'close')
    server.close()
    server.closeAllConnections()
    await done
    rmSync(dir,{recursive:true})
  }
  return {url,stats,reset,close:()=>closed??=shutdown()}
}
