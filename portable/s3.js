import {nativeAvailable,journalRead} from './native-journal.js'
// Transport S3 virtuel HTTPS, sans SDK, stockage local ni persistance. Les liens ne présignent que des GET de blocs.
const MAX = 8 * 1024 ** 2
const utf8 = new TextEncoder()
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('')
const sha = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes))
const escape = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
const queryString = query => Object.keys(query).map(k => [escape(k), escape(query[k])])
  .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(pair => pair.join('=')).join('&')

function check(condition, message = 'Réponse S3 invalide.') {
  if (!condition) throw new Error(message)
}

// https://developers.idrive.com/s3-storage-e2/e2-endpoint-urls
const aliases = new Map([
  ['or-1','us-west-1'], ['la-1','us-west-2'], ['sj-1','us-west-3'], ['or-2','us-west-4'],
  ['ph-1','us-southwest-1'], ['ch-1','us-midwest-1'], ['da-1','us-central-1'],
  ['va-1','us-east-1'], ['mi-1','us-southeast-1'], ['ca-1','ca-east-1'],
  ['ir-1','eu-west-1'], ['uk-1','eu-west-2'], ['uk-2','eu-west-3'], ['par-1','eu-west-4'],
  ['fra-1','eu-central-1'], ['fra-2','eu-central-2'], ['mil-1','eu-south-1'],
  ['sg-1','ap-southeast-1'], ['sg-2','ap-southeast-2'], ['tyo-1','ap-northeast-1']
])

// Hôtes usuels vérifiés le 18 décembre 2026, https://docs.aws.amazon.com/general/latest/gr/s3.html
const bucketHosts = new Map([['s3.amazonaws.com','us-east-1']])
for (const region of `
  us-east-1 us-east-2 us-west-1 us-west-2 us-gov-east-1 us-gov-west-1 af-south-1
  ap-east-1 ap-east-2 ap-south-1 ap-south-2 ap-northeast-1 ap-northeast-2 ap-northeast-3
  ap-southeast-1 ap-southeast-2 ap-southeast-3 ap-southeast-4 ap-southeast-5 ap-southeast-6 ap-southeast-7
  ca-central-1 ca-west-1 eu-central-1 eu-central-2 eu-west-1 eu-west-2 eu-west-3 eu-south-1 eu-south-2
  eu-north-1 il-central-1 mx-central-1 me-south-1 me-central-1 sa-east-1
`.trim().split(/\s+/)) bucketHosts.set('s3.' + region + '.amazonaws.com',region)
for (const region of ['cn-north-1','cn-northwest-1']) bucketHosts.set('s3.' + region + '.amazonaws.com.cn',region)
for (const [alias,region] of aliases) {
  bucketHosts.set('s3.' + alias + '.idrivee2.com',region)
  bucketHosts.set('s3.' + region + '.idrivee2.com',region)
}

export function suggestBucketHost(raw) {
  if (typeof raw !== 'string' || raw.length > 512) return null
  // Valider avant toute normalisation URL qui masquerait ../, antislash ou contrôle.
  const value = raw.replace(/^ +| +$/g, '')
  if (/[^!-~]/.test(value)) return null
  const match = /^(?:https:\/\/)?([a-z0-9.-]+)\/([a-z0-9][a-z0-9-]{1,61}[a-z0-9])\/?$/i.exec(value)
  if (!match) return null
  const host = match[1].toLowerCase(), bucket = match[2], region = bucketHosts.get(host)
  if (!region || bucket !== bucket.toLowerCase() || bucket.startsWith('xn--')) return null
  const provider = host.endsWith('.idrivee2.com') ? 'IDrive e2' : 'Amazon S3'
  // https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html
  if (provider === 'Amazon S3' && /^(?:sthree-|amzn-s3-demo-)|(?:-s3alias|--ol-s3|--x-s3|--table-s3)$/.test(bucket)) return null
  return {url:'https://' + bucket + '.' + host, region, provider}
}

