// Relay stores only encrypted manifests. Revocation cannot recall a fetched box.
import {signatureReader,publishTable,maxBlocks} from './share-table.js'
import {createShareTicket,putShare,getShare,deleteShare,inspectShare} from './direct-s3.js'
import {newLinkRoute,ticketText,directShareUrl,parseDirectShare,incomingOrigin,creationOrigin,validateOrigin,validateContext,parseLink as parsePublicLink} from './link-origin.js'
import {randomId,seal,unseal,sha256} from './crypto.js'
import {normalize,blockSigner,blockRequest,bounded,rangeDelay,pause,shareSignature} from './s3.js'
export const PERMANENT=8640000000000000
const PART=4*1024**2, MAX=4194304
const invalid='Lien invalide ou indisponible.', large='Sélection trop volumineuse. Créez plusieurs liens.'
const expired='Ce lien a expiré.', phraseError='Phrase de partage requise ou incorrecte.'
const utf8=new TextEncoder()
const json=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const hex=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
const raw=x=>Uint8Array.from(x.match(/../g),v=>parseInt(v,16))
const secure={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'}

export class LinkError extends Error {
  constructor(message=invalid,code='invalid'){super(message);this.code=code}
}
function check(ok,message,code){if(!ok) throw new LinkError(message,code)}
function fail(error,signal){
  signal?.throwIfAborted()
  throw error instanceof LinkError ? error : new LinkError()
}
function supported(url) {
  check(!/\.(localhost|local|internal|home|lan|corp|private|intranet|localdomain|arpa|onion|alt|test|invalid|example)$/.test(url),
    'Le partage nécessite une origine S3 publique.')
  return /\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\.cn)?$|\.s3[.-][a-z0-9-]+\.idrivee2\.com$/.test(url)
}
function encode(bytes){
  let s=''
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(s).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
function decode(s){
  check(typeof s==='string' && s.length<=MAX && /^[a-zA-Z0-9_-]+$/.test(s))
  const bytes=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
  check(encode(bytes)===s)
  return bytes
}
async function request(origin,path,data,signal){
  try{
    signal?.throwIfAborted()
    const timeout=AbortSignal.timeout(60000)
    const site=validateOrigin(origin)
    const unavailable='Service de liens inaccessible sur '+site+'. Vérifiez le réseau, la passerelle GUUU et les autorisations d’origine (CORS).'
    let response
    try{
      response=await fetch(site+'/portable/links'+path,{...secure,method:'POST',headers:{'Content-Type':'application/json'},
        signal:signal ? AbortSignal.any([signal,timeout]) : timeout,body:JSON.stringify(data)})
    }catch{
      signal?.throwIfAborted()
      throw Object.assign(new LinkError(unavailable,'relay'),{transient:true})
    }
    if(!response.redirected && [429,500,502,503,504].includes(response.status))
      throw Object.assign(new LinkError(unavailable,'relay'),{transient:true})
    check(!response.redirected && response.status!==403 && response.status!==405 &&
      response.status<500 && !(path==='/pair' && response.status===404),unavailable,'relay')
    if(path==='/pair/poll' && response.status===404)
      throw new LinkError('Association expirée, déjà utilisée ou introuvable. Créez un nouveau lien.','pair_missing')
    check(response.status!==429,'Trop de demandes. Réessayez plus tard.')
    if(path==='/update') check(response.status!==409,'Lien modifié ailleurs. Vérifiez sa version.')
    check(response.status===200)
    const incompatible='Réponse incompatible sur '+site+'. Vérifiez que la passerelle GUUU est installée et que les routes de liens sont accessibles.'
    let value
    try{value=json(await bounded(response,path==='/read'?MAX+1024:path==='/pair/poll'?33792:1024))}
    catch{throw new LinkError(incompatible,'relay')}
    signal?.throwIfAborted()
    check(value && typeof value==='object' && !Array.isArray(value),incompatible,'relay')
    return value
  }catch(error){fail(error,signal)}
}
// A permanent relay address may have been refreshed on another device.
// Its last locally observed S3 expiry cannot bound every issued signature.
export function residualUntil(item){
  return Number.isSafeInteger(item?.expires) && item.expires>0 && item.expires<PERMANENT ? item.expires : null
}

// Notify only matching readers within this document and same-origin peers.
// No URL, credentials, decryption key or S3 path is sent to another window.
// This does not recall a capability already obtained on another device.
const readers=new Map()
function listen(origin,id,direct){
  const key=JSON.stringify([direct,origin,id])
  const controller=new AbortController()
  const cancel=()=>controller.abort(new LinkError('Accès retiré.','revoked'))
  if(!readers.has(key)) readers.set(key,new Set())
  const group=readers.get(key)
  group.add(cancel)
  let channel
  try{
    channel=new BroadcastChannel('guuu:revoked:'+key)
    channel.unref?.()
    channel.onmessage=event=>{if(event.data==='revoked') cancel()}
  }catch{} // Same-document cancellation remains available.
  function close(){
    channel?.close()
    group.delete(cancel)
    if(!group.size) readers.delete(key)
  }
  return {signal:controller.signal,close}
}
function invalidate(origin,id,direct){
  const key=JSON.stringify([direct,origin,id])
  for(const cancel of readers.get(key)||[]) cancel()
  let channel
  try{
    channel=new BroadcastChannel('guuu:revoked:'+key)
    channel.postMessage('revoked')
  }catch{}finally{channel?.close()}
}

export async function revokeLink(id,token,origin='https://guuu.fr'){
  check(hex(id)&&hex(token))
  check((await request(origin,'/revoke',{id,token})).ok===true)
  invalidate(validateOrigin(origin),id,false)
}
async function aes(secret,phrase=''){
  const bytes=raw(secret)
  try {
    if(!phrase) return await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
    check(typeof phrase==='string' && phrase.length<=512 && Array.from(phrase.trim()).length>=12 &&
      Array.from(phrase).length<=256 && !/[\ud800-\udfff]/u.test(phrase),phraseError,'phrase')
    const password=utf8.encode(phrase)
    try{
      const k=await crypto.subtle.importKey('raw',password,'PBKDF2',false,['deriveKey'])
      return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:bytes},
        k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    }finally{password.fill(0)}
  }finally{bytes.fill(0)}
}
// The public fingerprint rejects domain changes before network access.
// Authenticated wrapping also prevents a stripped tag from turning a new
// capability into a legacy guuu.fr read key.
const relayHost=origin=>encode(utf8.encode(origin.slice(8)))
function binding(origin,kind,id,flag,webBase){
  return JSON.stringify(webBase===undefined ? ['GUUU-cap-v1',origin,kind,id,flag] :
    ['GUUU-cap-v2',webBase,origin,kind,id,flag])
}
async function linkUrl(origin,kind,id,capability,seed,flag,webBase){
  const context=binding(origin,kind,id,flag,webBase)
  const tag=(await sha256(webBase===undefined ? origin : context)).slice(0,32)
  const encrypted=encode(await seal(await aes(seed),raw(capability),context))
  const fields=[id,encrypted,seed]
  if(kind==='link') fields.push(flag)
  fields.push(tag)
  if(webBase!==undefined) fields.push('v2',relayHost(origin))
  return ticketText(webBase===undefined?origin+'/s/':webBase,'#'+kind+'='+fields.join('.'))
}
async function parseLink(fragment,kind,origin,webBase){
  const prefix='#'+kind+'='
  check(typeof fragment==='string' && fragment.length<=604 && fragment.startsWith(prefix))
  const fields=fragment.slice(prefix.length).split('.')
  const count=kind==='link'?4:3
  const [id,encrypted,seed]=fields,flag=kind==='link'?fields[3]:undefined
  check(hex(id)&&hex(seed)&&(kind!=='link'||['0','1'].includes(flag)))
  const wrongDomain='Ouvrez ce lien sur son domaine et son chemin d’origine.'
  if(webBase!==undefined){
    check(validateContext(webBase)===webBase && fields.length===count+3 &&
      fields[count+1]==='v2' && fields[count+2]===relayHost(origin),wrongDomain,'domain')
  }else if(fields.length===count){
    check(origin==='https://guuu.fr' && hex(encrypted),wrongDomain,'domain')
    return fields
  }else check(fields.length===count+1,wrongDomain,'domain')
  const context=binding(origin,kind,id,flag,webBase)
  check(fields[count]===(await sha256(webBase===undefined ? origin : context)).slice(0,32),wrongDomain,'domain')
  const decrypted=await unseal(await aes(seed),decode(encrypted),context)
  check(decrypted.length===32)
  const capability=Array.from(decrypted,b=>b.toString(16).padStart(2,'0')).join('')
  decrypted.fill(0)
  return [id,capability,seed,flag]
}
function plan(entries,ids,secret,preview=false,paged=false){
  check(Array.isArray(ids) && ids.length>0 && ids.length<=100000)
  const byId=new Map(),children=new Map(),seen=new Set(),files=[],folders=[]
  for(const entry of entries){
    check(hex(entry.id) && !byId.has(entry.id))
    byId.set(entry.id,entry)
    if(!children.has(entry.parent)) children.set(entry.parent,[])
    children.get(entry.parent).push(entry.id)
  }
  let cost=0,total=0,maxDepth=0
  const batches=[]
  let batch={ids:[],bytes:0,count:0,cost:0},rootBytes=0
  function visit(id,prefix,parent,depth){
    check(depth<=64,'Profondeur maximale de partage dépassée (64 niveaux).')
    maxDepth=Math.max(maxDepth,depth)
    check(files.length+folders.length<(preview?100000:10000),'Un lien accepte au maximum 10 000 éléments.')
    if(seen.has(id)) return
    seen.add(id)
    const entry=byId.get(id)
    check(entry)
    const {name,size,type,modified}=entry,path=prefix+name
    if(entry.folder){
      const folder={id,parent,name,path,modified:modified??0}
      validateFolder(folder)
      cost+=utf8.encode(JSON.stringify(folder)).length
      check(cost<=MAX*3/4,'Dossier trop volumineux. Sélectionnez séparément ses sous-dossiers.')
      folders.push(folder)
      for(const child of children.get(id)||[]) visit(child,path+'/',id,depth+1)
      return
    }
    const file={id,name,path,size,type,modified,secret:secret(id),signatures:[],parent}
    check(size<=2*1024**4,'Fichier de plus de 2 Tio. Un partage fractionné compatible est nécessaire.')
    validateFile(file,'Nom, chemin ou type de fichier incompatible. Renommez le fichier ou le dossier, ou retirez-le de la sélection.')
    const blocks=Math.ceil(size/PART)
    total+=blocks
    if(paged){
      check(total<=maxBlocks,'Volume trop important pour une table de signatures.')
      delete file.signatures
    }
    const weight=utf8.encode(JSON.stringify(file)).length+(paged?0:blocks*67)
    check(weight<=MAX*3/4,'Ce fichier dépasse à lui seul le budget de signatures. Un partage fractionné compatible est nécessaire.')
    rootBytes+=size
    cost+=weight
    check(cost<=MAX*3/4,'Budget de signatures dépassé. Sélectionnez séparément les fichiers ou sous-dossiers.')
    files.push(file)
  }
  const selected=new Set(ids),roots=[]
  for(const id of selected){
    let parent=byId.get(id)?.parent,depth=0
    while(parent && !selected.has(parent)){
      check(++depth<64 && byId.get(parent)?.folder)
      parent=byId.get(parent).parent
    }
    if(parent) continue
    const before=files.length+folders.length
    if(preview){cost=0;rootBytes=0}
    roots.push(id)
    visit(id,'','',1)
    if(!preview) continue
    const count=files.length+folders.length-before
    check(count<=10000,'Dossier de plus de 10 000 éléments. Sélectionnez ses sous-dossiers séparément.')
    if(batch.cost+cost>MAX*3/4 || batch.count+count>10000){
      batches.push(batch)
      batch={ids:[],bytes:0,count:0,cost:0}
    }
    batch.ids.push(id)
    batch.cost+=cost
    batch.bytes+=rootBytes
    batch.count+=count
  }
  check(roots.length)
  if(batches.length){
    batches.push(batch)
    throw Object.assign(new LinkError('Sélection trop volumineuse. Créez '+batches.length+' liens indépendants en lecture seule.','batches'),{batches})
  }
  return {files,folders,total,roots,depth:maxDepth}
}
// Use the signing planner with a fixed-width placeholder. No owner secrets
// or block signatures reach the confirmation dialog.
export function previewShare(entries,ids,paged=false){
  const {files,folders,roots,depth}=plan(entries,ids,()=>'0'.repeat(64),true,paged)
  return {files:files.map(({id,path,name,size})=>({id,path,name,size})),folders,
    roots,depth,bytes:files.reduce((sum,file)=>sum+file.size,0),rights:'read',frozen:true}
}

