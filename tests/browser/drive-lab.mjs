// Local fixture only. Transform responses in memory, never the distribution.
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

function instrument(source) {
  source = replaceOnce(source,'function clearDrive(){','function clearDrive(){\n  closePanel()')
  const star = "if(current.access==='owner'){\n          const star=button("
  source = replaceOnce(source,star,`if(current.access==='owner'){
          const bound=current
          if(labOwners.has(bound) && eligible(bound,e)){
            const active=()=>current===bound&&!bound.locked&&!$('drive').hidden
            row.append(button('Éditer une copie',()=>{
              if(active()) return editCopy(bound,e,active,()=>render())
            },'edit-copy'))
          }
          const star=button(`)
  return `import {editCopy,closePanel} from './documents/drive-panel.js'
import {eligible} from './documents/drive-copy.js'
import {setupLab} from './lab.js'
const labOwners=new WeakSet()
${source}
await setupLab({registerSession,activate,lock,render,labOwners})
`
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

async function serve(req,res,host) {
  const h = req.headersDistinct
  if (h.host?.length !== 1 || h.host[0] !== host ||
      (h.origin && (h.origin.length !== 1 || h.origin[0] !== 'http://'+host)) ||
      (h['sec-fetch-site'] && !['same-origin','none'].includes(h['sec-fetch-site'][0])))
    return res.writeHead(403).end()
  if (req.method !== 'GET') return res.writeHead(405).end()
  const path = req.url
  const lab = ['/?documents=1','/app.js?documents=1','/accounts.js?documents=1','/account-kit.js?documents=1'].includes(path)
  const name = (lab ? path.split('?')[0] : path).slice(1) || 'index.html'
  if (!path.startsWith('/') || !/^(?:[A-Za-z0-9_-]+\.(?:js|html|css|png|webmanifest)|documents\/[A-Za-z0-9_-]+\.(?:js|css))$/.test(name))
    return res.writeHead(404).end()
  const url = name === 'lab.js' ? new URL('./drive-fixture.js',import.meta.url) : new URL(name,portable)
  let body = await read(url)
  if (lab && name === 'index.html') {
    // accounts.js must import exactly the same module as the main entrypoint.
    body = replaceOnce(body.toString(),'src="./app.js"','src="./app.js?documents=1"')
    body = replaceOnce(body,'src="./accounts.js"','src="./accounts.js?documents=1"')
    body = replaceOnce(body,'</head>','  <link rel="stylesheet" href="./documents/drive-panel.css">\n</head>')
  } else if (lab && name === 'accounts.js') {
    body = replaceOnce(body.toString(),"from './app.js'","from './app.js?documents=1'")
    body = replaceOnce(body,"from './account-kit.js'","from './account-kit.js?documents=1'")
  } else if (lab && name === 'account-kit.js') {
    body = replaceOnce(body.toString(),"import('./app.js')","import('./app.js?documents=1')")
  } else if (lab && name === 'app.js') {
    body = instrument(body.toString())
  }
  res.writeHead(200,{'Content-Type':mime[name.split('.').at(-1)]})
  res.end(body)
}

export async function startDriveLab() {
  let host
  const server = createServer({headersTimeout:5000,requestTimeout:10000},(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',policy)
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    serve(req,res,host).catch(error=>{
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
  process.stdout.write(lab.url+'/?documents=1\n')
}