export function normalize(config) {
  // Only fixed, local diagnostics cross the sign-in boundary.
  const validate=(ok,message)=>{if(!ok) throw new S3Error(message)}
  const field = name => typeof config?.[name] === 'string' ? config[name].trim() : ''
  const url = field('url').replace(/\/$/, '').toLowerCase()
  const message = 'Indiquez l’origine HTTPS du bucket, sans chemin, paramètre ni port.'
  validate(/^https:\/\/[a-z0-9.-]+$/.test(url), message)
  const host = url.slice(8)
  const labels = host.split('.')
  validate(host.length <= 253 && labels.length >= 3 && /^[a-z]{2,63}$/.test(labels.at(-1)) &&
    labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)), message)
  const hint = host.match(/\.s3[.-]([a-z0-9-]+)\.(?:amazonaws\.com(?:\.cn)?|idrivee2\.com)$/)?.[1]
  const region = field('region') || (host.endsWith('.idrivee2.com') && aliases.get(hint)) ||
    (hint && /^[a-z]{2}-[a-z-]+-\d+$/.test(hint) ? hint : '') ||
    (host.endsWith('.s3.amazonaws.com') ? 'us-east-1' : '')
  validate(/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(region), 'Indiquez la région S3 utilisée pour la signature.')
  const username = field('username').normalize('NFC')
  const accessKey = field('accessKey')
  const secretKey = field('secretKey')
  validate(username.length > 0 && username.length <= 256 && !/[\x00-\x1f\x7f]/.test(username),
    'Nom utilisateur requis ou invalide.')
  validate(/^[a-zA-Z0-9._-]{1,256}$/.test(accessKey) && /^[!-~]{1,1024}$/.test(secretKey),
    'Vérifiez les clés S3.')
  return {url, region, username, accessKey, secretKey}
}

const hmac=(key,value)=>crypto.subtle.sign('HMAC',key,utf8.encode(value))

async function signingKey(secret,scope){
  async function importRaw(bytes){
    try{
      return await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign'])
    }finally{bytes.fill(0)}
  }
  let key=await importRaw(utf8.encode('AWS4'+secret))
  for(const component of scope) key=await importRaw(new Uint8Array(await hmac(key,component)))
  return key
}

export async function sign(config, method, path, query, bytes, date = new Date(), create = false) {
  return signedHeaders(config,method,path,query,bytes,date,create,scope=>signingKey(config.secretKey,scope))
}

async function signedHeaders(config,method,path,query,bytes,date,create,keyFor,match){
  const stamp = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const day = stamp.slice(0,8)
  const hash = await sha(bytes)
  const headers = {'x-amz-content-sha256':hash, 'x-amz-date':stamp}
  if (create) headers['if-none-match'] = '*'
  if (match) headers['if-match']=match
  const fields = {host:new URL(config.url).host, ...headers}
  const keys = Object.keys(fields).sort()
  const signed = keys.join(';')
  const canonical = [method, path.split('/').map(escape).join('/'), queryString(query),
    keys.map(k => k + ':' + fields[k] + '\n').join(''), signed, hash].join('\n')
  const scope = [day, config.region, 's3', 'aws4_request']
  const string = ['AWS4-HMAC-SHA256', stamp, scope.join('/'), await sha(utf8.encode(canonical))].join('\n')
  const key=await keyFor(scope)
  headers.Authorization = 'AWS4-HMAC-SHA256 Credential=' + config.accessKey + '/' + scope.join('/') +
    ', SignedHeaders=' + signed + ', Signature=' + hex(await hmac(key, string))
  return headers
}

// Data blocks have a read-only presigning API. The common query is reconstructed
// by the guest, so a manifest cannot supply arbitrary URLs, paths or headers.
export function blockRequest({url,region,accessKey,account,issued,ttl},id,index) {
  const v2=typeof account==='string' && /^guuu\/v2\/[a-f0-9]{64}\/$/.test(account)
  check(typeof account==='string' && (v2 || /^[a-f0-9]{64}$/.test(account)) &&
    typeof id==='string' && /^[a-f0-9]{64}$/.test(id) &&
    Number.isSafeInteger(index) && index>=0 && index<524288 &&
    Number.isSafeInteger(issued) && issued>0 && issued%1000===0 &&
    Number.isInteger(ttl) && ttl>=1 && ttl<=604800)
  const path='/'+(v2 ? account : 'guuu-portable-v1/'+account+'/')+'data/'+id+'/'+index
  return readRequest({url,region,accessKey,issued,ttl},path)
}

