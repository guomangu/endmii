// Fournisseur de test à identifiants fictifs, uniquement sur la boucle locale.
import {createHash,createHmac,timingSafeEqual,X509Certificate} from 'node:crypto'
import {createServer as httpsServer} from 'node:https'
import {createServer as httpServer} from 'node:http'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'

const host = 'docs.s3.example.invalid'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const mac = (key,value) => createHmac('sha256',key).update(value).digest()
const xml = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

function certificate() {
  const cwd = mkdtempSync(join(tmpdir(),'documents-s3-'))
  try {
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,
      '-keyout','key.pem','-out','cert.pem'],{cwd,stdio:'ignore'})
    const cert = readFileSync(join(cwd,'cert.pem'))
    const spki = new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})
    const pin = createHash('sha256').update(spki).digest('base64')
    return {cert,key:readFileSync(join(cwd,'key.pem')),pin}
  } finally { rmSync(cwd,{recursive:true,force:true}) }
}

// Sous-ensemble SigV4 émis par le pilote : corps signé et requête déjà canonique.
function authorized({headers:h,method,url},bytes) {
  const stamp = h['x-amz-date']
  if (!/^\d{8}T\d{6}Z$/.test(stamp) || h['x-amz-content-sha256'] !== digest(bytes)) return false
  const scope = [stamp.slice(0,8),'eu-west-1','s3','aws4_request']
  const names = ['host','if-match','if-none-match','x-amz-content-sha256','x-amz-date']
    .filter(name => h[name] !== undefined)
  const signed = names.join(';')
  const prefix = 'AWS4-HMAC-SHA256 Credential=TESTKEY/'+scope.join('/')+
    ', SignedHeaders='+signed+', Signature='
  if (!h.authorization?.startsWith(prefix)) return false
  const signature = h.authorization.slice(prefix.length)
  if (!/^[a-f0-9]{64}$/.test(signature)) return false
  const [path,query=''] = url.split('?')
  const canonical = [method,path,query,names.map(k=>k+':'+h[k]+'\n').join(''),signed,h['x-amz-content-sha256']].join('\n')
  const payload = ['AWS4-HMAC-SHA256',stamp,scope.join('/'),digest(canonical)].join('\n')
  const key = scope.reduce(mac,'AWS4TESTSECRET')
  return timingSafeEqual(mac(key,payload),Buffer.from(signature,'hex'))
}

