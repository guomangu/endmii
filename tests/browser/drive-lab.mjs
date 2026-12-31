// Local fixture only. Only the dedicated HTML entry includes the test bootstrap.
import {once} from 'node:events'
import {constants} from 'node:fs'
import {open,realpath} from 'node:fs/promises'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'

const portable = new URL('../../portable/',import.meta.url)
const mime = {js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',webmanifest:'application/manifest+json'}
const policy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' blob:", "img-src 'self' data: blob:", "worker-src 'self' blob:",
  "media-src 'self' blob:", "font-src 'self' data:", "manifest-src 'self'",
  "frame-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"
].join('; ')

function replaceOnce(source,anchor,replacement) {
  const parts = source.split(anchor)
  if (parts.length !== 2) throw Error('Unexpected Drive revision')
  return parts.join(replacement)
}

async function read(url) {
  const path = fileURLToPath(url)
  if (await realpath(path) !== path) throw Error('Unexpected path')
  const file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!(await file.stat()).isFile()) throw Error('Unexpected file')
    return await file.readFile()
  } finally { await file.close() }
}

// Only a dedicated launcher with a local private station can register this
// route. Authentication is independent from the in-memory S3 credentials.
async function provision(req,res,host,station) {
  const h=req.headersDistinct
  if(req.method!=='POST' || h.origin?.[0]!=='http://'+host ||
      h['content-type']?.length!==1 || h['content-type'][0]!=='application/json' ||
      h.authorization?.length!==1 || !/^Bearer [0-9a-f]{64}$/.test(h.authorization[0]))
    return res.writeHead(403).end()
  if(h['x-guuu-catalog']?.length!==1 || h['x-guuu-catalog'][0]!=='2')
    return res.writeHead(426,{'Upgrade':'GUUU-Catalog/2'}).end('Catalogue obsolète. Mettez le client à jour.')
  const chunks=[]
  let length=0
  for await(const chunk of req){
    length+=chunk.length
    if(length>4096)return res.writeHead(413).end()
    chunks.push(chunk)
  }
  try{
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
    const result=await station(h.authorization[0].slice(7),data)
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify(result))
  }catch(error){res.writeHead(error.code==='CONFLICT'?409:403).end()}
}

async function serve(req,res,host,station) {
  const h = req.headersDistinct
  if (h.host?.length !== 1 || h.host[0] !== host ||
      (h.origin && (h.origin.length !== 1 || h.origin[0] !== 'http://'+host)) ||
      (h['sec-fetch-site'] && !['same-origin','none'].includes(h['sec-fetch-site'][0])))
    return res.writeHead(403).end()
  if(station && req.url==='/drive-team')return provision(req,res,host,station)
  if(!station && req.url.startsWith('/documents/drive-team.'))return res.writeHead(404).end()
  if (req.method !== 'GET') return res.writeHead(405).end()
  const path = req.url
  const lab = path === '/drive-lab.html'
  const name = lab || path === '/?documents=1' || path === '/' ? 'index.html' : path.slice(1)
  if (!path.startsWith('/') || !/^(?:[A-Za-z0-9_-]+\.(?:js|html|css|png|webmanifest)|documents\/[A-Za-z0-9_-]+\.(?:js|css))$/.test(name))
    return res.writeHead(404).end()
  const url = name === 'lab.js' ? new URL('./drive-fixture.js',import.meta.url) : new URL(name,portable)
  let body = await read(url)
  if (lab) {
    const team=station?'  <link rel="stylesheet" href="./documents/drive-team.css" data-team-lab="v1">\n':''
    body = replaceOnce(body.toString(),'</head>',
      team+'  <link rel="stylesheet" href="./documents/drive-panel.css">\n'+
      '  <script type="module" src="./lab.js" data-drive-lab="v1"></script>\n</head>')
  }
  res.writeHead(200,{'Content-Type':mime[name.split('.').at(-1)]})
  res.end(body)
}

export async function startDriveLab(station) {
  let host
  const server = createServer({headersTimeout:5000,requestTimeout:10000},(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',policy)
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    serve(req,res,host,station).catch(error=>{
      if (res.headersSent) return res.destroy()
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end()
    })
  })
  server.maxConnections = 64
  server.setTimeout(10000)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  host = '127.0.0.1:'+server.address().port
  return {url:'http://'+host,close:()=>new Promise(resolve=>server.close(resolve))}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lab = await startDriveLab()
  process.once('SIGINT',lab.close)
  process.once('SIGTERM',lab.close)
  process.stdout.write(lab.url+'/drive-lab.html\n')
}