function readRequest({url,region,accessKey,issued,ttl},path){
  const stamp=new Date(issued).toISOString().replace(/[:-]|\.\d{3}/g,'')
  const scope=[stamp.slice(0,8),region,'s3','aws4_request']
  const algorithm='AWS4-HMAC-SHA256'
  const query=queryString({'X-Amz-Algorithm':algorithm,'X-Amz-Credential':accessKey+'/'+scope.join('/'),
    'X-Amz-Date':stamp,'X-Amz-Expires':String(ttl),'X-Amz-SignedHeaders':'host'})
  return {url:url+path+'?'+query+'&X-Amz-Signature=',path,query,scope,stamp,algorithm}
}

export async function blockSigner(config,account,ttl,issued=Math.floor(Date.now()/1000)*1000) {
  const {url,region,accessKey,secretKey}=normalize(config)
  const common={url,region,accessKey,account,ttl,issued}
  const {scope,stamp,algorithm}=blockRequest(common,'0'.repeat(64),0)
  const key=await signingKey(secretKey,scope)
  const host=new URL(url).host
  return {common,async sign(id,index) {
    const {path,query}=blockRequest(common,id,index)
    const canonical=['GET',path,query,'host:'+host+'\n','host','UNSIGNED-PAYLOAD'].join('\n')
    const string=[algorithm,stamp,scope.join('/'),await sha(utf8.encode(canonical))].join('\n')
    return hex(await hmac(key,string))
  }}
}

// A shared manifest has one immutable path and a read-only capability.
export function sharePath(prefix,id){
  check(typeof prefix==='string' && /^(?:guuu-portable-v1|guuu\/v2)\/[a-f0-9]{64}\/$/.test(prefix) &&
    typeof id==='string' && /^[a-f0-9]{64}$/.test(id))
  return '/'+prefix+'shares/'+id+'/manifest'
}
export function shareRequest(ticket){
  check(Number.isSafeInteger(ticket.issued) && ticket.issued>0 && ticket.issued%1000===0 &&
    Number.isInteger(ticket.ttl) && ticket.ttl>=1 && ticket.ttl<=604800)
  return readRequest(ticket,sharePath(ticket.prefix,ticket.id))
}
export async function shareSignature(config,ticket){
  const {path,query,scope,stamp,algorithm}=shareRequest(ticket)
  const canonical=['GET',path,query,'host:'+new URL(ticket.url).host+'\n','host','UNSIGNED-PAYLOAD'].join('\n')
  const string=[algorithm,stamp,scope.join('/'),await sha(utf8.encode(canonical))].join('\n')
  return hex(await hmac(await signingKey(config.secretKey,scope),string))
}
export async function shareRemoval(config,prefix,id,etag){
  check(typeof etag==='string' && /^"[a-zA-Z0-9._-]{1,128}"$/.test(etag))
  const path=sharePath(prefix,id)
  const headers=await signedHeaders(config,'DELETE',path,{},new Uint8Array(),new Date(),false,
    scope=>signingKey(config.secretKey,scope),etag)
  return {url:config.url+path,headers}
}

// Exchange capabilities are never valid for arbitrary bucket keys.
export const pairBytes=16384
function pairPath(prefix,id,slot){
  check(typeof prefix==='string' && /^(?:guuu-portable-v1|guuu\/v2)\/[a-f0-9]{64}\/$/.test(prefix) &&
    typeof id==='string' && /^[a-f0-9]{64}$/.test(id) &&
    ['offer','answer','accept','deliver'].includes(slot))
  return '/'+prefix+'pair/'+id+'/'+slot
}
export function pairRequest({url,region,accessKey,prefix,id,issued},slot,method){
  check(['GET','PUT'].includes(method) && Number.isSafeInteger(issued) && issued>0 && issued%1000===0)
  const path=pairPath(prefix,id,slot)
  const stamp=new Date(issued).toISOString().replace(/[:-]|\.\d{3}/g,'')
  const scope=[stamp.slice(0,8),region,'s3','aws4_request']
  const signed=method==='PUT'?'content-length;host;if-none-match':'host'
  const algorithm='AWS4-HMAC-SHA256'
  const query=queryString({'X-Amz-Algorithm':algorithm,'X-Amz-Credential':accessKey+'/'+scope.join('/'),
    'X-Amz-Date':stamp,'X-Amz-Expires':'120','X-Amz-SignedHeaders':signed})
  const host='host:'+new URL(url).host+'\n'
  const headers=method==='PUT'?'content-length:'+pairBytes+'\n'+host+'if-none-match:*\n':host
  const canonical=[method,path,query,headers,signed,'UNSIGNED-PAYLOAD'].join('\n')
  return {url:url+path+'?'+query+'&X-Amz-Signature=',scope,stamp,algorithm,canonical}
}
export async function pairSignature(config,common,slot,method){
  const {scope,stamp,algorithm,canonical}=pairRequest(common,slot,method)
  const key=await signingKey(config.secretKey,scope)
  const string=[algorithm,stamp,scope.join('/'),await sha(utf8.encode(canonical))].join('\n')
  return hex(await hmac(key,string))
}
export async function pairRemoval(config,prefix,id,slot,etag){
  check(['offer','deliver'].includes(slot) && typeof etag==='string' && /^"[a-zA-Z0-9._-]{1,128}"$/.test(etag))
  const path=pairPath(prefix,id,slot)
  const headers=await signedHeaders(config,'DELETE',path,{},new Uint8Array(),new Date(),false,
    scope=>signingKey(config.secretKey,scope),etag)
  return {url:config.url+path,headers}
}

