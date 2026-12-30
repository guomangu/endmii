// Loopback lab. The browser alone creates and opens the envelope.
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFile,realpath} from 'node:fs/promises'
import {dirname,isAbsolute,resolve,sep} from 'node:path'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {startProvider} from './s3-provider.mjs'

const assets = new Set([
  '/crypto.js','/argon2.js','/s3.js','/native-journal.js',
  '/documents/rich-image.js','/documents/rich.js','/documents/rich-editor.js','/documents/rich-editor.css',
  '/documents/sync.js','/documents/sync.css','/documents/sync-client.js','/documents/sync-drafts.js',
  '/documents/task-link.js','/documents/drive-transfer.js','/documents/team-transfer.js','/documents/sync-archive.js','/documents/archive.js',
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

function teamOptions(options,shared) {
  if (shared === undefined) return
  const {teamDirectory,teamSeed} = shared
  const seeded = !options || options.create
  if (Object.keys(shared).some(k=>!['teamDirectory','teamSeed'].includes(k)) ||
      (seeded ? typeof teamSeed !== 'string' || !isAbsolute(teamSeed) || resolve(teamSeed)!==teamSeed
        : teamSeed !== undefined)) throw Error('Options équipe invalides.')
  if (!options) {
    if (teamDirectory !== undefined) throw Error('Persistance personnelle requise.')
    return
  }
  const paths = [options.directory,teamDirectory,...(seeded ? [dirname(teamSeed)] : [])]
  for (const [i,path] of paths.entries()) {
    if (typeof path !== 'string' || !isAbsolute(path) || resolve(path)!==path || path===sep ||
        paths.slice(0,i).some(other=>path===other || path.startsWith(other+sep) || other.startsWith(path+sep)))
      throw Error('Chemins distincts requis.')
  }
  return {directory:teamDirectory,create:options.create,port:options.port}
}

// Offline only. The operator obtains the document ID from a trusted kit.
// Load SQLite modules on demand so the personal lab remains independent.
export function attachTeam(directory,teamDirectory,confirmation) {
  if (typeof confirmation !== 'string' || !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(confirmation)) throw Error('Document invalide.')
  const personal = {directory,create:false}
  const team = teamOptions(personal,{teamDirectory})
  const require = createRequire(import.meta.url)
  const {openSyncStore} = require('./sync-store.mjs')
  const {browserState} = require('../team/browser-state.mjs')
  const {openStore} = require('../team/store.mjs')
  const store = openSyncStore(personal)
  try {
    const state = browserState(team)
    const relay = openStore(state.path,state)
    try {
      state.ready()
      if (state.blocked !== false || state.quarantined !== false || confirmation !== state.doc+':'+state.identity.fingerprint)
        throw Error('Rattachement refusé.')
      store.attachTeam(state.identity)
      return {personalPort:store.port,teamPort:state.port}
    } finally { relay.close() }
  } finally { store.close() }
}

export async function startSyncLab(options,shared) {
  let team,markTeamLab,store,teamUnavailable=false
  if (options !== undefined) validate(options)
  const persistentTeam = teamOptions(options,shared)
  if (options !== undefined) {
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
    if (teamUnavailable && req.url === '/')
      body = body.toString('utf8').replace('<html ', '<html data-team-unavailable="true" ')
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
      "style-src 'self'; "+(req.url==='/'?"img-src data:; ":"")+"connect-src 'self' "+(provider?.baseUrl ?? '')+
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
      try {
        const api = await import('../team/browser-server.mjs')
        markTeamLab = api.markTeamLab
        team = await api.sharedTeam(shared.teamSeed,server.address().port,persistentTeam,store)
      } catch (error) {
        if (!persistentTeam) throw error
        teamUnavailable = true
        process.stderr.write('Équipe indisponible. Seul le laboratoire personnel est ouvert.\n')
      }
    }
    provider = await startProvider(url,{http:true,persistent:store})
    config = JSON.stringify({baseUrl:provider.baseUrl,
      space:store?.space ?? id(),prefix:store?.prefix ?? 'guuu/v2/'+id()+'/'})
    return {url,close,provider,teamUnavailable,...(team ? {closeTeam:team.close} : {})}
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
    if (args[0] === '--attach') {
      if (args.length !== 4) throw Error('Arguments invalides.')
      const {personalPort,teamPort} = attachTeam(...args.slice(1))
      process.stdout.write('Rattachement confirmé. Origine combinée http://127.0.0.1:'+personalPort+
        ' et origine équipe autonome http://127.0.0.1:'+teamPort+
        '. Les ports restent inchangés. Les files locales du navigateur restent sur leur origine et ne sont pas migrées.\n')
    } else {
      const split = args.indexOf('--team')
      const options = parse(split<0 ? args : args.slice(0,split))
      let shared
      if (split>=0) {
        const rest = args.slice(split+1)
        if (rest.length !== (options?.create ? 2 : 1)) throw Error('Arguments équipe invalides.')
        shared = options ? {teamDirectory:rest[0],teamSeed:rest[1]} : {teamSeed:rest[0]}
      }
      const lab = await startSyncLab(options,shared)
      process.once('SIGINT',lab.close)
      process.once('SIGTERM',lab.close)
      process.stdout.write(lab.url+'\n')
    }
  } catch {
    if (process.argv[2] === '--attach') process.stderr.write('Rattachement refusé. Vérifiez les dossiers hors ligne et le document du kit.\n')
    else process.stderr.write('Démarrage refusé. Utilisez --init /nouveau/dossier PORT [--team /équipe /kits/relay.json], --resume /existant [--team /équipe] ou --team /kits/relay.json.\n')
    process.exitCode = 1
  }
}
