// Ephemeral loopback lab. The browser alone creates and opens the envelope.
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFile,realpath} from 'node:fs/promises'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {startProvider} from './s3-provider.mjs'

const assets = new Set([
  '/crypto.js','/argon2.js','/s3.js','/native-journal.js',
  '/documents/sync.js','/documents/sync.css','/documents/sync-client.js','/documents/sync-drafts.js',
  '/documents/s3-store.js','/documents/documents.js','/documents/document-heads.js',
  '/documents/document-objects.js','/documents/text.js'
])
const id = () => randomBytes(32).toString('hex')
const one = values => values?.length === 1 ? values[0] : undefined

export async function startSyncLab() {
  let provider, url, host, config, envelope
  async function handle(req,res) {
    const reply = (status,data,type='application/octet-stream') => {
      res.writeHead(status,{'Content-Type':type})
      res.end(data)
    }
    const h = req.headersDistinct
    if (!provider || one(h.host) !== host || (h.origin && one(h.origin) !== url) ||
        (h['sec-fetch-site'] && !['same-origin','none'].includes(one(h['sec-fetch-site']))))
      return reply(403)
    if (req.url === '/envelope') {
      if (req.method === 'GET') return reply(envelope ? 200 : 404,envelope)
      if (req.method !== 'PUT') return reply(405)
      if (one(h.origin) !== url) return reply(403)
      if (one(h['if-none-match']) !== '*' || h['if-match']) return reply(400)
      if (h['content-encoding']) return reply(415)
      if (Number(one(h['content-length'])) > 184) return reply(413)
      const chunks = []
      let size = 0
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        size += chunk.length
        if (size > 184) return reply(413)
        chunks.push(chunk)
      }
      if (size !== 184) return reply(400)
      // No await between the existence check and publication.
      if (envelope) return reply(412)
      envelope = Buffer.concat(chunks)
      return reply(201)
    }
    if (req.method !== 'GET') return reply(405)
    if (req.url === '/config.json') return reply(200,config,'application/json')
    if (req.url !== '/' && !assets.has(req.url)) return reply(404)
    const path = req.url === '/' ? '/documents/sync.html' : req.url
    const file = fileURLToPath(new URL('../../portable'+path,import.meta.url))
    if (await realpath(file) !== file) return reply(403)
    const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html'
    return reply(200,await readFile(file),type+'; charset=utf-8')
  }

  const server = createServer({requestTimeout:10000,headersTimeout:5000},(req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "+
      "style-src 'self'; connect-src 'self' "+(provider?.baseUrl ?? '')+
      "; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Connection','close')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    handle(req,res).catch(error=>{
      if (res.headersSent) return res.destroy()
      res.writeHead(error.code === 'ENOENT' ? 404 : 400).end()
    })
  })
  server.maxConnections = 32
  server.setTimeout(10000)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  host = '127.0.0.1:'+server.address().port
  url = 'http://'+host
  try {
    provider = await startProvider(url,{http:true})
    config = JSON.stringify({baseUrl:provider.baseUrl,space:id(),prefix:'guuu/v2/'+id()+'/'})
  } catch (error) {
    server.close()
    throw error
  }
  async function close() {
    await Promise.all([provider.close(),new Promise(resolve=>{
      server.close(resolve)
      server.closeAllConnections()
    })])
    envelope = undefined
    provider.objects.clear()
  }
  return {url,close,provider}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lab = await startSyncLab()
  process.once('SIGINT',lab.close)
  process.once('SIGTERM',lab.close)
  process.stdout.write(lab.url+'\n')
}