function relative(key, partial = false) {
  check(typeof key === 'string' && key.length <= 900, 'Clé S3 invalide.')
  const segments = key.split('/')
  if (partial && !segments.at(-1)) segments.pop()
  check(segments.every(s => /^[a-zA-Z0-9._-]+$/.test(s) && s !== '.' && s !== '..'), 'Clé S3 invalide.')
  return key
}

export async function bounded(response, max) {
  const limit = 'Objet S3 trop volumineux.'
  check(Number(response.headers.get('Content-Length')) <= max, limit)
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const {value, done} = await reader.read()
    if (done) break
    length += value.byteLength
    if(length>max){
      reader.cancel().catch(()=>{})
      throw new Error(limit)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

function page(bytes, prefix, discover=false) {
  const text = new TextDecoder('utf-8', {fatal:true}).decode(bytes)
  check(!/<!|<\?(?!xml\s)/i.test(text))
  const root = new DOMParser().parseFromString(text, 'application/xml').documentElement
  check(root.localName === 'ListBucketResult' && !root.getElementsByTagNameNS('*','parsererror').length)
  function field(node, name, optional=false) {
    const matches = Array.from(node.children).filter(el => el.localName === name)
    if (optional && !matches.length) return null
    check(matches.length === 1 && !matches[0].childElementCount)
    return matches[0].textContent
  }
  check(field(root,'Prefix') === prefix)
  const truncated = field(root,'IsTruncated')
  check(truncated === 'true' || truncated === 'false')
  const items = Array.from(root.children).filter(el => el.localName === 'Contents')
  const keys = items.map(el => field(el,'Key'))
  const etags = items.map(el => field(el,'ETag',true))
  const sizes = items.map(el => {
    const text=field(el,'Size',true)
    if(text===null) return undefined
    check(/^\d+$/.test(text) && Number.isSafeInteger(Number(text)))
    return Number(text)
  })
  const prefixes=Array.from(root.children).filter(el=>el.localName==='CommonPrefixes').map(el=>field(el,'Prefix'))
  if(discover) check(field(root,'Delimiter')==='/' && prefixes.every(value=>value.startsWith(prefix)))
  else check(!prefixes.length)
  const count=keys.length+prefixes.length
  check(count<=1000 && field(root,'KeyCount')===String(count))
  const token = truncated === 'true' ? field(root,'NextContinuationToken') : null
  if (token !== null) check(token.length > 0 && token.length <= 4096)
  return {keys, sizes, etags, token, prefixes}
}

export class S3Error extends Error {}

export function retryDelay(status, attempt, hint=null) {
  if (attempt >= 3 || ![0,408,429,500,502,503,504].includes(status)) return null
  const wait = hint === null ? 0 : /^\d+$/.test(hint) ? Number(hint)*1000 : Date.parse(hint)-Date.now()
  if (wait > 15000) return null
  return Math.max(wait || 0, Math.floor(Math.random()*500*2**attempt))
}

// Four attempts of 15 s plus three waits of at most 15 s fit the
// service worker's 120 s pull. Retry-After never shortens a previous wait.
export function rangeDelay(status,attempt,hint,previous=0){
  const delay=retryDelay(status,attempt,hint)
  return delay===null?null:Math.min(15000,Math.max(delay,250*2**attempt,previous*2))
}

export function pause(ms, signal) {
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted()
    const abort = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(()=>{
      signal?.removeEventListener('abort',abort)
      resolve()
    },ms)
    signal?.addEventListener('abort',abort,{once:true})
  })
}

