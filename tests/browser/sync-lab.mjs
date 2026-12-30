// Loopback lab. The browser alone creates and opens the envelope.
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFile,realpath} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {startProvider} from './s3-provider.mjs'

const assets = new Set([
  '/crypto.js','/argon2.js','/s3.js','/native-journal.js',
  '/documents/sync.js','/documents/sync.css','/documents/sync-client.js','/documents/sync-drafts.js',
  '/documents/team-transfer.js','/documents/sync-archive.js','/documents/archive.js',
  '/documents/s3-store.js','/documents/documents.js','/documents/document-heads.js',
  '/documents/document-objects.js','/documents/text.js'
])
const id = () => randomBytes(32).toString('hex')
const one = values => values?.length === 1 ? values[0] : undefined

function validate(options) {
  const {directory,create,port} = options
  if (typeof directory !== 'string' || !isAbsolute(directory) ||
      typeof create !== 'boolean' || Object.keys(options).some(k=>!['directory','create','port'].includes(k)) ||
      (create ? !Number.isInteger(port) || port < 1024 || port > 65534 : port !== undefined))
    throw Error('Options invalides.')
}

export async function startSyncLab(options,shared) {
  let team,markTeamLab
  if (shared !== undefined && (options !== undefined || typeof shared?.teamSeed !== 'string' ||
      !isAbsolute(shared.teamSeed) || Object.keys(shared).join() !== 'teamSeed')) throw Error('Options invalides.')
  let store
  if (options !== undefined) {
    validate(options)
    const {openSyncStore} = await import('./sync-store.mjs')
    store = openSyncStore(options)
  }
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
      if (req.method === 'GET') {
        const bytes = store ? store.getEnvelope() : envelope
        return reply(bytes ? 200 : 404,bytes)
      }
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
      if (store) return reply(store.createEnvelope(Buffer.concat(chunks)) ? 201 : 412)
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
    let body = await readFile(file)
    if (team && req.url === '/') body = markTeamLab(body.toString('utf8'))
    if (store && req.url === '/') {
      body = body.toString('utf8')
        .replace('Laboratoire local','Laboratoire local persistant')
        .replace('Ce serveur local est temporaire.',
          'Les versions chiffrées restent sur ce poste après l’arrêt du serveur. Les brouillons restent dans ce navigateur.')
    }
    return reply(200,body,type+'; charset=utf-8')
  }

  const server = createServer({requestTimeout:10000,headersTimeout:5000},(req,res)=>{
    if (team?.matches(req.url)) return team.respond(req,res)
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
  let stopping
  async function stop() {
    try {
      const closed = new Promise(resolve=>{
        server.close(resolve)
        server.closeAllConnections()
      })
      await Promise.all([closed,provider?.close(),team?.close()])
    } finally {
      envelope = undefined
      if (store) store.close()
      else provider?.objects.clear()
    }
  }
  const close = () => stopping ??= stop()
  try {
    server.listen(store?.port ?? 0,'127.0.0.1')
    await once(server,'listening')
    host = '127.0.0.1:'+server.address().port
    url = 'http://'+host
    if (shared) {
      const api = await import('../team/browser-server.mjs')
      markTeamLab = api.markTeamLab
      team = await api.sharedTeam(shared.teamSeed,server.address().port)
    }
    provider = await startProvider(url,{http:true,persistent:store})
    config = JSON.stringify({baseUrl:provider.baseUrl,
      space:store?.space ?? id(),prefix:store?.prefix ?? 'guuu/v2/'+id()+'/'})
    return {url,close,provider,...(team ? {closeTeam:team.close} : {})}
  } catch (error) {
    await close()
    throw error
  }
}

function parse(args) {
  if (!args.length) return
  const [mode,directory,port] = args
  if (mode === '--init' && args.length === 3 && /^[1-9][0-9]{3,4}$/.test(port))
    return {directory,create:true,port:Number(port)}
  if (mode === '--resume' && args.length === 2) return {directory,create:false}
  throw Error('Arguments invalides.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2)
    const lab = args.length === 2 && args[0] === '--team'
      ? await startSyncLab(undefined,{teamSeed:args[1]})
      : await startSyncLab(parse(args))
    process.once('SIGINT',lab.close)
    process.once('SIGTERM',lab.close)
    process.stdout.write(lab.url+'\n')
  } catch {
    process.stderr.write('Démarrage refusé. Utilisez --init /nouveau/dossier PORT , --resume /dossier/existant ou --team /dossier/relay.json.\n')
    process.exitCode = 1
  }
}