const sharePrefix=account=>hex(account)?'guuu-portable-v1/'+account+'/':account
const shareContext=(webBase,id,flag)=>JSON.stringify(['GUUU-share-s3-v1',webBase,id,flag])

async function shareRequest(operation,signal){
  try{return await operation()}catch(error){
    signal?.throwIfAborted()
    if(error.code==='expired') throw new LinkError(expired,'expired')
    if(error.status===412) throw new LinkError('Le manifeste S3 existe déjà ou a changé. Opération refusée.','conflict')
    if(error.status===404) throw new LinkError('Manifeste introuvable ou retiré. Demandez un nouveau partage.','s3')
    if([401,403].includes(error.status)) throw new LinkError('Accès S3 refusé. Vérifiez les droits et la validité de la signature ou demandez un nouveau code.','s3')
    throw new LinkError('Manifeste S3 indisponible. Vérifiez le réseau et la configuration CORS pour cette origine. Réessayez ou demandez un nouveau code.','s3')
  }
}

export async function verifyDirectShare(config,prefix,item,signal){
  const {webBase,origin,fragment}=parsePublicLink(item.url)
  const {descriptor,id}=await parseDirectShare(fragment,webBase)
  check(item.direct && !item.revoked && id===item.id && origin===config.url &&
    origin===item.origin && descriptor.prefix===prefix && descriptor.region===config.region)
  const result=await inspectShare(config,descriptor,signal)
  signal?.throwIfAborted()
  if(!result){invalidate(origin,id,true);return {revoked:true}}
  check(item.digest && result.digest===item.digest,'Manifeste différent ou empreinte originale absente. Aucun retrait.','conflict')
  check(result.etag,'ETag indisponible. Vérifiez son exposition CORS pour cette origine.','etag')
  return {etag:result.etag}
}