// Global adaptive concurrency coordinator shared across a transfer session (Audit T6).
export class ConcurrencyCoordinator {
  constructor({initial=4,max=6,min=1,rampThreshold=8}={}){
    this.min=Math.max(1,min)
    this.max=Math.max(this.min,max)
    this.current=Math.min(this.max,Math.max(this.min,initial))
    this.rampThreshold=Math.max(1,rampThreshold)
    this.successStreak=0
    this.throttled=0
    this.retries=0
    this.blockedUntil=0
  }
  onTransient({status,hint,delay=0}={}){
    this.retries++
    this.successStreak=0
    if(status===429 || status===503 || status===0 || status===408 || (status>=500 && status<600)){
      this.throttled++
      this.current=Math.max(this.min,Math.min(this.current-1,Math.ceil(this.current/2)))
    }
    const now=Date.now()
    const retryAfter=hint==null ? 0 : /^\d+$/.test(hint) ? Number(hint)*1000 : Math.max(0,(Date.parse(hint)||0)-now)
    const waitMs=Math.max(retryAfter, status===429 || status===503 ? Math.min(delay,60000) : 0)
    if(waitMs>0) this.blockedUntil=Math.max(this.blockedUntil,now+waitMs)
  }
  onSuccess(){
    this.successStreak++
    if(this.current<this.max && this.successStreak>=this.rampThreshold){
      this.current++
      this.successStreak=0
    }
  }
  async waitGate(signal){
    const remaining=this.blockedUntil-Date.now()
    if(remaining>0) await pause(remaining,signal)
  }
}

// Enveloppe réservée aux transferts de masse. Les contrôles IAM et les
// requêtes interactives conservent exclusivement les trois essais courts.
export async function transferRetry(task,control={}) {
  const {signal}=control
  const budget=30*60*1000,deadline=Date.now()+budget,started=performance.now()
  const baseDelay=Number.isFinite(control.baseRetryDelay) && control.baseRetryDelay>=0 ? control.baseRetryDelay : 5000
  const maxDelay=Number.isFinite(control.maxRetryDelay) && control.maxRetryDelay>=0 ? control.maxRetryDelay : 60000
  const left=()=>Math.min(deadline-Date.now(),budget-(performance.now()-started))
  const expired=()=>new S3Error('Connexion S3 indisponible après 30 min. Vérifiez le réseau puis relancez le même transfert.')
  for(let attempt=0;;attempt++){
    signal?.throwIfAborted()
    if(attempt && (left()<=0 || attempt>=36)) throw expired()
    let result
    try { result=await task() }
    catch(error){
      signal?.throwIfAborted()
      if(![0,408,429,500,502,503,504].includes(error.status)) throw error
      const now=Date.now(), remaining=left()
      if(remaining<=0) throw expired()
      const hint=error.hint==null ? 0 : /^\d+$/.test(error.hint) ? Number(error.hint)*1000 : Date.parse(error.hint)-now
      const delay=Math.min(remaining,Math.max(hint||0,Math.min(maxDelay,baseDelay*2**attempt)))
      // Signal transient saturation to the global coordinator BEFORE waiting (Audit T6).
      control.onTransient?.({status:error.status,hint:error.hint,attempt,delay})
      control.warning?.('Connexion S3 interrompue. Nouvelle tentative dans '+Math.ceil(delay/1000)+' s.')
      await pause(delay,signal)
      if(control.wait){
        let abort
        try {
          const pending=control.wait()
          if(!signal) await pending
          else await Promise.race([pending,new Promise((_,reject)=>{
            abort=()=>reject(signal.reason)
            signal.throwIfAborted()
            signal.addEventListener('abort',abort,{once:true})
          })])
        }finally{if(abort) signal.removeEventListener('abort',abort)}
      }
      continue
    }
    signal?.throwIfAborted()
    control.onSuccess?.({attempt})
    if(attempt) control.warning?.('Connexion S3 rétablie.')
    return result
  }
}

