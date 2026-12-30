// Synthetic loopback laboratory only. Browser clients are deliberately excluded.
import {createServer} from 'node:http'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'
import {openStore} from './store.mjs'

const limit = 1024 * 1024
const routes = new Set(['/roster','/presence','/append','/initialize','/snapshot','/latest', '/pull', '/revoke', '/rotate', '/invite', '/cancel', '/accept'])
const decode = bytes => JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes))

// Requests are flat. JSON.parse alone silently drops duplicate names, allowing
// an extra plaintext value to accompany an otherwise valid signed envelope.
function parseRequest(bytes) {
  const text = new TextDecoder('utf-8', {fatal:true}).decode(bytes)
  const body = JSON.parse(text)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('Invalid envelope')
  let count = 0, quoted = false
  for (let i=0; i<text.length; i++) {
    if (quoted && text[i]==='\\') i++
    else if (text[i]==='"') quoted = !quoted
    else if (!quoted && text[i]===':') count++
  }
  if (count !== Object.keys(body).length) throw Error('Ambiguous envelope')
  return body
}

function send(res, status, result = {error:status}) {
  res.writeHead(status, {
    'Content-Type':'application/json',
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
    'Connection':'close'
  })
  res.end(JSON.stringify(result))
}

async function handle(req, res, store, host) {
  const headers = req.headersDistinct
  if (headers.host?.length !== 1 || headers.host[0] !== host || headers.origin)
    return send(res,403)
  if (req.method !== 'POST') return send(res,405)
  if (!routes.has(req.url)) return send(res,404)
  const auth = headers.authorization
  const token = auth?.length === 1 && /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(auth[0])?.[1]
  if (!token) return send(res,403)
  if (headers['content-type']?.length !== 1 ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']) ||
      headers['content-encoding']) return send(res,415)
  const cap=['/presence','/roster'].includes(req.url)?4096:limit
  if (Number(req.headers['content-length']) > cap) return send(res,413)
  let size = 0, body
  const chunks = []
  try {
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length
      if (size > cap) return send(res,413)
      chunks.push(chunk)
    }
    body = parseRequest(Buffer.concat(chunks))
  } catch {
    return send(res,400)
  }
  const result = store[req.url.slice(1)](token,body)
  send(res,200,result ?? {})
}

export async function startRelay(path,seeds=[],restored=false,persistence) {
  if (!Array.isArray(seeds)) throw Error('Invalid seed list')
  const store = openStore(path,persistence)
  let host
  const server = createServer({requestTimeout:10000,headersTimeout:5000}, (req,res) => {
    handle(req,res,store,host).catch(error => {
      if (res.headersSent) return res.destroy()
      send(res,[400,403,409,507].includes(error?.status) ? error.status : 500)
    })
  })
  server.maxConnections = 32
  server.setTimeout(10000)
  try {
    // Never replay provisioned identities on a quarantined snapshot.
    if (!restored) for (const row of seeds) store.seed(row)
    persistence?.ready()
    if (restored) store.reconcileRestore()
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    host = '127.0.0.1:' + server.address().port
  } catch (error) {
    store.close()
    throw error
  }
  return {
    url:'http://' + host,
    async close() {
      await new Promise(resolve => server.close(resolve))
      store.close()
    }
  }
}

async function main() {
  const restored = process.argv.length === 4 && process.argv[3] === '--restored'
  if (!restored && process.argv.length !== 3) throw Error('Database path required')
  const parts = []
  let size = 0
  for await (const chunk of process.stdin) {
    const newline = chunk.indexOf(10)
    const part = newline < 0 ? chunk : chunk.subarray(0,newline)
    size += part.length
    if (size > limit) throw Error('Seed list too large')
    parts.push(part)
    if (newline >= 0) break
  }
  const relay = await startRelay(process.argv[2],decode(Buffer.concat(parts)),restored)
  process.once('SIGTERM',() => relay.close().catch(() => { process.exitCode = 1 }))
  process.stdout.write(relay.url + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { process.exitCode = 1 })
