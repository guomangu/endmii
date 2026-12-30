// Loopback only. The public directory and synthetic relay credentials stay
// separate from the browser kits. No static file server or dynamic imports.
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {constants} from 'node:fs'
import {open,readFile,realpath} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {basename,isAbsolute} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {pipeline} from 'node:stream/promises'
import {startRelay} from './relay.mjs'
import {browserState} from './browser-state.mjs'

const limit=1024*1024
const invitations=new Set(['/invite','/accept','/cancel'])
const routes=new Set([...invitations,'/roster','/presence','/append','/initialize','/snapshot','/latest','/pull','/revoke','/rotate'])
const one=values=>values?.length===1 ? values[0] : undefined
function check(ok){
  if(!ok) throw Error('Configuration du laboratoire refusée.')
}

async function readSeeds(path){
  check(isAbsolute(path) && basename(path)==='relay.json' && await realpath(path)===path)
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await file.stat()
    check(stat.isFile() && stat.size<=16384 && stat.nlink===1 &&
      stat.uid===process.getuid() && !(stat.mode&0o077))
    const rows=JSON.parse(await file.readFile('utf8'))
    check(Array.isArray(rows) && [4,5].includes(rows.length))
    const roles=new Map([['admin','admin'],['alice','editor'],['bob','editor'],['reader','reader']])
    if(rows.length===5) roles.set('commenter','commenter')
    const names=['org','space','doc','device','role','token','publicKey']
    let selective=false,members
    for(const row of rows){
      if(row?.device==='admin' && row.selective===true){
        selective=true
        delete row.selective
        members=row.members
        delete row.members
      }
      check(row && Object.keys(row).length===names.length &&
        names.every(name=>Object.hasOwn(row,name) && typeof row[name]==='string'))
      check(row.org==='atelier' && row.space===rows[0].space && /^[a-f0-9]{64}$/.test(row.doc) &&
        row.doc===rows[0].doc && roles.get(row.device)===row.role && roles.delete(row.device))
      check(/^[A-Za-z0-9._~+/-]{16,510}={0,2}$/.test(row.token))
    }
    for(const name of ['publicKey','token']) check(new Set(rows.map(row=>row[name])).size===rows.length)
    // Fresh recovery spaces must resume their verified database, never start from relay.json.
    check(rows[0].space==='essai')
    if(members!==undefined) check(rows.length===5)
    return {rows,selective,members}
  }finally{ await file.close() }
}

export const markTeamLab=html=>html.replace('<html ', '<html data-team-lab="local" ')

async function assets(shared){
  const base=new URL('../../portable/team/',import.meta.url)
  const html=await readFile(new URL('browser.html',base),'utf8')
  const {build}=createRequire(new URL('../studio/package.json',import.meta.url))('esbuild')
  const result=await build({
    absWorkingDir:fileURLToPath(base),entryPoints:['browser.js'],
    bundle:true,write:false,platform:'browser',target:'chrome130',format:'esm',
    legalComments:'eof',logLevel:'silent',metafile:true
  })
  check(result.outputFiles.length===1 && Object.values(result.metafile.outputs).every(out=>!out.imports.length))
  let viewer
  return new Map([
    ['/team-pdf.html',()=>viewer??=buildViewer(build)],
    [shared?'/team/':'/', ['text/html',shared?markTeamLab(html):html]],
    ['/browser.css',['text/css',await readFile(new URL('browser.css',base))]],
    ['/browser.js',['text/javascript',result.outputFiles[0].contents]]
  ])
}

