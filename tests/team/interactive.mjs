// Browser-facing loopback adapter for the disposable three-device session.
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {pathToFileURL} from 'node:url'
import {createSession} from './session.mjs'

const limit = 256*1024
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
const one = values => values?.length === 1 ? values[0] : undefined

function send(res,status,value={error:status},type='application/json') {
  const body = type === 'application/json' ? JSON.stringify(value) : value
  res.writeHead(status,{
    'Content-Type':type+'; charset=utf-8',
    'Content-Security-Policy':policy,
    'Cache-Control':'no-store',
    'Cross-Origin-Resource-Policy':'same-origin',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY',
    'Connection':'close'
  })
  res.end(body)
}

function parse(bytes) {
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const body = JSON.parse(text)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  // Flat commands only. Detect duplicate keys even when their spelling is escaped.
  let fields = 0, quoted = false
  for (let i=0;i<text.length;i++) {
    if (quoted && text[i]==='\\') i++
    else if (text[i]==='"') quoted = !quoted
    else if (!quoted && text[i]===':') fields++
  }
  if (fields !== Object.keys(body).length) return null
  const {action,index,before,text:value} = body
  if (action === 'state' && fields === 1) return body
  if (!Number.isInteger(index) || index < 0 || index > 2) return null
  if ((action === 'toggle' || action === 'revoke') && fields === 2) return body
  if (action === 'edit' && fields === 4 &&
      [before,value].every(s=>typeof s === 'string' && s.isWellFormed())) return body
  return null
}

export async function startInteractive() {
  const csrf = randomBytes(32).toString('hex')
  const asset = name => readFile(new URL(name,import.meta.url),'utf8')
  const files = new Map([
    ['/',[(await asset('interactive.html')).replaceAll('__CSRF__',csrf),'text/html']],
    ['/interactive.js',[await asset('interactive.js'),'text/javascript']],
    ['/interactive.css',[await asset('interactive.css'),'text/css']]
  ])
  const session = await createSession()
  let host, url
  async function handle(req,res) {
    const h = req.headersDistinct
    if (!host || one(h.host) !== host) return send(res,403)
    if (h['sec-fetch-site'] && !['same-origin','none'].includes(one(h['sec-fetch-site']))) return send(res,403)
    if (h.origin && one(h.origin) !== url) return send(res,403)
    if (req.method === 'GET' && files.has(req.url)) return send(res,200,...files.get(req.url))
    if (req.url !== '/api') return send(res,404)
    if (req.method !== 'POST') return send(res,405)
    if (one(h.origin) !== url || one(h['x-csrf-token']) !== csrf) return send(res,403)
    if (h['content-encoding'] || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(one(h['content-type'])))
      return send(res,415)
    if (Number(req.headers['content-length']) > limit) return send(res,413)
    const chunks = []
    let size = 0, body
    try {
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        size += chunk.length
        if (size > limit) return send(res,413)
        chunks.push(chunk)
      }
      body = parse(Buffer.concat(chunks))
    } catch { return send(res,400) }
    if (!body) return send(res,400)
    send(res,200,await session.run(body))
  }
  const pending = new Set()
  const server = createServer({requestTimeout:10000,headersTimeout:5000},(req,res)=>{
    const task = handle(req,res).catch(error=>{
      if (res.headersSent) return res.destroy()
      send(res,[400,403,409].includes(error?.status) ? error.status : 500)
    })
    pending.add(task)
    task.finally(()=>pending.delete(task))
  })
  server.setTimeout(10000)
  server.maxConnections = 32
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    host = '127.0.0.1:'+server.address().port
    url = 'http://'+host
  } catch (error) {
    await session.close()
    throw error
  }
  let stopping
  async function stop() {
    await new Promise(resolve=>server.close(resolve))
    await Promise.allSettled(pending)
    await session.close()
  }
  return {url,close:async()=>stopping ??= stop()}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const app = await startInteractive()
    const stop = () => app.close().catch(()=>{ process.exitCode = 1 })
    process.once('SIGTERM',stop)
    process.once('SIGINT',stop)
    process.stdout.write(app.url+'\n')
  } catch { process.exitCode = 1 }
}