export async function removeDirectShare(config,prefix,item,signal,expiredOnly=false){
  try{
    check(item.direct===true && item.etag && !item.revoked)
    const {webBase,origin,fragment}=parsePublicLink(item.url)
    const {descriptor,id}=await parseDirectShare(fragment,webBase)
    check(id===item.id && origin===config.url && origin===item.origin &&
      descriptor.prefix===prefix && descriptor.region===config.region)
    if(expiredOnly){
      // A stale local timestamp or a link from another signing identity
      // must never turn a cleanup request into an early revocation.
      check(item.expires===descriptor.issued+descriptor.ttl*1000 && item.expires<=Date.now() &&
        descriptor.accessKey===config.accessKey && await shareSignature(config,descriptor)===descriptor.signature)
    }
    const removed=await shareRequest(()=>deleteShare(config,descriptor,item.etag,signal),signal)
    if(removed===true){
      invalidate(origin,id,true)
      check(await inspectShare(config,descriptor,signal)===null,'Retrait non confirmé. Relisez le manifeste.','conflict')
    }
    return removed
  }catch(error){fail(error,signal)}
}

export function tableEnabled(){
  const flags=globalThis.document?.head?.querySelectorAll('meta[name="guuu-share-table"]')
  return flags?.length===1 && flags[0].content==='enabled'
}