async function browserHandler(seedPath,options,shared){
  const resume=options && !options.create
  if(resume) check(seedPath===undefined)
  const {rows:seeds,selective,members}=resume ? {rows:[]} : await readSeeds(seedPath)
  check(!selective || options?.create===true)
  const files=await assets(shared)
  const state=options && browserState({...options,selective,members})
  const relay=await startRelay(state?.path??':memory:',seeds,options?.restored===true,state)
  const comments=state ? state.comments : seeds.length===5
  let url,host,stopped
  async function handle(req,res){
    function fail(status){
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify({error:status}))
    }
    const h=req.headersDistinct
    if(!host || one(h.host)!==host || h.origin && one(h.origin)!==url ||
        h['sec-fetch-site'] && !['none','same-origin'].includes(one(h['sec-fetch-site']))) return fail(403)
    if(req.method==='GET'){
      const asset=files.get(req.url)
      if(!asset) return fail(404)
      if(req.url==='/team-pdf.html'){
        if(one(h['sec-fetch-dest'])!=='iframe') return fail(403)
        const {body,policy}=await asset()
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy})
        return res.end(body)
      }
      res.writeHead(200,{'Content-Type':asset[0]+'; charset=utf-8'})
      return res.end(asset[1])
    }
    if(req.method!=='POST') return fail(405)
    if(!routes.has(req.url)) return fail(404)
    if((req.url==='/rotate' && state?.selective) || (req.url==='/roster' && !state?.selective)) return fail(403)
    if(req.url==='/presence' && !comments) return fail(403)
    const auth=one(h.authorization)
    if(one(h.origin)!==url || !/^Bearer [A-Za-z0-9._~+/-]{16,510}={0,2}$/.test(auth)) return fail(403)
    if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(one(h['content-type'])) ||
        h['content-encoding']) return fail(415)
    const cap=invitations.has(req.url) || ['/presence','/revoke','/roster'].includes(req.url) ? 4096 : limit
    if(Number(one(h['content-length']))>cap) return fail(413)
    const chunks=[]
    let size=0
    for await(const chunk of req.iterator({destroyOnReturn:false})){
      size+=chunk.length
      if(size>cap) return fail(413)
      chunks.push(chunk)
    }
    const body=Buffer.concat(chunks)
    if(invitations.has(req.url) || req.url==='/revoke'){
      let data
      try{ data=JSON.parse(body.toString('utf8')) }catch{ return fail(400) }
      if(req.url==='/revoke'){
        if(data?.device!=='admin' || (!state?.selective && !['bob','guest'].includes(data.target))) return fail(403)
      }else if(state?.members){
        if(data?.generation!==1 || (req.url!=='/accept' && data.device!=='admin')) return fail(403)
        if(req.url!=='/cancel'){
          const member=state.members.find(m=>m.device===(req.url==='/invite'?data.target:data.device))
          if(!member || member.subject!==data.subject) return fail(403)
          if(req.url==='/invite' && (data.role!==member.role || data.publicKey!==member.publicKey)) return fail(403)
        }
      }else{
        if(!comments || data?.epoch!==1 || data.generation!==1 ||
          data.device!==(req.url==='/accept'?'guest':'admin')) return fail(403)
        if(req.url!=='/cancel' && data.subject!=='Camille-test') return fail(403)
        if(req.url==='/invite' && (data.target!=='guest' || data.role!=='commenter')) return fail(403)
      }
    }
    // Legacy four-device labs have no separately provisioned comment keys.
    if(!comments){
      try{
        if(JSON.parse(body.toString('utf8'))?.channel==='comment') return fail(403)
      }catch{ return fail(400) }
    }
    // Forward exact bytes. The relay validates flat envelopes, duplicate
    // fields, signatures, authorization and epoch before any persistence.
    if(stopped) return fail(503)
    const response=await fetch(relay.url+req.url,{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},
      body,redirect:'error',signal:AbortSignal.timeout(10000)
    })
    res.writeHead(response.status,{'Content-Type':'application/json'})
    await pipeline(response.body,res)
  }
  function respond(req,res){
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Connection','close')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    handle(req,res).catch(()=>{
      if(res.headersSent) return res.destroy()
      res.writeHead(502,{'Content-Type':'application/json'}).end('{"error":502}')
    })
  }
  return {
    port:state?.port??0,
    attach(port,store){
      check(state && (!options.create || state.port===port) && state.quarantined===false && state.blocked===false)
      store.bindTeam(state.identity,options.create)
    },
    bind(port){host='127.0.0.1:'+port;url='http://'+host;return url},
    matches:path=>files.has(path)||routes.has(path),
    respond,
    close:()=>stopped??=relay.close()
  }
}

export async function sharedTeam(seedPath,port,options,store){
  check(Boolean(options)===Boolean(store))
  const handler=await browserHandler(seedPath,options,true)
  try{
    if(options) handler.attach(port,store)
    handler.bind(port)
    return handler
  }catch(error){
    await handler.close()
    throw error
  }
}

export async function startBrowserServer(seedPath,options){
  const handler=await browserHandler(seedPath,options,false)
  const server=createServer({requestTimeout:10000,headersTimeout:5000},handler.respond)
  let url
  server.maxConnections=32
  server.setTimeout(10000)
  try{
    server.listen(handler.port,'127.0.0.1')
    await once(server,'listening')
    url=handler.bind(server.address().port)
  }catch(error){
    await handler.close()
    throw error
  }
  let stopping
  function close(){
    return stopping??=new Promise(resolve=>{
      server.close(resolve)
      server.closeAllConnections()
    }).then(handler.close)
  }
  return {url,close}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [mode,directory,port,path]=process.argv.slice(2)
    let server
    if(process.argv.length===3) server=await startBrowserServer(mode)
    else if(process.argv.length===6 && mode==='--init' && /^[1-9][0-9]{3,4}$/.test(port))
      server=await startBrowserServer(path,{directory,create:true,port:Number(port)})
    else if(process.argv.length===4 && ['--resume','--restored'].includes(mode))
      server=await startBrowserServer(undefined,{directory,create:false,restored:mode==='--restored'})
    else check(false)
    process.once('SIGTERM',server.close)
    process.once('SIGINT',server.close)
    process.stdout.write(server.url+'\n')
  }catch{
    process.stderr.write('Démarrage refusé. Vérifiez les dépendances, les chemins absolus, le port et les droits privés du laboratoire.\n')
    process.exitCode=1
  }
}

// Serve an isolated viewer without any runtime subrequests. Only the bundled
// script and stylesheet identified by these exact hashes may run.
async function buildViewer(build){
  const dir=new URL('../studio/',import.meta.url)
  const [bundle,css]=await Promise.all([build({
    absWorkingDir:fileURLToPath(dir),entryPoints:['viewer.js'],write:false,bundle:true,
    platform:'browser',format:'iife',target:'chrome130',legalComments:'eof',
    define:{'import.meta.url':'document.baseURI'}
  }),readFile(new URL('studio.css',dir),'utf8')])
  const code=bundle.outputFiles[0].text
  check(!/<\/script/i.test(code) && !/<\/style/i.test(css))
  const hash=text=>"'sha256-"+createHash('sha256').update(text).digest('base64')+"'"
  return {
    policy:`default-src 'none'; script-src ${hash(code)} 'wasm-unsafe-eval'; style-src ${hash(css)}; img-src data: blob:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-downloads`,
    body:`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PDF partagé</title><style>${css}</style><main id="pdf-root"></main><script>${code}</script></html>`
  }
}