// Only internal discovery can instantiate a root-level transport.
const discovery=Symbol()
export class S3 {
  // A partial discovery result is useful for opening a known vault, never
  // evidence that storage is empty. Do not ignore a denied root here.
  static async assertEmptyRoots(config,signal){
    const store=new S3(config,discovery,signal)
    for(const prefix of ['guuu-portable-v1/','guuu/v2/']){
      signal?.throwIfAborted()
      const query={'list-type':'2',prefix,'max-keys':'1000'}
      const seen=new Set()
      for(;;){
        const bytes=await store.#request('/',query,undefined,2*1024**2)
        signal?.throwIfAborted()
        const {keys,sizes,token}=page(bytes,prefix)
        // Failed conditional-write tests can leave random 32-byte probes.
        if(keys.some((key,i)=>!key.startsWith(prefix) || sizes[i]!==32 ||
            !/^[a-f0-9]{64}\/probe\/[a-f0-9]{64}$/.test(key.slice(prefix.length)))){
          throw Object.assign(new S3Error(
            'Cet espace contient déjà des données GUUU. Recherchez votre coffre ou utilisez sa référence.'),{code:'occupied'})
        }
        if(token===null) break
        check(!seen.has(token) && seen.size<99,'Inventaire incomplet. Vérifiez le stockage avant de créer le coffre.')
        seen.add(token)
        query['continuation-token']=token
      }
    }
  }