function list(objects,params) {
  const prefix = params.get('prefix') ?? ''
  const start = Number(params.get('continuation-token') ?? 0)
  const size = Number(params.get('max-keys') ?? 1000)
  if (!Number.isSafeInteger(start) || start<0 || !Number.isInteger(size) || size<1 || size>1000)
    throw Error('Pagination invalide')
  const keys = [...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
  const page = keys.slice(start,start+size)
  const next = start+page.length
  const more = next<keys.length
  return '<ListBucketResult><Prefix>'+xml(prefix)+'</Prefix><KeyCount>'+page.length+
    '</KeyCount><IsTruncated>'+more+'</IsTruncated>'+
    (more ? '<NextContinuationToken>'+next+'</NextContinuationToken>' : '')+
    page.map(path=>{
      const {bytes,etag} = objects.get(path)
      return '<Contents><Key>'+xml(path)+'</Key><Size>'+bytes.length+'</Size><ETag>'+etag+'</ETag></Contents>'
    }).join('')+'</ListBucketResult>'
}

function scopedLimit(req,root) {
  const {method,url,headers:h} = req
  if (method === 'GET' && url.startsWith('/?')) {
    const params = new URLSearchParams(url.slice(2))
    const prefix = params.get('prefix')
    const token = params.get('continuation-token')
    if (params.get('list-type') !== '2' || !/^[1-9]\d{0,2}$|^1000$/.test(params.get('max-keys')) ||
        (token !== null && !/^[1-9]\d{0,9}$/.test(token)) ||
        params.size !== (token === null ? 3 : 4) || !prefix?.startsWith(root) ||
        (prefix !== root && !/^[a-f0-9]{64}\/revisions\/$/.test(prefix.slice(root.length)))) return -1
    const canonical = [...params].map(([k,v]) => k+'='+encodeURIComponent(v)).sort().join('&')
    return url === '/?'+canonical ? 0 : -1
  }
  if (!url.startsWith('/'+root)) return -1
  const key = url.slice(root.length+1)
  const probe = /^probes\/[a-f0-9]{64}$/.test(key)
  const head = /^[a-f0-9]{64}\/head$/.test(key)
  const limit = probe ? 32 : head ? 1024 :
    /^[a-f0-9]{64}\/revisions\/[a-f0-9]{64}$/.test(key) ? 65536+29 :
    /^[a-f0-9]{64}\/blocks\/[a-f0-9]{64}\/(?:[0-9]|1[0-5])$/.test(key) ? 4*1024**2+29 : -1
  if (limit < 0) return -1
  if (method === 'GET' || method === 'HEAD') return 0
  if (method !== 'PUT') return -1
  const create = h['if-none-match'], match = h['if-match']
  if (create === '*' && match === undefined) return limit
  if ((head || probe) && create === undefined && /^"[a-f0-9]{64}"$/.test(match)) return limit
  return -1
}

export async function startProvider(origin,{http=false,persistent}={}) {
  if (persistent && (!Number.isInteger(persistent.port) || persistent.port<1 || persistent.port>65534 ||
      !/^guuu\/v2\/[a-f0-9]{64}\/$/.test(persistent.prefix) || !/^[a-f0-9]{64}$/.test(persistent.space)))
    throw Error('Configuration de stockage invalide')
  const root = persistent && persistent.prefix+'documents/v1/'+persistent.space+'/'
  const objects = persistent ? persistent.objects : new Map()
  const probes = new Map()
  const state = {ignoreCreate:false,ignoreMatch:false,hideETag:false,loseNextHead:false,preflights:0}
  const {key,cert,pin} = http ? {} : certificate()
  const createServer = http ? httpServer : httpsServer
  const server = createServer({key,cert},async (req,res)=>{
    const respond = (status,body) => { res.writeHead(status); res.end(body) }
    try {
      const h = req.headers
      const port = server.address().port
      const allowed = http ? ['127.0.0.1:'+port] : [host,host+':'+port]
      if (h.origin!==origin || !allowed.includes(h.host)) return respond(403)
      res.setHeader('Access-Control-Allow-Origin',origin)
      res.setHeader('Cache-Control','no-store')
      if (req.method==='OPTIONS') {
        state.preflights++
        res.setHeader('Access-Control-Allow-Methods','GET, PUT, HEAD')
        res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, If-Match, If-None-Match, X-Amz-Date, X-Amz-Content-Sha256')
        res.setHeader('Access-Control-Allow-Private-Network','true')
        return respond(204)
      }
      const limit = persistent ? scopedLimit(req,root) : 8*1024**2
      if (limit < 0) return respond(403)
      if (Number(h['content-length']) > limit) return respond(413)
      const chunks = []
      let total = 0
      for await (const chunk of req) {
        total += chunk.length
        if (total > limit) return respond(413)
        chunks.push(chunk)
      }
      const bytes = Buffer.concat(chunks)
      // Le banc HTTP réécrit seulement la destination après signature.
      const signed = http ? {headers:{...h,host},method:req.method,url:req.url} : req
      if (!authorized(signed,bytes)) return respond(403)
      if (persistent && !persistent.getEnvelope()) return respond(403)
      const url = new URL(req.url,'https://'+host)
      const path = decodeURIComponent(url.pathname.slice(1))
      if (!path && req.method==='GET' && url.searchParams.get('list-type')==='2') {
        res.setHeader('Content-Type','application/xml')
        return respond(200,list(objects,url.searchParams))
      }
      if (!path) return respond(400)
      const probe = /\/probes\/[a-f0-9]{64}$/.test(path)
      const table = probe ? probes : objects
      if (req.method==='PUT' && (probe ? bytes.length!==32 : persistent && bytes.length<29)) return respond(400)
      // CAS sans suspension entre lecture et remplacement.
      const previous = table.get(path)
      if (!state.hideETag) res.setHeader('Access-Control-Expose-Headers','ETag')
      if (h['if-none-match']==='*' && previous && (persistent || !state.ignoreCreate)) return respond(412)
      if (h['if-match'] && h['if-match']!==previous?.etag && (persistent || !state.ignoreMatch)) return respond(412)
      if (req.method==='PUT') {
        const etag = '"'+digest(bytes)+'"'
        if (probe && !previous && probes.size>=128) probes.delete(probes.keys().next().value)
        table.set(path,{bytes,etag})
        if (state.loseNextHead && path.endsWith('/head')) {
          state.loseNextHead = false
          return req.socket.destroy()
        }
        res.setHeader('ETag',etag)
        return respond(200)
      }
      if (!['GET','HEAD'].includes(req.method)) return respond(405)
      if (!previous) return respond(404)
      res.setHeader('Content-Length',previous.bytes.length)
      res.setHeader('ETag',previous.etag)
      return respond(200,previous.bytes)
    } catch {
      if (!res.headersSent) respond(400)
      else res.destroy()
    }
  })
  server.listen(persistent ? persistent.port+1 : 0,'127.0.0.1')
  await once(server,'listening')
  const port = server.address().port
  const baseUrl = http ? 'http://127.0.0.1:'+port : 'https://'+host
  return {port,baseUrl,pin,objects,state,close:()=>new Promise(resolve=>{
    server.close(resolve)
    server.closeAllConnections()
  })}
}