async function createTableLink(config,account,selection,{ownerKey,ttl,phrase,signal,onProgress,resumeTable,verifyTable}){
  check(ownerKey && tableEnabled() && selection.total>0,'Émission expérimentale désactivée.')
  const {files,folders,total,roots}=selection
  const flag=phrase?'1':'0'
  const prefix=sharePrefix(account)
  const slot='guuu:table:v1:'+await sha256(JSON.stringify([config.url,prefix,config.accessKey,roots]))
  const fingerprint=await sha256(JSON.stringify([ttl,flag,files,folders,config.region]))
  const persistent=globalThis.location?.protocol==='https:' && typeof resumeTable==='function'
  const revision=persistent?localStorage.getItem(slot):null
  let cursor
  if(revision && revision.length<=65536){
    try{
      const data=await unseal(ownerKey,decode(revision),slot)
      try{cursor=json(data)}finally{data.fill(0)}
    }catch{cursor=null}
  }
  signal?.throwIfAborted()
  if(!cursor || cursor.fingerprint!==fingerprint || !hex(cursor.id) || !hex(cursor.seed) ||
    !hex(cursor.generation) || !Number.isSafeInteger(cursor.issued) ||
    cursor.issued+ttl*1000<=Date.now()+10000 || !await resumeTable(cursor.issued+ttl*1000)){
    cursor={id:randomId(),seed:randomId(),generation:randomId(),issued:Math.floor(Date.now()/1000)*1000,
      groups:[],fingerprint}
  }
  const {id,seed,generation,issued,groups}=cursor
  const key=await aes(seed,phrase)
  const {common,sign}=await blockSigner(config,account,ttl,issued)
  const ticket=await createShareTicket(config,prefix,id,issued,ttl)
  const expires=issued+ttl*1000
  const url=await directShareUrl(null,id,seed,ticket,flag)
  const context=shareContext(null,id,flag)
  let previous=revision
  async function checkpoint(groups){
    if(!persistent) return
    const raw=utf8.encode(JSON.stringify({...cursor,groups}))
    try{
      const value=encode(await seal(ownerKey,raw,slot))
      signal?.throwIfAborted()
      check(localStorage.getItem(slot)===previous,'Publication ouverte dans une autre fenêtre.')
      localStorage.setItem(slot,value)
      check(localStorage.getItem(slot)===value,'Reprise locale indisponible.')
      previous=value
    }finally{raw.fill(0)}
  }
  onProgress({done:0,total})
  const table=await publishTable({config,key,ticket,files,total,sign,signal,onProgress,generation,groups,checkpoint})
  const plain=utf8.encode(JSON.stringify({v:3,common,treeVersion:1,folders,files,table}))
  let sealed
  try{
    check(plain.length<MAX-29,large)
    sealed=await seal(key,plain,context)
  }finally{plain.fill(0)}
  const digest=await sha256(sealed)
  await verifyTable?.()
  signal?.throwIfAborted()
  check(Date.now()+10000<expires,'Durée restante insuffisante. Recommencez avec une durée plus longue.')
  const etag=await shareRequest(()=>putShare(config,ticket,sealed,signal),signal)
  try{if(persistent && localStorage.getItem(slot)===previous) localStorage.removeItem(slot)}catch{}
  return {url,origin:config.url,id,etag,digest,expires,ids:roots,direct:true}
}

export async function createLink(config,account,entries,ids,secret,{paged=false,resumeTable,verifyTable,ttl,phrase='',signal,onProgress=()=>{},origin:approvedOrigin,webBase,ownerKey}){
  try{
    signal?.throwIfAborted()
    const direct=approvedOrigin===undefined
    const origin=direct?config.url:creationOrigin(approvedOrigin)
    if(direct){
      webBase=webBase===undefined?newLinkRoute().webBase:webBase
      check(ttl!==null,'Un partage S3 direct dure au maximum sept jours.')
    }
    if(webBase!==undefined) webBase=validateContext(webBase)
    supported(config.url)
    check((ttl===null && ownerKey || Number.isInteger(ttl)&&ttl>=1&&ttl<=604800) && typeof phrase==='string')
    check(!phrase || ![config.accessKey,config.secretKey].includes(phrase.trim()),
      'Utilisez une phrase distincte des clés S3.')
    if(paged){
      check(direct && webBase===null && tableEnabled(),'Tables réservées aux codes S3 directs.')
      return await createTableLink(config,account,plan(entries,ids,secret,false,true),
        {ownerKey,ttl,phrase,signal,onProgress,resumeTable,verifyTable})
    }
    const selection=plan(entries,ids,secret)
    const seed=randomId(),flag=phrase?'1':'0',key=await aes(seed,phrase)
    if(direct){
      const id=randomId()
      const {box,expires}=await buildBox(config,account,ttl,selection,
        {origin,webBase,seed,key,flag,version:1,signal,onProgress,context:shareContext(webBase,id,flag)})
      const ticket=await createShareTicket(config,sharePrefix(account),id,expires-ttl*1000,ttl)
      const url=await directShareUrl(webBase,id,seed,ticket,flag)
      check(Date.now()<expires,expired)
      const sealed=decode(box),digest=await sha256(sealed)
      const etag=await shareRequest(()=>putShare(config,ticket,sealed,signal),signal)
      return {url,origin,id,etag,digest,expires,ids:selection.roots,direct:true}
    }
    const {box,expires,accessUntil}=await buildBox(config,account,ttl,selection,{origin,webBase,seed,key,flag,ownerKey,version:1,signal,onProgress})
    const {id,token,readKey}=await request(origin,'',{box,ttl,once:false},signal)
    check(hex(id)&&hex(token)&&hex(readKey)&&new Set([id,token,readKey]).size===3)
    check(Date.now()<accessUntil,expired)
    const url=await linkUrl(origin,'link',id,readKey,seed,flag,webBase)
    signal?.throwIfAborted()
    return {url,origin,id,token,expires,ids:selection.roots,version:1,...(ttl===null?{accessUntil}:{})}
  }catch(error){fail(error,signal)}
}