  static async discoverVaults(config,{signal}={}){
    const store=new S3({...config,username:'discovery'},discovery,signal)
    const result=[]
    let denied,accessible=false
    for(const prefix of ['guuu-portable-v1/','guuu/v2/']){
      try { result.push(...await store.#discoverRoot(prefix,signal)); accessible=true }
      catch(error){
        if(error.status!==403) throw error
        denied=error
      }
    }
    if(!accessible && denied) throw denied
    return result
  }

  async #discoverRoot(prefix,signal){
    const query={'list-type':'2',prefix,delimiter:'/','max-keys':'1000'}
    const seen=new Set(),result=new Set()
    for(let i=0;i<100;i++){
      const {prefixes,token}=page(await this.#request('/',query,undefined,2*1024**2),prefix,true)
      for(const value of prefixes){
        if(/^(?:guuu-portable-v1|guuu\/v2)\/[0-9a-f]{64}\/$/.test(value)) result.add(value)
      }
      signal?.throwIfAborted()
      if(token===null) return [...result]
      check(!seen.has(token))
      seen.add(token)
      query['continuation-token']=token
    }
    throw new Error('Trop de pages S3.')
  }

  #config
  #prefix
  #signal
  #daily
  #retries=0
  get retries(){return this.#retries}
  constructor(config, prefix, signal) {
    if(prefix!==discovery) check(typeof prefix === 'string' && /^(?:guuu-portable-v1|guuu\/v2)\/[a-f0-9]{64}\/$/.test(prefix), 'Espace invalide.')
    this.#config = normalize(config)
    this.#prefix = prefix
    this.#signal = signal
  }

  // Keep the original account lifetime. Cancelling one operation must not
  // abort the shared transport or leave a retry alive after closing the account.
  withSignal(signal){
    return new S3(this.#config,this.#prefix,this.#signal ? AbortSignal.any([this.#signal,signal]) : signal)
  }
  get origin(){ return this.#config.url }
  get nativeJournal(){ return this.#prefix.startsWith('guuu-portable-v1/') && nativeAvailable(this.#config.url) }

  async #request(path, query, bytes, max, journal=false, media) {
    const signal=media?.signal ? AbortSignal.any([this.#signal,media.signal].filter(Boolean)) : this.#signal
    let previous=0
    for (let attempt=0;;attempt++) {
      signal?.throwIfAborted()
      if(attempt) this.#retries++
      try {
        return await this.#attempt(path,query,bytes,max,false,journal,media?{signal}:undefined)
      } catch (error) {
        // A confirmed refusal must still reach the session's revocation guard
        // if the user cancelled while the HTTP response was being processed.
        if(error.status===401 || error.status===403) throw error
        signal?.throwIfAborted()
        // Une réponse perdue peut cacher un PUT déjà accepté.
        if (attempt && bytes && error.code==='exists') {
          const saved=await this.#request(path,{},undefined,bytes.length)
          if (saved?.length===bytes.length && bytes.every((b,i)=>saved[i]===b)) return
        }
        const delay=media?rangeDelay(error.status,attempt,error.hint,previous):retryDelay(error.status,attempt,error.hint)
        if (delay===null) throw error
        previous=delay
        media?.onState?.('retrying')
        await pause(delay,signal)
      }
    }
  }

  // Region and credentials are fixed for the lifetime of this instance.
  // Concurrent journal readers share the in-flight derivation, never a global key.
  #keyFor(scope){
    this.#signal?.throwIfAborted()
    const day=scope[0]
    if(this.#daily?.day!==day){
      const pending=signingKey(this.#config.secretKey,scope)
      this.#daily={day,pending}
      pending.catch(()=>{if(this.#daily?.pending===pending) this.#daily=undefined})
    }
    return this.#daily.pending
  }

  async #attempt(path,query,bytes,max,expectDenied=false,journal=false,media,opts={}) {
    const signal=media?.signal ?? this.#signal
    const method = bytes ? 'PUT' : 'GET'
    const ifMatch = opts.ifMatch || undefined
    const create = !!bytes && !ifMatch
    const headers = await signedHeaders(this.#config,method,path,query,bytes || new Uint8Array(),
      new Date(),create,scope=>this.#keyFor(scope),ifMatch)
    signal?.throwIfAborted()
    const suffix = queryString(query)
    const control = new AbortController()
    const abort = () => control.abort()
    const timer = setTimeout(abort,media?15000:120000)
    signal?.addEventListener('abort', abort, {once:true})
    try {
      if (signal?.aborted) abort()
      let response
      try {
        if(journal) response=await journalRead(this.#config.url,path,headers,control.signal)
        control.signal.throwIfAborted()
        if(!response) response = await fetch(this.#config.url + path + (suffix ? '?' + suffix : ''), {
          method, headers, body:bytes, signal:control.signal, mode:'cors', credentials:'omit',
          redirect:'error', referrerPolicy:'no-referrer', cache:'no-store'
        })
      } catch {
        throw Object.assign(new S3Error(control.signal.aborted ? 'Requête S3 interrompue.' : 'Connexion S3 impossible. Vérifiez le réseau et les règles CORS du stockage pour l’origine exacte de l’application. Aucun refus de droits ne peut être confirmé sans réponse.'),{status:0})
      }
      if (expectDenied) {
        // Ne pas lire le corps si le préfixe extérieur a été accepté.
        if (response.status!==403) throw new S3Error('Refus du préfixe extérieur non confirmé.')
        const raw=await bounded(response,16384)
        const text=new TextDecoder('utf-8',{fatal:true}).decode(raw)
        check(!/<!|<\?(?!xml\s)/i.test(text))
        const root=new DOMParser().parseFromString(text,'application/xml').documentElement
        const codes=root.getElementsByTagNameNS('*','Code')
        check(root.localName==='Error' && !root.getElementsByTagNameNS('*','parsererror').length &&
          codes.length===1 && codes[0].parentNode===root && !codes[0].childElementCount &&
          codes[0].namespaceURI===root.namespaceURI && codes[0].textContent==='AccessDenied')
        return
      }
      if (bytes && response.status === 412) throw Object.assign(new Error(ifMatch ? 'Précondition ETag expirée.' : 'Objet déjà présent.'), {code:ifMatch?'precondition_failed':'exists',status:412})
      if (!bytes && path !== '/' && response.status === 404) return opts.withETag ? {bytes:null,etag:null} : null
      const status=response.status
      if (status!==200 && !(bytes && status===204)) {
        const message=({401:'Identifiants S3 refusés.',403:'Accès S3 refusé. Vérifiez les clés, les droits et la région de signature.',
          404:'Bucket S3 introuvable. Vérifiez son nom et son adresse.',
          409:'Conflit S3. Actualisez le coffre.',507:'Espace S3 insuffisant.'})[status]
        throw Object.assign(new S3Error(message || 'Erreur S3 HTTP '+status+'.'),
          {status,hint:response.headers.get('Retry-After')})
      }
      try {
        const data = await bounded(response, max)
        if (opts.withETag) return {bytes:data,etag:response.headers.get('ETag') || response.headers.get('etag') || null}
        return data
      }
      catch (error) {
        if (error instanceof TypeError || control.signal.aborted)
          throw Object.assign(new S3Error('Lecture S3 interrompue.'),{status:0})
        throw error
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      abort()
    }
  }

  async checkOutsideList() {
    this.#signal?.throwIfAborted()
    const outside=this.#prefix.slice(0,-65)+hex(crypto.getRandomValues(new Uint8Array(32)))+'/'
    check(outside!==this.#prefix)
    await this.#attempt('/',{'list-type':'2',prefix:outside+'account.key','max-keys':'1'},undefined,0,true)
    this.#signal?.throwIfAborted()
  }

  async put(key, bytes) {
    check(bytes instanceof Uint8Array && bytes.length <= MAX, 'Objet S3 invalide ou trop volumineux.')
    await this.#request('/' + this.#prefix + relative(key), {}, bytes.slice(), 0)
  }

  // Synthetic document lab only. A failed write must be reconciled by the caller.
  async putDocument(key, bytes, condition) {
    check(this.#config.url==='https://docs.s3.example.invalid' && this.#prefix!==discovery)
    check(bytes instanceof Uint8Array && bytes.length<=MAX)
    const path=relative(key)
    check(/^documents\/v1\/[a-f0-9]{64}\/(?:probes\/[a-f0-9]{64}|[a-f0-9]{64}\/(?:head|revisions\/[a-f0-9]{64}|blocks\/[a-f0-9]{64}\/(?:[0-9]|1[0-5])))$/.test(path))
    check(condition && Object.getPrototypeOf(condition)===Object.prototype &&
      Reflect.ownKeys(condition).length===1)
    let ifMatch
    if(Object.hasOwn(condition,'create')) check(condition.create===true)
    else {
      check(Object.hasOwn(condition,'match') && (path.endsWith('/head') || path.includes('/probes/')))
      ifMatch=condition.match
      check(typeof ifMatch==='string' && /^"[a-zA-Z0-9._-]{1,128}"$/.test(ifMatch))
    }
    const {etag}=await this.#attempt('/'+this.#prefix+path,{},new Uint8Array(bytes),0,
      false,false,undefined,{ifMatch,withETag:true})
    return {etag}
  }

  // Conditional replacement reserved for owner account.key password rotation (Audit E3).
  async putIfMatch(key, bytes, etag) {
    check(key === 'account.key', 'Remplacement conditionnel réservé à l’enveloppe du compte.')
    check(bytes instanceof Uint8Array && bytes.length === 184, 'Enveloppe invalide.')
    check(typeof etag === 'string' && etag.trim().length > 0 && etag.length <= 256, 'ETag requis pour le remplacement conditionnel.')
    await this.#attempt('/' + this.#prefix + relative(key), {}, bytes.slice(), 0, false, false, undefined, {ifMatch:etag.trim()})
  }

  async getWithETag(key, maxBytes) {
    check(Number.isSafeInteger(maxBytes) && maxBytes >= 0 && maxBytes <= MAX, 'Limite de lecture invalide.')
    return this.#attempt('/' + this.#prefix + relative(key), {}, undefined, maxBytes, false, false, undefined, {withETag:true})
  }

  async get(key, maxBytes, opening=false, media) {
    check(Number.isSafeInteger(maxBytes) && maxBytes >= 0 && maxBytes <= MAX, 'Limite de lecture invalide.')
    return this.#request('/' + this.#prefix + relative(key), {}, undefined, maxBytes,opening===true && maxBytes===16384,media)
  }

  async list(subprefix = '', visit, onPage, migration=false) {
    const prefix = this.#prefix + relative(subprefix, true)
    const query = {'list-type':'2', prefix, 'max-keys':'1000'}
    const result = new Set()
    const limit = migration && subprefix==='' ? 2000000 : (subprefix.startsWith('data/') || subprefix.startsWith('journal/')) ? 2000000 : 1000000
    const maxPages = migration || subprefix.startsWith('journal/') || subprefix.startsWith('data/') ? 6000 : 1000
    const seen = new Set()
    let count=0
    for (let i=0; i<maxPages; i++) {
      const {keys, sizes, etags, token} = page(await this.#request('/', query, undefined, 2 * 1024 ** 2), prefix)
      for (const [index,key] of keys.entries()) {
        check(key.startsWith(prefix))
        const item = relative(key.slice(this.#prefix.length))
        check(!result.has(item) && ++count <= limit, 'Inventaire instable ou trop volumineux.')
        result.add(item)
        if(visit) visit(item,sizes[index],etags[index])
      }
      onPage?.(count,keys.map(key=>key.slice(this.#prefix.length)),sizes,etags)
      this.#signal?.throwIfAborted()
      if (token === null) return visit ? [] : Array.from(result)
      check(!seen.has(token))
      seen.add(token)
      query['continuation-token'] = token
    }
    throw new Error('Trop de pages S3.')
  }
}

export const discoverVaults=S3.discoverVaults