function validateFile({id,path,name,size,type,modified,secret},message){
  check(hex(id)&&hex(secret)&&Number.isSafeInteger(size)&&size>=0&&size<=2*1024**4 &&
    Number.isSafeInteger(modified)&&modified>=0&&modified<=8640000000000000 &&
    typeof type==='string' && type.length<=255 && !/[\x00-\x1f\x7f]/.test(type),message)
  validatePath(path,name,message)
}
function validatePath(path,name,message){
  check(typeof path==='string' && path.length<=16384,message)
  const parts=path.split('/')
  check(parts.length<=64 && parts.at(-1)===name && parts.every(p=>p.trim() && p!=='.' && p!=='..' &&
    p.length<=255 && !/[\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(p)),message)
}
function validateFolder({id,path,name,modified}){
  check(hex(id) && Number.isSafeInteger(modified) && modified>=0 && modified<=8640000000000000)
  validatePath(path,name)
}
function folderEntry({id,parent,path,name,modified}){
  return Object.freeze({id,parent,path,name,modified,folder:true,size:0,type:'',resume:0,tags:[],favorite:false})
}
function publicEntry(file,parent,paged=false){
  validateFile(file)
  const {id,path,name,size,type,modified,signatures}=file
  check(paged?signatures===undefined:Array.isArray(signatures)&&signatures.length===Math.ceil(size/PART)&&signatures.every(hex))
  return Object.freeze({id,path,name,size,type,modified,parent,folder:false,resume:0,tags:[],favorite:false})
}
function sharedEntries({v,files,folders,treeVersion}){
  check(Array.isArray(files) && files.length<=10000)
  const ids=new Set(files.map(file=>file.id))
  check(ids.size===files.length)
  const entries=[]
  if(v===1 && treeVersion===undefined){
    // Legacy files carry paths only. Identical ancestor paths are indistinguishable.
    check(files.length && folders===undefined && files.every(file=>!Object.hasOwn(file,'parent')))
    const parents=new Map()
    let sequence=0
    for(const file of files){
      validateFile(file)
      let path='',parent=''
      for(const name of file.path.split('/').slice(0,-1)){
        path=path?path+'/'+name:name
        if(!parents.has(path)){
          check(parents.size+files.length<100000,large)
          let id
          do{id=(++sequence).toString(16).padStart(64,'0')}while(ids.has(id))
          parents.set(path,id)
          entries.push(folderEntry({id,parent,name,path,modified:0}))
        }
        parent=parents.get(path)
      }
      entries.push(publicEntry(file,parent))
    }
    return entries
  }
  check((v===1 || v===3) && treeVersion===1 && Array.isArray(folders) && folders.length+files.length>0 && folders.length+files.length<=10000)
  // Parent-first encoding prevents cycles and dangling or file-valued parents.
  const paths=new Map([['','']])
  function verify({parent,path,name}){
    check(paths.has(parent) && path===paths.get(parent)+name)
  }
  for(const folder of folders){
    validateFolder(folder)
    check(!ids.has(folder.id) && Object.keys(folder).length===5)
    verify(folder)
    ids.add(folder.id)
    paths.set(folder.id,folder.path+'/')
    entries.push(folderEntry(folder))
  }
  for(const file of files){
    verify(file)
    entries.push(publicEntry(file,file.parent,v===3))
  }
  return entries
}
function guest(common,files,entries,expires,watch,readSignature){
  const starts=new Map()
  let offset=0
  for(const file of files){starts.set(file.id,offset);offset+=Math.ceil(file.size/PART)}
  const controller=new AbortController(),signal=controller.signal
  const byId=new Map(files.map(file=>[file.id,file]))
  // A denied signed GET invalidates this file for this opening, including
  // parallel downloads and prefetched blocks. Other files retain their scope.
  const grants=new Map()
  function fileSignal(id){
    if(signal.aborted)return signal
    if(!byId.has(id))return
    if(!grants.has(id))grants.set(id,new AbortController())
    return grants.get(id).signal
  }
  const timer=setTimeout(lock,expires-Date.now())
  timer.unref?.()
  watch.signal.addEventListener('abort',lock,{once:true})
  function lock(){
    watch.signal.removeEventListener('abort',lock)
    watch.close()
    clearTimeout(timer)
    byId.clear()
    starts.clear()
    readSignature=null
    grants.clear()
    common=null
    entries=[]
    controller.abort()
  }
  function active(){
    if(Date.now()>=expires){lock();throw new LinkError(expired,'expired')}
    signal.throwIfAborted()
  }
  async function* chunks(id,startBlock=0,control={}){
    active()
    const file=byId.get(id)
    check(file && Number.isInteger(startBlock) && startBlock>=0 && startBlock<=Math.ceil(file.size/PART))
    const stop=AbortSignal.any([signal,fileSignal(id),control.signal].filter(Boolean))
    stop.throwIfAborted()
    const key=await aes(file.secret)
    for(let i=startBlock;i<Math.ceil(file.size/PART);i++){
      await control.wait?.()
      active()
      stop.throwIfAborted()
      const size=Math.min(PART,file.size-i*PART)
      const request=blockRequest(common,id,i)
      // Same signed GET only. Never refresh the manifest during playback.
      let signature
      try{signature=readSignature?await readSignature(starts.get(id)+i,stop):file.signatures[i]}
      catch{
        stop.throwIfAborted()
        throw new LinkError('Page de signatures indisponible ou modifiée. Vérifiez le réseau ou demandez un nouveau partage.','page')
      }
      active()
      stop.throwIfAborted()
      const url=request.url+signature
      let bytes,previous=0
      for(let attempt=0;;attempt++){
        active()
        stop.throwIfAborted()
        let response
        try{
          response=await fetch(url,{...secure,method:'GET',
            signal:AbortSignal.any([stop,AbortSignal.timeout(control.mediaRange?15000:60000)])})
          if(response.status===401 || response.status===403){
            const denied=new LinkError('Accès au fichier refusé.','denied')
            grants.get(id)?.abort(denied)
            void response.body?.cancel().catch(()=>{})
            throw denied
          }
          if(response.status===200 && !response.redirected){
            bytes=await bounded(response,size+29)
            break
          }
          await response.body?.cancel().catch(()=>{})
        }catch(error){
          stop.throwIfAborted()
          if(!(error instanceof TypeError || error.name==='TimeoutError'))
            throw new LinkError('Bloc reçu invalide.','integrity')
          response=null
        }
        active()
        stop.throwIfAborted()
        const status=response?.status ?? 0
        if(status===404) throw new LinkError('Bloc absent du stockage.','missing')
        const delay=rangeDelay(status,attempt,response?.headers.get('Retry-After'),previous)
        if(!control.mediaRange || delay===null)
          throw new LinkError('Lecture interrompue. Vérifiez le réseau ou le stockage.','network')
        previous=delay
        control.onState?.('retrying')
        await pause(delay,stop)
      }
      active()
      stop.throwIfAborted()
      let plain
      try{
        check(bytes.length===size+29)
        plain=await unseal(key,bytes,request.path.slice(1))
      }catch{
        throw new LinkError('Authentification du bloc impossible.','integrity')
      }
      try{active();stop.throwIfAborted()}
      catch(error){plain.fill(0);throw error}
      yield plain
    }
  }
  return Object.freeze({access:'reader',expires,signal,lock,chunks,fileSignal,
    isDenied:id=>grants.get(id)?.signal.aborted===true,
    preferences:Object.freeze({theme:'',audio:'',subtitle:''}),
    get revoked(){return watch.signal.aborted},
    get locked(){return signal.aborted || Date.now()>=expires},
    get entries(){return entries.slice()},
    view(){return {entries:entries.slice(),preferences:this.preferences,history:[],playlists:[],profiles:[]}},
    async read(id){
      active()
      check(byId.get(id)?.size<=256*1024**2,'Aperçu limité à 256 Mio.')
      const blocks=[]
      try{
        for await(const chunk of chunks(id)) blocks.push(chunk)
        active()
        fileSignal(id).throwIfAborted()
        return new Blob(blocks,{type:'application/octet-stream'})
      }finally{for(const block of blocks)block.fill(0)}
    }
  })
}

export async function openLink(fragment,phrase='',signal,confirmOrigin,incoming){
  let watch
  try{
    signal?.throwIfAborted()
    const direct=typeof fragment==='string' && fragment.startsWith('#link=s3.')
    let descriptor,id,readKey,seed,flag,context,bytes,origin
    if(direct){
      check(incoming?.confirmed===true)
      const {webBase}=incoming
      origin=incoming.origin
      ;({id,seed,flag,descriptor}=await parseDirectShare(fragment,webBase))
      check(descriptor.url===origin && descriptor.id===id)
      supported(origin)
      context=shareContext(webBase,id,flag)
    }else{
      origin=incomingOrigin(incoming)
      ;[id,readKey,seed,flag]=await parseLink(fragment,'link',origin,incoming?.webBase)
      context='GUUU-link-v1/'+flag
    }
    check(flag==='0'||phrase,phraseError,'phrase')
    watch=listen(origin,id,direct)
    const stop=signal?AbortSignal.any([signal,watch.signal]):watch.signal
    let relayExpiry=PERMANENT
    if(!direct){
      const response=await request(origin,'/read',{id,readKey},stop)
      // Older relays returned only the box. Never extend the signed S3 limit.
      if(Object.hasOwn(response,'expires')){
        check(Number.isSafeInteger(response.expires) && response.expires<=PERMANENT)
        relayExpiry=response.expires
        check(relayExpiry>Date.now(),expired,'expired')
      }
      bytes=decode(response.box)
    }
    const key=await aes(seed,flag==='1'?phrase:'')
    if(direct) bytes=await shareRequest(()=>getShare(descriptor,stop),stop)
    const plain=await unseal(key,bytes,context).catch(()=>{
      if(flag==='1') throw new LinkError(phraseError,'phrase')
      throw new LinkError()
    })
    let manifest
    try{manifest=json(plain)}finally{plain.fill(0)}
    const {v,common,files}=manifest
    check(v===1 || (v===3 && direct && incoming.webBase===null && manifest.treeVersion===1))
    if(direct) check(!manifest.permanent && sharePrefix(common.account)===descriptor.prefix &&
      ['url','region','accessKey','issued','ttl'].every(field=>common[field]===descriptor[field]))
    const normalized=normalize({...common,username:'guest',secretKey:'unused'})
    check(['url','region','accessKey'].every(k=>common[k]===normalized[k]))
    const entries=sharedEntries(manifest)
    blockRequest(common,entries[0].id,0)
    const expires=Math.min(relayExpiry,common.issued+common.ttl*1000)
    check(common.issued<=Date.now()+60000)
    check(expires>Date.now(),manifest.permanent?'Accès S3 à renouveler. Demandez au propriétaire d’actualiser ce même lien.':expired)
    signal?.throwIfAborted()
    if(!direct && !supported(common.url)) check(await confirmOrigin?.(common.url)===true,'Ouverture annulée.')
    signal?.throwIfAborted()
    check(expires>Date.now(),expired)
    watch.signal.throwIfAborted()
    const readSignature=v===3?signatureReader(key,descriptor,manifest.table,
      files.reduce((total,file)=>total+Math.ceil(file.size/PART),0)):undefined
    return guest(common,files,entries,expires,watch,readSignature)
  }catch(error){
    watch?.close()
    watch?.signal.throwIfAborted()
    fail(error,signal)
  }
}

// Shared transport for short-lived capabilities. No arbitrary URL or headers.
export const pairTransport=Object.freeze({encode,decode,hex,raw,aes,json,check,fail,supported,linkUrl,parseLink,
  request(origin,op,data,signal){
    check(['','/poll','/answer','/accept','/deliver','/cancel'].includes(op))
    return request(origin,'/pair'+op,data,signal)
  }})

function accessMetadata({kind,url,region,username,role}){
  check(kind==='kit' ? role==='kit' :
    kind==='invitation' && ['reader','depositor','contributor'].includes(role))
  const clean=normalize({url,region,username,accessKey:'-',secretKey:'-'})
  check(clean.url===url && clean.region===region && clean.username===username &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(username))
  check(/^inbox-[a-f0-9]{64}$/.test(username)===(role==='depositor'))
  supported(url)
  return {kind,url,region,username,role}
}
function accessBytes(bytes,kind){
  check(bytes.length>221 && bytes.length<=16384)
  const magic=kind==='kit'?'GUUUACC1':'GUUUINV1'
  check(new TextDecoder().decode(bytes.subarray(0,12))===magic+'GUK2' && bytes[192]===1)
}
export async function createAccessLink(blob,options){
  const {ttl,signal}=options
  try{
    signal?.throwIfAborted()
    const origin=creationOrigin(options.origin)
    const webBase=options.webBase===undefined ? undefined : validateContext(options.webBase)
    const metadata=accessMetadata(options)
    check(blob instanceof Blob && blob.size<=16384 && Number.isInteger(ttl) && ttl>=1 && ttl<=604800)
    const bytes=new Uint8Array(await blob.arrayBuffer())
    accessBytes(bytes,metadata.kind)
    const seed=randomId(),expires=Date.now()+ttl*1000
    const plain=utf8.encode(JSON.stringify({v:1,...metadata,expires,file:encode(bytes)}))
    let box
    try{box=encode(await seal(await aes(seed),plain,'GUUU-access-v1'))}finally{plain.fill(0)}
    const {id,token,readKey}=await request(origin,'',{box,ttl,once:true},signal)
    check(hex(id)&&hex(token)&&hex(readKey)&&new Set([id,token,readKey]).size===3)
    check(Date.now()<expires,expired)
    const url=await linkUrl(origin,'access',id,readKey,seed,undefined,webBase)
    signal?.throwIfAborted()
    return {url,origin,id,token,expires}
  }catch(error){fail(error,signal)}
}
export async function openAccessLink(fragment,{confirm,signal,incoming}={}){
  try{
    signal?.throwIfAborted()
    check(confirm===true,'Confirmez l’ouverture du lien à usage unique.')
    const origin=incomingOrigin(incoming)
    const [id,readKey,seed]=await parseLink(fragment,'access',origin,incoming?.webBase)
    const {box}=await request(origin,'/read',{id,readKey,confirm:true},signal)
    check(typeof box==='string' && box.length<=65536)
    const plain=await unseal(await aes(seed),decode(box),'GUUU-access-v1')
    let value
    try{value=json(plain)}finally{plain.fill(0)}
    check(value.v===1 && Number.isSafeInteger(value.expires) &&
      value.expires>Date.now() && value.expires<=Date.now()+604860000,expired)
    const metadata=accessMetadata(value)
    const bytes=decode(value.file)
    accessBytes(bytes,metadata.kind)
    signal?.throwIfAborted()
    return {...metadata,blob:new Blob([bytes],{type:'application/octet-stream'})}
  }catch(error){fail(error,signal)}
}

async function proofContext(origin,seed,roots,manifest,webBase){
  if(webBase!==undefined) return 'GUUU-owner-link-v2/'+await sha256(JSON.stringify([webBase,origin,seed,roots,manifest]))
  return 'GUUU-owner-link-v1/'+await sha256(JSON.stringify([origin,seed,roots,manifest]))
}
async function buildBox(config,account,ttl,{files,folders,total,roots},{origin,webBase,seed,key,flag,ownerKey,version,signal,onProgress,context}){
    const {common,sign}=await blockSigner(config,account,ttl??604800)
    const accessUntil=common.issued+common.ttl*1000
    const expires=ttl===null?PERMANENT:accessUntil
    let done=0
    onProgress({done,total})
    for(const file of files){
      for(let index=0;index*PART<file.size;index++){
        signal?.throwIfAborted()
        file.signatures.push(await sign(file.id,index))
        if(++done%16===0 || done===total) onProgress({done,total})
      }
    }
    signal?.throwIfAborted()
    const manifest={v:1,common,files,...(folders?{treeVersion:1,folders}:{}),version,...(ttl===null?{permanent:true}:{})}
    if(ownerKey){
      const context=await proofContext(origin,seed,roots,manifest,webBase)
      manifest.proof=encode(await seal(ownerKey,new Uint8Array(),context))
    }
    const plain=utf8.encode(JSON.stringify(manifest))
    let box
    try{box=encode(await seal(key,plain,context??'GUUU-link-v1/'+flag))}finally{plain.fill(0)}
    check(box.length<=MAX,large)
    check(Date.now()<accessUntil,expired)
    return {box,expires,accessUntil}
}

// Only paths and labels cross the review boundary, never manifest keys.
function reviewChanges(manifest,selection){
  const changes=[]
  for(const kind of ['folders','files']){
    const prior=new Map((manifest[kind]||[]).map(item=>[item.id,item]))
    for(const item of selection[kind]){
      const old=prior.get(item.id)
      prior.delete(item.id)
      if(!old) changes.push({action:'Ajout',path:item.path})
      else if(old.path!==item.path) changes.push({action:'Déplacement',from:old.path,path:item.path})
      else if(kind==='files' && ['size','modified','type','secret'].some(key=>old[key]!==item[key]))
        changes.push({action:'Modification',path:item.path})
    }
    for(const item of prior.values()) changes.push({action:'Retrait',path:item.path})
  }
  return changes
}

// A reader knows the link key, but cannot create an owner proof for other
// roots, a different expiry, or a modified snapshot. Old links remain readable.
export async function updateLink(config,account,entries,item,secret,
  {phrase='',signal,onProgress=()=>{},confirm,unchanged,refresh,ownerKey,automatic=false}){
  try{
    signal.throwIfAborted()
    const {id,token,origin,url,expires,ids,version}=item
    const permanent=expires===PERMANENT
    check(!automatic || permanent)
    check(!item.revoked && expires>Date.now(),expired)
    const legacy='Ce lien ne permet pas l’actualisation. Créez un nouveau lien.'
    const conflict='Lien modifié ailleurs. Vérifiez sa version.'
    check(Number.isSafeInteger(version) && version>0,legacy)
    const {fragment,webBase,origin:relay}=parsePublicLink(url)
    check(relay===origin,legacy)
    const [target,readKey,seed,flag]=await parseLink(fragment,'link',origin,webBase)
    check(id===target && (automatic || typeof confirm==='function') && ownerKey)
    check(flag==='0'||phrase,phraseError,'phrase')
    const previous=await request(origin,'/read',{id,readKey},signal)
    check(previous.version===version,conflict)
    check(Number.isSafeInteger(previous.expires) && previous.expires>=expires,legacy)
    const key=await aes(seed,flag==='1'?phrase:'')
    const plain=await unseal(key,decode(previous.box),'GUUU-link-v1/'+flag).catch(()=>{
      if(flag==='1') throw new LinkError(phraseError,'phrase')
      throw new LinkError()
    })
    let value
    try{value=json(plain)}finally{plain.fill(0)}
    const {proof,...manifest}=value
    const {common}=manifest
    check(proof && manifest.v===1 && manifest.version===version && common.account===account &&
      common.url===config.url && common.region===config.region &&
      (permanent ? manifest.permanent===true : !manifest.permanent && common.issued+common.ttl*1000===expires),legacy)
    const context=await proofContext(origin,seed,ids,manifest,webBase)
    await unseal(ownerKey,decode(proof),context)
    sharedEntries(manifest)
    if(automatic && common.issued+common.ttl*1000>Date.now()+3*86400000) return
    const selection=plan(entries,ids,secret)
    // Previously independent roots remain explicit even if now nested.
    selection.roots=ids
    const files=selection.files.map(({id,path,name,size})=>({id,path,name,size}))
    signal.throwIfAborted()
    unchanged()
    if(automatic){
      // Never publish new content without an explicit review. Check secrets,
      // paths and metadata too, irrespective of traversal order.
      const changed='Sélection modifiée. Actualisez le partage manuellement.'
      if(manifest.treeVersion===undefined){
        // Keep the original file-only format on unattended legacy renewals.
        delete selection.folders
        for(const file of selection.files) delete file.parent
      }else{
        const priorFolders=new Map(manifest.folders.map(folder=>[folder.id,folder]))
        check(priorFolders.size===selection.folders.length && selection.folders.every(folder=>
          JSON.stringify(folder)===JSON.stringify(priorFolders.get(folder.id))),changed)
      }
      const prior=new Map(manifest.files.map(({signatures,...file})=>[file.id,file]))
      check(prior.size===selection.files.length && selection.files.every(({signatures,...file})=>
        JSON.stringify(file)===JSON.stringify(prior.get(file.id))),'Sélection modifiée. Actualisez le partage manuellement.')
    }else check(await confirm({files,changes:reviewChanges(manifest,selection),folders:structuredClone(selection.folders),origin,version,expires})===true,'Actualisation annulée.')
    signal.throwIfAborted()
    unchanged()
    const ttl=permanent?null:expires/1000-Math.floor(Date.now()/1000)
    check(permanent || ttl>=1 && ttl<=604800,expired)
    const next=await buildBox(config,account,ttl,selection,
      {origin,webBase,seed,key,flag,ownerKey,version:version+1,signal,onProgress})
    signal.throwIfAborted()
    await refresh()
    check(next.expires===expires && Date.now()<next.accessUntil,expired)
    unchanged()
    const result=await request(origin,'/update',{id,token,version,box:next.box},signal)
    check(result.ok===true && result.version===version+1 && result.expires===previous.expires,conflict)
    return {version:result.version,expires,...(permanent?{accessUntil:next.accessUntil}:{})}
  }catch(error){fail(error,signal)}
}
