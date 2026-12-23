import {denyDelegation} from './iam.js'
import {artworkStore,forgetArtwork} from './artwork-cache.js'
import {moveResolver,validateTrash,projectTrash,trashSelection} from './trash.js'
import {legacyId,identityV1,identityV2,parseReference} from './vault-identity.js'
import {indexEligible,inventory,unchanged,usable,readIndex,publishIndex} from './journal-index.js'
import {loadLocalIndex,saveLocalIndex,clearLocalIndex} from './local-index.js'
import {createResumeStore} from './catalog-resume-store.js'
import {saveLocalAnchor,loadLocalAnchor,defaultAnchorBackend,anchorScopeKey,encodeAnchorPairs,anchorV2Digest} from './local-anchor.js'
import {matchesSearch} from './sort.js'
import {sendPairing} from './pairing.js'
import {parseLink,newLinkRoute} from './link-origin.js'
import {createLink,updateLink,removeDirectShare,verifyDirectShare} from './links.js'
import {profile} from './profiles.js'
import {ClipboardError,planPaste,projectMoves} from './clipboard.js'
import {mediaMetadata,validMedia} from './metadata.js'
import {thumbnailBytes,MAX_THUMB} from './thumbs.js'
import {normalize,S3,S3Error,transferRetry,ConcurrencyCoordinator} from './s3.js'
import {createKeys,unlockKeys,rewrapKeys,rewrapKeysWithPassword,seal,unseal,sha256,randomId} from './crypto.js'

const PART = 4 * 1024 ** 2, MAX_FILE = 2 * 1024 ** 4, MAX_EVENTS = 100000, MAX_WRITE_EVENTS = 1000000, MAX_READ = 2000000
const SMALL_FILE_MAX = 256 * 1024, DEFAULT_GROUP_SIZE = 256
// Reserve one journal slot for each observed deletion that can still be restored.
export function trashCapacity(used,pending,changes,restore,limit=MAX_EVENTS){
  return [used,pending,changes].every(integer) && changes>0 && pending<=used &&
    (restore ? changes<=pending && used+changes<=limit : used+pending+2*changes<=limit)
}
const encode = value => new TextEncoder().encode(JSON.stringify(value))
const decode = bytes => JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
export class VaultError extends Error {}
function check(ok, message='Index chiffré incohérent. Actualisez le compte.') {
  if (!ok) throw new VaultError(message)
}
function safeName(name) {
  check(typeof name === 'string' && name.trim() && name.length <= 255 &&
    !/[\\/\x00-\x1f\x7f]/.test(name) && name !== '.' && name !== '..', 'Nom de fichier ou de dossier invalide.')
  return name
}
const integer = n => Number.isSafeInteger(n) && n >= 0
function validate(e) {
  check(e?.v === 1 && validId(e.id) && integer(e.clock) && e.clock > 0 && e.clock < 2 ** 48)
  if(e.trash!==undefined) validateTrash(e)
  if (e.move!==undefined) {
    // RC8 interprets this extension as removing a nonexistent profile.
    check(e.op==='profile' && e.target===e.id && e.value===null &&
      Object.keys(e).length===7 && validId(e.move?.id) &&
      Object.keys(e.move).length===3 && e.move.id!==e.move.parent && (e.move.parent==='' || validId(e.move.parent)))
    safeName(e.move.name)
  }
  if (e.op === 'add') {
    safeName(e.name)
    check(e.importedAt===undefined || (integer(e.importedAt) && e.importedAt<=8640000000000000))
    check(e.media===undefined || (!e.folder && validMedia(e.media)))
    check(e.thumbnail===undefined || (typeof e.thumbnail==='boolean' && (!e.folder || !e.thumbnail)))
    check((!e.parent && e.parent === '' || validId(e.parent)) && typeof e.folder === 'boolean' &&
      integer(e.modified) && e.modified <= 8640000000000000 && integer(e.size) && e.size <= MAX_FILE &&
      typeof e.type === 'string' && e.type.length <= 255 &&
      (e.folder ? e.size === 0 && e.secret === '' : validId(e.secret)))
  } else if (e.op==='profile') {
    check(validId(e.target))
    if (e.value!==null) profile(e.value)
  } else if (e.op==='preference') {
    check(['theme','audio','subtitle'].includes(e.key) && typeof e.value==='string' &&
      e.value.length<=64 && !/[\x00-\x1f\x7f]/.test(e.value) &&
      (e.key!=='theme' || ['light','dark',''].includes(e.value)))
  } else {
    check(validId(e.target))
    if (e.op==='media') check(validMedia(e.value))
    else if (e.op === 'favorite') check(typeof e.value === 'boolean')
    else if (e.op==='playlist') {
      safeName(e.name)
      check(typeof e.value==='boolean')
    }
    else if (e.op === 'resume') check(Number.isFinite(e.value) && e.value >= 0 &&
      (e.at===undefined || (integer(e.at) && e.at<=8640000000000000)))
    else if (e.op === 'tags') check(Array.isArray(e.value) && e.value.length <= 32 &&
      e.value.every(t => typeof t === 'string' && t.trim() && t.length <= 64))
    else check(false)
  }
}

// Ordre logique puis identifiant pour les mises à jour concurrentes du même attribut.
// Chaque création possède son propre identifiant, les homonymes restent accessibles.
export function projection(events) { return project(events).entries }

export function project(events) {
  const {trash,...active}=projectAll(events)
  return active
}

function projectAll(events) {
  const removals=[]
  const preferences={theme:'',audio:'',subtitle:''}
  const groups=new Map(), latest=new Map(), profiles=new Map()
  check(events.length <= MAX_READ)
  const entries = new Map(), ids = new Set(), moves=[], depths=new Map([['',0]])
  for (const e of events) {
    validate(e)
    check(!ids.has(e.id))
    ids.add(e.id)
  }
  for (const e of [...events].sort((a,b) => a.clock-b.clock || (a.id < b.id ? -1 : 1))) {
    if (e.op === 'add') {
      const {id,parent,name,folder,size,type,modified} = e
      // Only previously validated folders can be parents.
      const depth=depths.get(parent)+1
      check(depth<=64)
      if(folder) depths.set(id,depth)
      entries.set(id,{id,parent,name,folder,size,type,modified,favorite:false,resume:0,tags:[],thumbnail:!!e.thumbnail})
      if (e.importedAt!==undefined) entries.get(id).importedAt=e.importedAt
      if (e.media) entries.get(id).media={...e.media}
    } else if (e.op==='preference') {
      preferences[e.key]=e.value
    } else if (e.op==='profile') {
      if(e.trash){
        check(entries.has(e.trash.id) && !profiles.has(e.id))
        removals.push(e)
        moves.push(e)
      }else if(e.move){
        check(entries.has(e.move.id) && (!e.move.parent || entries.get(e.move.parent)?.folder))
        check(!profiles.has(e.id))
        moves.push(e)
      }else if (e.value===null) profiles.delete(e.target)
      else profiles.set(e.target,{id:e.target,...profile(e.value)})
    } else {
      const entry = entries.get(e.target)
      check(entry)
      if (e.op==='media') {
        check(!entry.folder)
        entry.media={...e.value}
        continue
      }
      if (e.op==='playlist') {
        if (!groups.has(e.name)) groups.set(e.name,new Set())
        const members=groups.get(e.name)
        if (e.value) members.add(e.target)
        else members.delete(e.target)
        continue
      }
      if (e.op==='resume' && e.at!==undefined) latest.set(e.target,Math.max(latest.get(e.target)??0,e.at))
      entry[e.op] = e.op === 'tags' ? [...e.value] : e.value
    }
  }
  const playlists=Array.from(groups,([name,members])=>({name,ids:[...members]})).filter(p=>p.ids.length)
  const history=Array.from(latest,([id,at])=>({id,at})).sort((a,b)=>b.at-a.at)
  const physical=[...entries.values()]
  const ordered=moves.length>removals.length ? projectMoves(physical,moves,moveResolver()) : physical
  const visible=projectTrash(ordered,removals)
  const idsVisible=new Set(visible.entries.map(e=>e.id))
  return {...visible,preferences,profiles:[...profiles.values()],
    playlists:playlists.map(p=>({...p,ids:p.ids.filter(id=>idsVisible.has(id))})).filter(p=>p.ids.length),
    history:history.filter(row=>idsVisible.has(row.id))}
}

async function fileKey(secret) {
  const raw = Uint8Array.from(secret.match(/../g), pair => parseInt(pair,16))
  try { return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']) }
  finally { raw.fill(0) }
}

async function probe(store,signal) {
  signal?.throwIfAborted()
  const path = 'probe/'+randomId()
  const original = crypto.getRandomValues(new Uint8Array(32))
  await store.put(path,original)
  signal?.throwIfAborted()
  let refused = false
  try { await store.put(path,original.map(v=>v^255)) }
  catch (error) { if (error.code !== 'exists') throw error; refused = true }
  check(refused, 'Le stockage ne protège pas la création conditionnelle. Compte non créé.')
  signal?.throwIfAborted()
  const read = await store.get(path,32)
  check(read?.length === 32 && original.every((v,i)=>v===read[i]),'Échec du contrôle de non-écrasement.')
}

export const accountId = legacyId

export async function resolvedId(config) {
  return config.reference===undefined ? accountId(config) : parseReference(config.reference).id
}

// The portable identity is shared by intact copies, but local authority is not.
function connection(config,prefix,access) {
  return sha256(encode(['GUUU-connection-v1',config.url,config.region,prefix,access,config.accessKey]))
}

// Exact bytes reject duplicate keys, alternate encodings and unknown versions.
export function descriptor(prefix) {
  const {version,id}=parseReference(prefix)
  return version===2 ? JSON.stringify({version,id}) : null
}
export function keyScope(prefix) {
  const json=descriptor(prefix)
  return json ? prefix+'account.key\n'+json : prefix
}
async function readDescriptor(store,prefix,allowMissing=false) {
  const json=descriptor(prefix)
  if(!json) return true
  const expected=new TextEncoder().encode(json)
  const raw=await store.get('vault.json',expected.length)
  if(raw==null && allowMissing) return false
  check(raw?.length===expected.length && expected.every((v,i)=>raw[i]===v),'Descripteur du coffre absent ou incohérent.')
  return true
}
async function publishDescriptor(store,prefix) {
  try { await store.put('vault.json',new TextEncoder().encode(descriptor(prefix))) }
  catch(error) { if(error.code!=='exists') throw error }
  await readDescriptor(store,prefix)
}

// Include every known event, not just a sample. Older concurrent branches
// cannot be distinguished from substitutions without the full trust export.
async function journalCommitment(prefix,events,hashes,clock){
  const ids=[]
  for(const [id,event] of events) if(event.clock<=clock) ids.push(id)
  ids.sort()
  const records=ids.map(id=>{
    const hash=hashes.get(id)
    check(validId(hash))
    return id+hash
  })
  const digest=await sha256(encode(['GUUU-journal-anchor-v1',prefix,clock,records]))
  return Object.freeze({version:1,count:ids.length,clock,digest})
}
function changedJournal(details){
  return Object.assign(new VaultError('Journal différent du repère enregistré. Vérifiez les ajouts concurrents ou un éventuel recul par un audit manuel.'),{code:'journal_changed',...(details?{details}:{})})
}

function validAnchor(anchor,create,repairDescriptor){
  if(!anchor) return true
  if(create || repairDescriptor) return false
  if(anchor.version===2){
    return Object.keys(anchor).length===5 && integer(anchor.clock) && anchor.clock<2**48 &&
      integer(anchor.count) && (anchor.count===0)===(anchor.clock===0) &&
      validId(anchor.digest) && typeof anchor.storeGen==='string' && /^[a-f0-9]{16,64}$/.test(anchor.storeGen)
  }
  return Object.keys(anchor).length===4 && anchor.version===1 &&
    integer(anchor.clock) && anchor.clock<2**48 &&
    integer(anchor.count) && anchor.count<=MAX_READ && (anchor.count===0)===(anchor.clock===0) &&
    validId(anchor.digest)
}

export async function open(config,password,{journalAnchor=config?.journalAnchor,anchorProfileId=config?.anchorProfileId,anchorBackend,trustFile=config?.trustFile,reference=config?.reference,create=false,automatic=false,version,onRecovery,onReference,repairDescriptor=false,recover=false,kit=false,skipIndex=false,windowsLauncher=false,signal,onFolder,onDiagnostics,onProgress=()=>{}}={}) {
  check(globalThis.crypto?.subtle,'WebCrypto indisponible. Utilisez une origine HTTPS.')
  check(typeof password === 'string' && password.length <= 4096 && !(create && recover),'Mode de connexion invalide.')
  const anchor=journalAnchor===undefined ? undefined : {...journalAnchor}
  if(!validAnchor(anchor,create,repairDescriptor)) throw changedJournal({reason:'invalid_anchor'})
  const metrics=typeof onDiagnostics==='function' ? {pages:0,gets:0,bytes:0,peak:0} : null
  const started=metrics && performance.now()
  const mark=phase=>{ if(metrics) metrics[phase]=Math.round(performance.now()-started) }
  check(config?.reference===undefined || config.reference===reference,'Références incompatibles.')
  check(reference===undefined || !create,'Une référence désigne un coffre existant.')
  const explicit=reference===undefined ? null : parseReference(reference)
  const normalized=normalize(explicit && !config?.username ? {...config,username:'Coffre'} : config)
  const format=version ?? explicit?.version ?? 1
  check((format===1 || format===2) && (explicit ? explicit.version===format : create || format===1),'Version de coffre incompatible.')
  check(!repairDescriptor || (!create && format===2 && !kit),'Réparation incompatible.')
  check(format!==2 || (!kit && (!create || globalThis.guuuCreateV2!==false)),'Création v2 indisponible.')
  const {id,prefix}=explicit ?? (format===2 ? identityV2(randomId()) : identityV1(await accountId(normalized)))
  const moved=format===2 || (explicit && await accountId(normalized)!==id)
  const coordinates=moved ? {...normalized,reference:prefix} : normalized
  const controller = new AbortController()
  const store = new S3(normalized,prefix,controller.signal)
  const path = 'account.key'
  const cancel=()=>controller.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort',cancel,{once:true})
  try {
    onProgress('Vérification du stockage…')
    controller.signal.throwIfAborted()
    const creating=automatic && create && !kit
    const preflight=async()=>{
      controller.signal.throwIfAborted()
      try{
        if(format===2) await S3.assertEmptyRoots(normalized,controller.signal)
        controller.signal.throwIfAborted()
        const paths=await store.list('')
        controller.signal.throwIfAborted()
        check(!paths.includes(path),'Ce compte existe déjà. Choisissez Se connecter.')
        check(!paths.some(key=>!/^probe\/[a-f0-9]{64}$/.test(key)),
          'Cet espace contient des données. Recherchez le coffre existant ou utilisez sa référence.')
        return paths
      }catch(error){
        controller.signal.throwIfAborted()
        if(error.status===403) throw Object.assign(new S3Error(
          'Inventaire refusé. Création arrêtée. Pour ouvrir un coffre existant, indiquez sa référence ou demandez les droits de lecture.'),{status:403})
        throw error
      }
    }
    // Both IAM checks must succeed before decryption. Keep creation strictly sequential.
    const [listed,existing,complete] = await Promise.all([
      creating ? preflight() : store.list(create && format===2 ? '' : path),
      create ? null : store.get(path,184),
      create ? true : readDescriptor(store,prefix,true)
    ])
    controller.signal.throwIfAborted()
    mark('accountMs')
    const exists = listed.includes(path)
    let key, recovery, envelope
    if (create) {
      check(!exists,'Ce compte existe déjà. Choisissez Se connecter.')
      if(format===2){
        check(listed.length===0,'Préfixe de coffre déjà utilisé.')
        await onReference?.(prefix)
      }
      if(kit) check(!(await store.list('journal/')).length,'Journal déjà présent. Activation refusée.')
      check(Array.from(password).length >= 12,'Choisissez au moins 12 caractères.')
      onProgress('Vérification de la création conditionnelle…')
      if(format===1) await probe(store,controller.signal)
      onProgress('Création des clés de chiffrement…')
      controller.signal.throwIfAborted()
      const created = await createKeys(password,keyScope(prefix))
      controller.signal.throwIfAborted()
      if(format===2 && onRecovery){
        check(await onRecovery(created.recovery,prefix)===true,'Création annulée avant publication des clés.')
      }
      controller.signal.throwIfAborted()
      if(format===2){
        // Recovery acknowledgement can take minutes. Detect a new vault
        // published by another device during that interval before any PUT.
        if(creating) await preflight()
        await probe(store,controller.signal)
      }
      controller.signal.throwIfAborted()
      try { await store.put(path,created.envelope) }
      catch (error) {
        if (error.code === 'exists') throw new VaultError('Ce compte vient d’être créé ailleurs. Utilisez Se connecter avec son mot de passe.')
        throw new VaultError('Création non confirmée. Essayez Se connecter avec le même mot de passe avant de recommencer.')
      }
      controller.signal.throwIfAborted()
      const saved = await store.get(path,184).catch(()=>null)
      check(saved?.length === 184 && created.envelope.every((v,i)=>v===saved[i]),'Création non confirmée. Réessayez en mode connexion.')
      envelope = saved
      key = created.key
      recovery = format===2 && onRecovery ? undefined : created.recovery
      if(format===2) await publishDescriptor(store,prefix)
    } else {
      check(exists,'Compte introuvable. Vérifiez le bucket et l’identifiant.')
      envelope = existing
      check(envelope,'Enveloppe du compte absente.')
      onProgress('Déverrouillage du coffre sur cet appareil…')
      controller.signal.throwIfAborted()
      try { key = await unlockKeys(envelope,password,keyScope(prefix),recover) }
      catch { throw new VaultError(recover
          ? 'Clé de récupération incorrecte ou enveloppe du compte altérée.'
          : 'Mot de passe incorrect ou enveloppe du compte altérée.') }
      controller.signal.throwIfAborted()
    }
    if(!complete){
      if(!repairDescriptor) throw Object.assign(new VaultError('Création v2 incomplète. Confirmez la publication du descripteur manquant.'),{code:'missing_descriptor'})
      await publishDescriptor(store,prefix)
    }
    const session = new Session(sessionToken, id, coordinates, prefix, key, recovery, store, controller, envelope.slice(), 'owner', coordinates, await connection(normalized,prefix,'owner'),create)
    onProgress('Inventaire du journal chiffré…')
    mark('keyReadyMs')
    await session.initializeJournal(onProgress,anchor ? undefined : onFolder,metrics,skipIndex || create || recover || kit,anchor,{anchorProfileId,anchorBackend,trustFile,windowsLauncher})
    mark('indexedMs')
    controller.signal.throwIfAborted()
    return session
  } catch (error) {
    controller.abort()
    signal?.throwIfAborted()
    throw error
  } finally {
    signal?.removeEventListener('abort',cancel)
    if(metrics){
      mark('totalMs')
      metrics.retries=store.retries
      metrics.outcome=signal?.aborted?'cancelled':controller.signal.aborted?'failed':'ready'
      // Observers must never change connection semantics.
      try { Promise.resolve(onDiagnostics({...metrics})).catch(()=>{}) } catch {}
    }
  }
}

// Read-only diagnostic from the locked screen (Audit J2).
// Never activates a session, never writes to S3, never modifies profile/keyring/index/resume.
export async function diagnoseJournal(config,password,{journalAnchor=config?.journalAnchor,anchorProfileId=config?.anchorProfileId,anchorBackend,trustFile,reference=config?.reference,signal,onProgress=()=>{}}={}){
  check(globalThis.crypto?.subtle,'WebCrypto indisponible. Utilisez une origine HTTPS.')
  check(typeof password==='string' && password.length<=4096,'Mot de passe invalide.')
  const explicit=reference===undefined ? null : parseReference(reference)
  const normalized=normalize(explicit && !config?.username ? {...config,username:'Coffre'} : config)
  const {id,prefix}=explicit ?? identityV1(await accountId(normalized))
  const moved=explicit && (explicit.version===2 || await accountId(normalized)!==id)
  const coordinates=moved ? {...normalized,reference:prefix} : normalized
  const controller=new AbortController()
  const store=new S3(normalized,prefix,controller.signal)
  const cancel=()=>controller.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort',cancel,{once:true})
  let session
  try{
    onProgress('Authentification en lecture seule…')
    const [listed,envelope,complete]=await Promise.all([
      store.list('account.key'),
      store.get('account.key',184),
      readDescriptor(store,prefix,true)
    ])
    controller.signal.throwIfAborted()
    check(listed.includes('account.key') && envelope,'Compte introuvable ou enveloppe absente.')
    check(complete,'Descripteur v2 absent ou incohérent.')
    let key
    try{ key=await unlockKeys(envelope,password,keyScope(prefix),false) }
    catch{ throw new VaultError('Mot de passe incorrect ou enveloppe du compte altérée.') }
    controller.signal.throwIfAborted()
    session=new Session(sessionToken,id,coordinates,prefix,key,undefined,store,controller,envelope.slice(),'owner',coordinates,await connection(normalized,prefix,'owner'))
    onProgress('Lecture intégrale du journal sans cache…')
    const snapshot=await session.readFullSnapshotForDiagnostic(onProgress,signal)
    controller.signal.throwIfAborted()
    const remoteCount=snapshot.hashes.size
    const anchor=journalAnchor
    if(!anchor){
      return {
        status:'no_anchor',anchorVersion:0,knownCount:0,remoteCount,addedCount:remoteCount,
        missingCount:0,replacedCount:0,canRetry:true,canRebaseline:false,
        detail:'Aucun repère local enregistré pour ce profil. Vous pouvez vous connecter normalement.'
      }
    }
    if(!validAnchor(anchor,false,false)){
      return {
        status:'anchor_invalid',anchorVersion:anchor.version||0,knownCount:0,remoteCount,addedCount:0,
        missingCount:0,replacedCount:0,canRetry:false,canRebaseline:true,
        detail:'Le repère local enregistré est illisible ou mal formé.'
      }
    }
    if(anchor.version===2){
      const loaded=await loadLocalAnchor(key,{profileId:anchorProfileId||id,prefix,origin:normalized.url},{
        expectedGen:anchor.storeGen,expectedDigest:anchor.digest,expectedCount:anchor.count,backend:anchorBackend
      })
      if(!loaded){
        return {
          status:'anchor_missing',anchorVersion:2,knownCount:anchor.count,remoteCount,addedCount:0,
          missingCount:0,replacedCount:0,canRetry:false,canRebaseline:true,
          detail:'Les données chiffrées du repère local v2 sont absentes ou altérées sur cet appareil.'
        }
      }
      let missingCount=0, replacedCount=0
      for(const [evId,digest] of loaded.hashes){
        const cur=snapshot.hashes.get(evId)
        if(cur===undefined) missingCount++
        else if(cur!==digest) replacedCount++
      }
      if(missingCount || replacedCount){
        return {
          status:'missing_or_replaced',anchorVersion:2,knownCount:loaded.hashes.size,remoteCount,
          addedCount:Math.max(0,remoteCount-(loaded.hashes.size-missingCount)),
          missingCount,replacedCount,canRetry:false,canRebaseline:false,
          detail:`${missingCount} événement(s) connu(s) absent(s) et ${replacedCount} remplacé(s). Maintenez le blocage et restaurez depuis une copie vérifiée.`
        }
      }
      return {
        status:'ok_v2',anchorVersion:2,knownCount:loaded.hashes.size,remoteCount,
        addedCount:remoteCount-loaded.hashes.size,missingCount:0,replacedCount:0,
        canRetry:true,canRebaseline:false,
        detail:`Tous les ${loaded.hashes.size} événement(s) connus sont présents et identiques (${remoteCount-loaded.hashes.size} ajout(s)). Vous pouvez réessayer la connexion.`
      }
    }
    // Anchor v1
    const known=await journalCommitment(prefix,snapshot.next,snapshot.hashes,anchor.clock)
    if(known.count===anchor.count && known.digest===anchor.digest){
      return {
        status:'ok_v1_upgradeable',anchorVersion:1,knownCount:anchor.count,remoteCount,
        addedCount:remoteCount-anchor.count,missingCount:0,replacedCount:0,
        canRetry:true,canRebaseline:false,
        detail:`Le repère v1 correspond exactement (${anchor.count} événements connus, ${remoteCount-anchor.count} ajout(s)). La connexion peut passer au repère v2.`
      }
    }
    if(trustFile instanceof Blob){
      try{
        const {decodeTrust}=await import('./trust.js')
        const refHashes=await decodeTrust(key,id,trustFile)
        let missingCount=0, replacedCount=0
        const refEvents=new Map()
        for(const [evId,digest] of refHashes){
          const cur=snapshot.hashes.get(evId)
          if(cur===undefined) missingCount++
          else if(cur!==digest) replacedCount++
          else if(snapshot.next.has(evId)) refEvents.set(evId,snapshot.next.get(evId))
        }
        if(missingCount || replacedCount){
          return {
            status:'missing_or_replaced',anchorVersion:1,knownCount:refHashes.size,remoteCount,
            addedCount:0,missingCount,replacedCount,canRetry:false,canRebaseline:false,
            detail:`Le repère importé détecte ${missingCount} événement(s) absent(s) et ${replacedCount} remplacé(s). Maintenez le blocage.`
          }
        }
        const recomputed=await journalCommitment(prefix,refEvents,refHashes,anchor.clock)
        if(recomputed.count===anchor.count && recomputed.digest===anchor.digest){
          return {
            status:'ok_v1_via_trust',anchorVersion:1,knownCount:refHashes.size,remoteCount,
            addedCount:remoteCount-refHashes.size,missingCount:0,replacedCount:0,
            canRetry:true,canRebaseline:false,
            detail:`Le repère de confiance importé confirme le repère v1 enregistré et l’inclusion des ${refHashes.size} événements connus (${remoteCount-refHashes.size} ajout(s)).`
          }
        }
        return {
          status:'v1_uncertain',anchorVersion:1,knownCount:anchor.count,remoteCount,
          addedCount:0,missingCount:0,replacedCount:0,canRetry:false,canRebaseline:true,
          detail:'Le fichier de confiance importé est valide mais ne correspond pas exactement au repère v1 enregistré (export plus ancien ou partiel).'
        }
      }catch{
        return {
          status:'v1_uncertain',anchorVersion:1,knownCount:anchor.count,remoteCount,
          addedCount:0,missingCount:0,replacedCount:0,canRetry:false,canRebaseline:true,
          detail:'Le fichier de confiance importé est illisible ou lié à un autre compte.'
        }
      }
    }
    return {
      status:'v1_uncertain',anchorVersion:1,knownCount:anchor.count,remoteCount,
      addedCount:0,missingCount:0,replacedCount:0,canRetry:false,canRebaseline:true,
      detail:`Le repère v1 enregistré (${anchor.count} événements jusqu’à l’horloge ${anchor.clock}) diverge de la vue distante (${known.count} événements jusqu’à cette horloge, ${remoteCount} au total). Un ajout concurrent d’un autre appareil ou une modification peut l’expliquer. Importez un repère .guuutrust de confiance ou comparez avec un appareil de référence.`
    }
  }catch(error){
    if(error instanceof S3Error || error?.name==='TypeError' || error?.status===401 || error?.status===403){
      return {
        status:'network_or_access_error',anchorVersion:journalAnchor?.version||0,knownCount:journalAnchor?.count||0,
        remoteCount:0,addedCount:0,missingCount:0,replacedCount:0,canRetry:true,canRebaseline:false,
        detail:error.status===401 || error.status===403
          ? 'Accès S3 refusé. Vérifiez vos clés et permissions, aucun recul n’est prouvé.'
          : 'Erreur réseau ou stockage temporairement inaccessible. Vérifiez la connexion puis réessayez.'
      }
    }
    throw error
  }finally{
    signal?.removeEventListener('abort',cancel)
    if(session) session.lock()
    else controller.abort()
  }
}

// Explicit separate rebaseline after user backup + warning acknowledgement (Audit J2).
export async function rebaselineJournalAnchor(config,password,{profileId,anchorBackend,reference=config?.reference,signal,onProgress=()=>{}}={}){
  check(globalThis.crypto?.subtle,'WebCrypto indisponible. Utilisez une origine HTTPS.')
  const explicit=reference===undefined ? null : parseReference(reference)
  const normalized=normalize(explicit && !config?.username ? {...config,username:'Coffre'} : config)
  const {id,prefix}=explicit ?? identityV1(await accountId(normalized))
  const moved=explicit && (explicit.version===2 || await accountId(normalized)!==id)
  const coordinates=moved ? {...normalized,reference:prefix} : normalized
  const controller=new AbortController()
  const store=new S3(normalized,prefix,controller.signal)
  const cancel=()=>controller.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort',cancel,{once:true})
  let session
  try{
    onProgress('Relecture intégrale pour établir le nouveau repère v2…')
    const [listed,envelope,complete]=await Promise.all([
      store.list('account.key'),
      store.get('account.key',184),
      readDescriptor(store,prefix,true)
    ])
    check(listed.includes('account.key') && envelope && complete,'Compte introuvable ou descripteur absent.')
    const key=await unlockKeys(envelope,password,keyScope(prefix),false)
    session=new Session(sessionToken,id,coordinates,prefix,key,undefined,store,controller,envelope.slice(),'owner',coordinates,await connection(normalized,prefix,'owner'))
    const snapshot=await session.readFullSnapshotForDiagnostic(onProgress,signal)
    controller.signal.throwIfAborted()
    const generation=randomId()
    return await saveLocalAnchor(key,{profileId:profileId||id,prefix,origin:normalized.url},snapshot.hashes,{
      clock:snapshot.clock,generation,backend:anchorBackend
    })
  }finally{
    signal?.removeEventListener('abort',cancel)
    if(session) session.lock()
    else controller.abort()
  }
}

const inboxName = /^inbox-[0-9a-f]{64}$/
const forbidden = 'Action non autorisée pour cette invitation.'

// Le transport invité ne fournit jamais de PUT général à une session invitée.
// Les droits effectifs côté fournisseur doivent aussi limiter les clés S3.
function invitedStore(store,access) {
  return {
    withSignal:signal=>invitedStore(store.withSignal(signal),access),
    list:path=>store.list(path),
    get(path,max,opening,media) {
      check(access==='reader' || path==='account.key' || path==='vault.json' || /^journal\/[a-f0-9]{64}$/.test(path),forbidden)
      return store.get(path,max,false,media)
    },
    put(path,bytes) {
      check(access==='inbox' && /^(?:(?:journal|thumb)\/[a-f0-9]{64}|data\/[a-f0-9]{64}\/[0-9]+)$/.test(path),forbidden)
      return store.put(path,bytes)
    }
  }
}

export async function openInvited(config,phrase,descriptor,access) {
  check((access==='reader' || access==='inbox') && typeof phrase==='string' && phrase.length<=4096,forbidden)
  const {username,envelope,fingerprint}=descriptor || {}
  check(typeof username==='string' && envelope instanceof Uint8Array && envelope.length===184 &&
    validId(fingerprint) && inboxName.test(username)===(access==='inbox'),forbidden)
  const wrapped=new Uint8Array(envelope)
  const normalized=normalize({...config,username})
  check(normalized.username===username,forbidden)
  const {id,prefix}=descriptor.reference===undefined ? identityV1(await accountId(normalized)) : parseReference(descriptor.reference)
  const coordinates=descriptor.reference===undefined ? normalized : {...normalized,reference:prefix}
  const controller=new AbortController()
  const store=invitedStore(new S3(normalized,prefix,controller.signal),access)
  try {
    const [original]=await Promise.all([store.get('account.key',184),readDescriptor(store,prefix)])
    check(original?.length===184 && await sha256(original)===fingerprint,
      'Compte modifié ou invitation périmée.')
    const {unlockInvitationKeys}=await import('./crypto.js')
    const key=await unlockInvitationKeys(wrapped,phrase,keyScope(prefix))
    const session=new Session(sessionToken,id,coordinates,prefix,key,undefined,store,controller,original,access,undefined,await connection(normalized,prefix,access))
    await session.initializeJournal()
    return session
  } catch (error) {
    controller.abort()
    if (error instanceof VaultError) throw error
    throw new VaultError('Vérifiez les clés de stockage, la phrase et l’invitation.')
  } finally { wrapped.fill(0) }
}

const sessionToken = Symbol()
// Only ciphertext survives locking. Temporary desktop HTTP origins must
// never leave capabilities on a port that a different process could reuse.
const linkMemory=new Map()
const stableOrigin=()=>globalThis.location?.origin?.startsWith('https://')===true
const linkLimit=1024**2, historyLimit=3*linkLimit
function historyBase64(bytes){
  let binary=''
  for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(binary)
}
// One atomic storage slot. Every page authenticates its generation, position
// and page count. Small registries remain readable by v1 clients.
async function sealHistory(key,context,items,raw){
  if(items.length<=50 && items.reduce((n,item)=>n+item.ids.length,0)<=16000 && raw.length<=linkLimit)
    return historyBase64(await seal(key,raw,context))
  if(globalThis.document){
    const flags=document.head.querySelectorAll('meta[name="guuu-history-pages"]')
    check(flags.length===1 && flags[0].content==='enabled','Écriture paginée désactivée.')
  }
  const generation=randomId(), count=Math.ceil(items.length/10), pages=[]
  for(let i=0;i<count;i++){
    const page=encode(items.slice(i*10,i*10+10))
    try{pages.push(historyBase64(await seal(key,page,context+'/pages-v2/'+generation+'/'+count+'/'+i)))}
    finally{page.fill(0)}
  }
  return JSON.stringify({v:2,generation,pages})
}
async function unsealHistory(key,context,text){
  check(typeof text==='string' && text.length<=4200000)
  async function read(data,aad){
    const raw=await unseal(key,Uint8Array.from(atob(data),c=>c.charCodeAt(0)),aad)
    try{return decode(raw)}finally{raw.fill(0)}
  }
  if(!text.startsWith('{')){
    check(text.length<=1398140)
    const items=await read(text,context)
    check(Array.isArray(items) && items.length<=50)
    return linkHistory(items)
  }
  const {v,generation,pages}=JSON.parse(text)
  check(v===2 && validId(generation) && Array.isArray(pages) && pages.length>0 && pages.length<=20)
  const items=[]
  for(const [i,page] of pages.entries()){
    check(typeof page==='string')
    const rows=await read(page,context+'/pages-v2/'+generation+'/'+pages.length+'/'+i)
    check(Array.isArray(rows) && rows.length>0 && rows.length<=10)
    items.push(...rows)
  }
  return linkHistory(items)
}
function linkHistory(items){
  const message='Historique de liens invalide ou trop volumineux.'
  check(Array.isArray(items) && items.length<=200,message)
  const seen=new Set()
  let total=0
  return items.map(({id,token,url,origin,expires,ids,label,revoked,version,accessUntil,direct,etag,digest})=>{
    const parsed=parseLink(url)
    check(validId(id) && !seen.has(id) && parsed.origin===origin &&
      (direct===true ? parsed.direct===true && parsed.fragment.startsWith('#link=s3.'+id+'.') &&
        version===undefined && accessUntil===undefined && token===undefined &&
        (etag===null || typeof etag==='string' && /^"[a-zA-Z0-9._-]{1,128}"$/.test(etag))
        : direct===undefined && validId(token) && parsed.fragment.startsWith('#link='+id+'.')) && integer(expires) && expires<=8640000000000000 &&
      typeof label==='string' && label.length<=256 && Array.isArray(ids) && ids.length>0 &&
      ids.length<=10000 && (total+=ids.length)<=45000 && ids.every(validId) &&
      (accessUntil===undefined || expires===8640000000000000 && integer(accessUntil) && accessUntil<expires) &&
      (version===undefined || integer(version) && version>0) &&
      (digest===undefined || direct && validId(digest)) &&
      (revoked===undefined || typeof revoked==='boolean'),message)
    seen.add(id)
    return {id,...(direct?{direct,etag,...(digest?{digest}:{})}:{token}),url,origin,expires,ids:[...ids],label,...(accessUntil===undefined?{}:{accessUntil}),...(version===undefined?{}:{version}),...(revoked===undefined?{}:{revoked})}
  })
}

function folderIndex(entries,parents){
  const folders=new Map(), children=new Map(), tags=new Set()
  for(const entry of entries){
    if(entry.folder){
      folders.set(entry.id,entry)
      parents?.set(entry.id,entry.parent)
    }
    let siblings=children.get(entry.parent)
    if(!siblings) children.set(entry.parent,siblings=[])
    siblings.push(entry)
    for(const tag of entry.tags) tags.add(tag)
  }
  return {folders,children,tags:[...tags]}
}

class Session {
  #config; #access
  get access() { return this.#access }
  #owner() { this.#active(); check(this.#access==='owner',forbidden) }
  #deposit() { this.#active(); check(this.#access!=='reader',forbidden) }
  #coordinates; #id; #envelope; #hashes=new Map()
  #connectionId
  get connectionId() { return this.#connectionId }
  get reference() { return this.#prefix }
  get version() { return parseReference(this.#prefix).version }
  get id() { return this.#id }
  #observers=new Set()
  onJournalChange(fn){
    this.#owner()
    check(typeof fn==='function')
    this.#observers.add(fn)
    return ()=>this.#observers.delete(fn)
  }
  #notifyJournal(){
    for(const fn of this.#observers) queueMicrotask(()=>{
      if(!this.locked && this.#observers.has(fn)){
        try{Promise.resolve(fn()).catch(()=>{})}catch{}
      }
    })
  }
  #anchor
  #anchorV2
  #localAnchorIdentity(profileId){
    return {profileId:profileId || this.#uploadProfile || this.id,prefix:this.#prefix,origin:this.#config?.url || this.#coordinates?.url || ''}
  }
  async journalAnchor(){
    this.#owner()
    // Only reuse a commitment in the same authenticated session and revision.
    const pending=this.#anchor ??= journalCommitment(this.#prefix,this.#events,this.#hashes,this.#clock)
    const result=await pending.catch(error=>{
      if(this.#anchor===pending) this.#anchor=undefined
      throw error
    })
    this.#owner()
    return result
  }
  async saveJournalAnchorV2(profileId,backend){
    this.#owner()
    const targetId=profileId || this.#uploadProfile || this.id
    // Audit B1: capture immutable snapshot BEFORE the first await!
    const snapshotHashes=new Map(this.#hashes)
    const rev=snapshotHashes.size
    const clock=this.#clock
    if(this.#anchorV2 && this.#anchorV2.profileId===targetId && this.#anchorV2.rev===rev && this.#anchorV2.clock===clock && !backend){
      return this.#anchorV2.meta
    }
    const generation=randomId()
    const meta=await saveLocalAnchor(this.#key,this.#localAnchorIdentity(targetId),snapshotHashes,{clock,generation,backend})
    this.#owner()
    if(!backend && this.revision===rev && this.#clock===clock){
      this.#anchorV2={profileId:targetId,rev,clock,meta}
    }
    return meta
  }
  async loadJournalAnchorV2(profileId,meta,backend){
    this.#owner()
    if(!meta || meta.version!==2) return null
    const targetId=profileId || this.#uploadProfile || this.id
    return loadLocalAnchor(this.#key,this.#localAnchorIdentity(targetId),{
      expectedGen:meta.storeGen,expectedDigest:meta.digest,expectedCount:meta.count,backend
    })
  }
  journalHashesSnapshot(){
    this.#owner()
    return new Map(this.#hashes)
  }
  async localFingerprint(){ return sha256(this.#envelope) }
  get coordinates() { return this.#coordinates }
  get profiles() { return this.#access==='owner' ? structuredClone(this.#projection().profiles) : [] }
  #parents=new Map()
  #visible=new Set()
  #pendingRestores=new Set()
  #nameIndex=null
  #treeRevision=0
  #playlistRevision=0
  journalCapacity(){
    this.#active()
    const used=this.revision
    const reserved=this.#pendingRestores.size
    const remaining=Math.max(0,MAX_WRITE_EVENTS-used-reserved)
    return {used,reserved,writeLimit:MAX_WRITE_EVENTS,readLimit:MAX_READ,remaining,nearLimit:used+reserved>=MAX_WRITE_EVENTS*0.9}
  }
  #key; #store; #controller; #prefix; #events = new Map(); #clock = 0; #queue = Promise.resolve()
  constructor(token,id,{url,region,username,reference},prefix,key,recovery,store,controller,envelope,access,config,connectionId,created=false) {
    this.newVault=created
    this.#connectionId=connectionId
    this.#access=access
    this.#config=config
    this.#envelope=envelope
    check(token===sessionToken)
    this.#coordinates=Object.freeze({url,region,username,...(reference ? {reference} : {})})
    this.#id=id; this.label=username; this.recovery=recovery
    this.#prefix=prefix; this.#key=key; this.#store=this.#guardReads(store); this.#controller=controller
  }
  #denial
  get revoked(){ return !!this.#denial }
  #guardReads(store){
    // A denied source read invalidates the entire local projection. Failure
    // to write or to read an optional index does not revoke a read-only user.
    for(const method of ['list','get']){
      const read=store[method].bind(store)
      store[method]=async(path,...args)=>{
        try { return await read(path,...args) }
        catch(error){
          if(!this.locked && (error.status===401 || error.status===403) &&
            /^(?:account\.key$|vault\.json$|journal\/|data\/|thumb\/)/.test(path)){
            // Other parallel GETs may reject first when lock aborts them.
            // Keep only the status, never an externally supplied message.
            this.#denial=error.status
            forgetArtwork(this.#artProfile)
            this.lock()
          }
          throw error
        }
      }
    }
    return store
  }
  get signal() { return this.#controller.signal }
  get locked() { return this.#controller.signal.aborted }
  get revision() { return this.#events.size }
  // Private to this unlocked session. Never return references to the projected journal.
  #cached; #index; #indexedEvents=0
  get indexedEvents(){ return this.locked ? 0 : this.#indexedEvents }
  #projection() {
    return this.#cached ??= projectAll([...this.#events.values()])
  }
  get entries() { return structuredClone(this.#projection().entries) }
  *catalogEntries(){
    this.#active()
    for(const entry of this.#projection().entries){
      this.#active()
      yield structuredClone(entry)
    }
  }
  async openResumeStore(){
    this.#active()
    return createResumeStore(this,this.#key,{...this.#localIndexIdentity(),nativeProfile:this.#uploadProfile})
  }
  async openCatalogArt(){
    const {createArtCache}=await import('./catalog-art.js')
    this.#active()
    return createArtCache(this,this.#key,{...this.#localIndexIdentity(),nativeProfile:this.#uploadProfile})
  }
  async openCatalogKnowledge(){
    const {createKnowledge}=await import('./catalog-knowledge.js')
    this.#active()
    return createKnowledge(this,this.#key,{...this.#localIndexIdentity(),nativeProfile:this.#uploadProfile},
      undefined,this.#access==='owner' ? this.#store : null)
  }
  async openMediaCatalog(){
    const {createCatalog}=await import('./catalog-store.js')
    this.#active()
    return createCatalog(this,this.#key,{...this.#localIndexIdentity(),nativeProfile:this.#uploadProfile},
      this.#access==='owner' ? this.#store : null)
  }
  get trash(){return this.#access==='owner'?structuredClone(this.#projection().trash):[]}
  hasEntry(id){return this.#visible.has(id)}
  // A folder or search page contains only a subset. Expose one detached
  // snapshot of the authorized tree without cloning playlists or history.
  catalogIndex(){
    this.#active()
    const {entries}=this.#projection()
    return new Map(structuredClone(entries).map(entry=>[entry.id,entry]))
  }
  catalogEntry(id){
    this.#active()
    if(!this.hasEntry(id)) return
    const {entries}=this.#projection()
    this.#index ??= folderIndex(entries)
    this.#index.byId ??= new Map(entries.map(row=>[row.id,row]))
    return structuredClone(this.#index.byId.get(id))
  }
  view() {
    const {trash,...view}=this.#projection()
    return structuredClone(this.#access==='owner' ? view : {...view,profiles:[]})
  }
  get preferences() { return structuredClone(this.#projection().preferences) }
  get history() { return structuredClone(this.#projection().history) }
  get playlists() { return structuredClone(this.#projection().playlists) }
  searchView(query,parent='') {
    this.#active()
    const {entries,playlists,history}=this.#projection()
    this.#index ??= folderIndex(entries)
    const {folders,tags}=this.#index
    // Keep the original folder when the query hides its name.
    return structuredClone({entries:entries.filter(e=>matchesSearch(e,query)),
      parent:folders.has(parent)?parent:'',tags,playlists,history})
  }
  folderView(parent='') {
    this.#active()
    const {entries,playlists,history}=this.#projection()
    this.#index ??= folderIndex(entries)
    const {folders,children,tags}=this.#index
    if(!folders.has(parent)) parent=''
    const trail=[]
    for(let id=parent;id;id=folders.get(id).parent) trail.unshift(folders.get(id))
    // Materialize only direct entries. The next level needs just an indexed count.
    const direct=children.get(parent) || []
    const childCounts=new Map()
    for(const entry of direct){
      if(entry.folder) childCounts.set(entry.id,children.get(entry.id)?.length || 0)
    }
    return structuredClone({entries:direct,parent,trail,childCounts,tags,playlists,history})
  }
  lock() {
    this.#cached=this.#index=this.#artCache=undefined
    this.#nameIndex=null
    this.#witness=undefined
    this.#anchor=undefined
    this.#anchorV2=undefined
    this.#events.clear()
    this.#parents.clear()
    this.#visible.clear()
    this.#pendingRestores.clear()
    this.#temporary.clear()
    this.#hashes.clear()
    this.#observers.clear()
    this.#config=this.#coordinates=this.#envelope=null
    this.label=''
    this.#key = this.#store = this.recovery = null
    // Synchronous abort observers must already see an empty account.
    this.#controller.abort()
  }
  #active() {
    if(this.#denial) throw Object.assign(new S3Error('Accès au compte refusé.'),{status:this.#denial})
    check(!this.locked,'Compte verrouillé.')
  }
  #serial(task) {
    const run = this.#queue.then(async()=>{
      this.#active()
      try{return await task()}
      catch(error){
        if(this.#denial && error?.status!==this.#denial) this.#active()
        throw error
      }
    })
    this.#queue = run.catch(()=>{})
    return run
  }
  readFullSnapshotForDiagnostic(progress=()=>{},signal){
    return this.#serial(()=>this.#snapshot(true,progress,undefined,undefined,undefined,{skipIndex:true,signal}))
  }
  initializeJournal(progress,onFolder,metrics,skipIndex=false,anchor,anchorOptions={}) {
    return this.#serial(async()=>{
      const windowsV2=anchorOptions.windowsLauncher===true && anchor?.version===2
      let snapshot=await this.#snapshot(false,undefined,progress,onFolder,metrics,{skipIndex:skipIndex || windowsV2})
      let known
      const ensureFresh=async()=>{
        if(snapshot.localReused>0 || snapshot.indexed>0){
          snapshot=await this.#snapshot(true,undefined,progress,undefined,metrics,{skipIndex:true})
        }
      }
      // Targeted differential re-check: only re-reads suspect IDs from S3 (O(k) instead of O(N)).
      const recheckSuspicious=async(suspectIds,force=false)=>{
        if(!suspectIds.length || (!force && !(snapshot.localReused>0 || snapshot.indexed>0))) return
        if(suspectIds.length>64){
          await ensureFresh()
          return
        }
        let changed=false
        for(const id of suspectIds){
          this.#active()
          const path='journal/'+id
          const bytes=await this.#store.get(path,16384)
          this.#active()
          if(!bytes){
            if(snapshot.hashes.delete(id)){ snapshot.next.delete(id); changed=true }
            continue
          }
          const [plain,hash]=await Promise.all([unseal(this.#key,bytes,this.#prefix+path),sha256(bytes)])
          const ev=decode(plain)
          check(ev?.id===id)
          validate(ev)
          if(snapshot.hashes.get(id)!==hash){
            snapshot.hashes.set(id,hash)
            snapshot.next.set(id,ev)
            snapshot.clock=Math.max(snapshot.clock,ev.clock)
            changed=true
          }
        }
        if(changed){
          snapshot.view=projectAll([...snapshot.next.values()])
          snapshot.entries=snapshot.view.entries
        }
      }
      const diffAgainst=refHashes=>{
        let missing=0, replaced=0
        const suspectIds=[]
        for(const [id,digest] of refHashes){
          const cur=snapshot.hashes.get(id)
          if(cur===undefined){ missing++; suspectIds.push(id) }
          else if(cur!==digest){ replaced++; suspectIds.push(id) }
        }
        return {missing,replaced,suspectIds}
      }
      if(anchor?.version===2){
        const identity=this.#localAnchorIdentity(anchorOptions.anchorProfileId)
        const backend=anchorOptions.anchorBackend ?? defaultAnchorBackend()
        let loaded=await loadLocalAnchor(this.#key,identity,{
          expectedGen:anchor.storeGen,
          expectedDigest:anchor.digest,
          expectedCount:anchor.count,
          allowSuperseded:true,
          backend
        })
        // A new Windows loopback port has an empty origin. Never replace a present
        // but unreadable anchor or accept a subset, superset or cached journal.
        if(!loaded && windowsV2 && snapshot.hashes.size===anchor.count){
          const scope=await anchorScopeKey(identity)
          if(await backend.get(scope)==null && await backend.get(scope+'.'+anchor.storeGen)==null){
            const raw=encodeAnchorPairs(snapshot.hashes)
            try{
              if(await anchorV2Digest(this.#prefix,raw)===anchor.digest) loaded={hashes:snapshot.hashes}
            }finally{ raw.fill(0) }
          }
        }
        if(!loaded){
          throw changedJournal({
            status:'anchor_missing',
            reason:'anchor_v2_missing',
            anchorVersion:2,
            expectedCount:anchor.count,
            remoteCount:snapshot.hashes.size,
            canRetry:false,
            canRebaseline:true,
            detail:'Les données chiffrées du repère local v2 sont absentes ou altérées sur cet appareil.'
          })
        }
        let checkDiff=diffAgainst(loaded.hashes)
        if(checkDiff.suspectIds.length){
          await recheckSuspicious(checkDiff.suspectIds,loaded.superseded===true)
          checkDiff=diffAgainst(loaded.hashes)
        }
        if(checkDiff.missing || checkDiff.replaced){
          throw changedJournal({
            status:'missing_or_replaced',
            reason:'missing_or_replaced',
            anchorVersion:2,
            expectedCount:loaded.hashes.size,
            remoteCount:snapshot.hashes.size,
            missingCount:checkDiff.missing,
            replacedCount:checkDiff.replaced,
            canRetry:false,
            canRebaseline:false,
            detail:`${checkDiff.missing} événement(s) connu(s) absent(s) et ${checkDiff.replaced} remplacé(s). Maintenez le blocage et restaurez depuis une copie vérifiée.`
          })
        }
      }else if(anchor){
        known=await journalCommitment(this.#prefix,snapshot.next,snapshot.hashes,anchor.clock)
        if(known.count!==anchor.count || known.digest!==anchor.digest){
          // Unified differential v1 -> v2 auto-rescue: if the authenticated local-index cache
          // reproduces the EXACT v1 commitment, prove inclusion on the delta without a full re-read!
          let verifiedV1=false
          if(snapshot.localCache && !snapshot.localCache.corrupted &&
              Array.isArray(snapshot.localCache.records) && Array.isArray(snapshot.localCache.hashes)){
            try{
              const cachedEvents=new Map(snapshot.localCache.records)
              const cachedHashes=new Map(snapshot.localCache.hashes)
              const recomputed=await journalCommitment(this.#prefix,cachedEvents,cachedHashes,anchor.clock)
              if(recomputed.count===anchor.count && recomputed.digest===anchor.digest){
                const refKnown=new Map()
                for(const [evId,ev] of cachedEvents){
                  if(ev.clock<=anchor.clock && cachedHashes.has(evId)) refKnown.set(evId,cachedHashes.get(evId))
                }
                let checkDiff=diffAgainst(refKnown)
                if(checkDiff.suspectIds.length){
                  await recheckSuspicious(checkDiff.suspectIds)
                  checkDiff=diffAgainst(refKnown)
                }
                if(!checkDiff.missing && !checkDiff.replaced){
                  verifiedV1=true
                }else{
                  throw changedJournal({
                    status:'missing_or_replaced',
                    reason:'missing_or_replaced',
                    anchorVersion:1,
                    expectedCount:refKnown.size,
                    remoteCount:snapshot.hashes.size,
                    missingCount:checkDiff.missing,
                    replacedCount:checkDiff.replaced,
                    canRetry:false,
                    canRebaseline:false,
                    detail:`${checkDiff.missing} événement(s) connu(s) absent(s) et ${checkDiff.replaced} remplacé(s). Maintenez le blocage et restaurez depuis une copie vérifiée.`
                  })
                }
              }
            }catch(err){
              if(err?.code==='journal_changed') throw err
            }
          }
          if(!verifiedV1){
            await ensureFresh()
            known=await journalCommitment(this.#prefix,snapshot.next,snapshot.hashes,anchor.clock)
            if(known.count===anchor.count && known.digest===anchor.digest) verifiedV1=true
          }
          if(!verifiedV1 && anchorOptions.trustFile instanceof Blob){
            try{
              const {decodeTrust}=await import('./trust.js')
              const refHashes=await decodeTrust(this.#key,this.id,anchorOptions.trustFile)
              let ok=true
              const refEvents=new Map()
              for(const [id,digest] of refHashes){
                if(snapshot.hashes.get(id)!==digest){ ok=false; break }
                const ev=snapshot.next.get(id)
                if(!ev){ ok=false; break }
                refEvents.set(id,ev)
              }
              if(ok){
                const recomputed=await journalCommitment(this.#prefix,refEvents,refHashes,anchor.clock)
                if(recomputed.count===anchor.count && recomputed.digest===anchor.digest){
                  verifiedV1=true
                }
              }
            }catch{ verifiedV1=false }
          }
          if(!verifiedV1){
            throw changedJournal({
              status:'v1_uncertain',
              reason:'v1_divergent',
              anchorVersion:1,
              expectedCount:anchor.count,
              actualAtClock:known.count,
              remoteCount:snapshot.hashes.size,
              clock:anchor.clock,
              canRetry:false,
              canRebaseline:true,
              detail:`Le repère v1 enregistré (${anchor.count} événements jusqu’à l’horloge ${anchor.clock}) diverge de la vue distante (${known.count} événements jusqu’à cette horloge, ${snapshot.hashes.size} au total). Importez un repère .guuutrust de confiance ou établissez une nouvelle référence v2.`
            })
          }
        }
      }
      this.#commit(snapshot)
      if(known && known.count===snapshot.next.size && known.clock===snapshot.clock) this.#anchor=Promise.resolve(known)
      this.#indexedEvents=snapshot.indexed
      if(metrics){
        metrics.indexed=this.#indexedEvents
        metrics.localReused=snapshot.localReused
      }
      // Persist encrypted local index ONLY AFTER anchor verification and commit (A05, A09).
      if(snapshot.useLocalIndex && !this.#localIndexCleared && snapshot.next.size>0){
        const needsSave=!snapshot.localCache || snapshot.localCache.corrupted ||
          snapshot.next.size!==snapshot.localMapSize || snapshot.localReused<snapshot.next.size
        if(needsSave){
          try{
            const verList=[]
            for(const [id] of snapshot.next){
              const v=snapshot.versions.get('journal/'+id)
              if(v && usable(v.size,v.tag)) verList.push([id,v])
            }
            const meta=await saveLocalIndex(this.#key,this.#localIndexIdentity(),{
              generation:String(snapshot.clock||snapshot.next.size),
              eventCount:snapshot.next.size,
              validatedAt:Date.now(),
              eventIds:[...snapshot.next.keys()],
              records:[...snapshot.next.entries()],
              hashes:[...snapshot.hashes.entries()],
              versions:verList
            },globalThis.__guuuLocalIndexBackend || undefined)
            this.#localIndexStatus={
              state:snapshot.localReused>0?'reused':'saved',
              reason:'',
              localReused:snapshot.localReused,
              remoteReused:snapshot.indexed-snapshot.localReused,
              saved:true,
              eventCount:meta.eventCount,
              sizeBytes:meta.sizeBytes,
              validatedAt:meta.validatedAt
            }
          }catch(err){
            this.#localIndexStatus={
              state:'save-failed',
              reason:err?.name || 'persist-error',
              localReused:snapshot.localReused,
              remoteReused:snapshot.indexed-snapshot.localReused,
              saved:false,
              eventCount:snapshot.next.size,
              sizeBytes:0,
              validatedAt:0
            }
          }
        }else{
          this.#localIndexStatus={
            state:'reused',
            reason:'',
            localReused:snapshot.localReused,
            remoteReused:snapshot.indexed-snapshot.localReused,
            saved:true,
            eventCount:snapshot.next.size,
            sizeBytes:snapshot.localCache?.sizeBytes||0,
            validatedAt:snapshot.localCache?.validatedAt||Date.now()
          }
        }
      }else{
        this.#localIndexStatus={
          state:snapshot.localLoadError?'load-failed':(snapshot.useLocalIndex?'empty':'disabled'),
          reason:snapshot.localLoadError||'',
          localReused:snapshot.localReused,
          remoteReused:snapshot.indexed-snapshot.localReused,
          saved:false,
          eventCount:snapshot.next.size,
          sizeBytes:0,
          validatedAt:0
        }
      }
      if(metrics){
        metrics.localIndexSaved=Number(this.#localIndexStatus.saved)
      }
    })
  }
  #localIndexStatus={state:'idle',reason:'',localReused:0,remoteReused:0,saved:false,eventCount:0,sizeBytes:0,validatedAt:0}
  #localIndexCleared=false
  #localIndexIdentity(){
    return {profileId:this.id,prefix:this.#prefix,origin:this.#config?.url || this.#coordinates?.url || ''}
  }
  get localIndexStatus(){ return {...this.#localIndexStatus} }
  async clearLocalIndex(){
    this.#owner()
    this.#localIndexCleared=true
    await clearLocalIndex(this.#localIndexIdentity(),globalThis.__guuuLocalIndexBackend || undefined)
    this.#localIndexStatus={state:'cleared',reason:'',localReused:0,remoteReused:0,saved:false,eventCount:0,sizeBytes:0,validatedAt:0}
  }
  #indexOptions(){
    this.#owner()
    return {config:this.#config,key:this.#key,prefix:this.#prefix,store:this.#store,signal:this.signal}
  }
  buildJournalIndex(report=()=>{}){
    return this.#serial(async()=>{
      const options=this.#indexOptions()
      check(indexEligible(options.store),'Index distant désactivé. Droits uniformes et révocation non vérifiés.')
      await this.#checkEnvelope()
      const records=await inventory(options.store)
      let total=0
      for(const row of records.values()) total+=row.size
      check(records.size && total<=64*1024**2,'Journal vide ou trop volumineux pour cet index.')
      const snapshot=await this.#snapshot(true,report,undefined,undefined,undefined,{capture:records})
      this.#active()
      for(const [id,hash] of this.#hashes)
        check(snapshot.hashes.get(id)===hash,'Un événement connu manque ou a été remplacé.')
      return publishIndex(options,records,report,async()=>{
        await this.#checkEnvelope()
        check(unchanged(records,await inventory(options.store)),'Journal modifié. Recommencez.')
        this.#active()
      })
    })
  }
  #witness
  // Automatic refresh keeps its own immutable journal cursor. One rotating
  // source GET catches blanket denials even when LIST still succeeds. This
  // sample cannot certify all rights; a manual refresh checks every object.
  pollJournal(signal){
    return this.#serial(async()=>{
      signal?.throwIfAborted()
      const store=signal && signal!==this.signal ? this.#guardReads(this.#store.withSignal(signal)) : this.#store
      await this.#checkEnvelope(store)
      signal?.throwIfAborted()
      if(this.#events.size){
        let id=this.#witness?.next().value
        if(!id){
          this.#witness=this.#events.keys()
          id=this.#witness.next().value
        }
        const bytes=await store.get('journal/'+id,16384)
        this.#active()
        signal?.throwIfAborted()
        if(!bytes || await sha256(bytes)!==this.#hashes.get(id)) throw changedJournal()
        this.#active()
      }
      const snapshot=await this.#snapshot(false,undefined,undefined,undefined,undefined,{store,signal})
      signal?.throwIfAborted()
      this.#commit(snapshot)
      return snapshot.entries
    })
  }
  #catalogRefresh
  #snapshotAt=0
  refreshCatalogIndex(){
    // Commit the incremental journal before exposing its revision to the scanner.
    // Avoid cloning the complete Drive merely to discard the returned entries.
    return this.#catalogRefresh??=this.#serial(async()=>{
      this.#active()
      try{
        await this.#refresh()
        return {partial:false,at:this.#snapshotAt}
      }catch(error){
        this.#active()
        if(!(error instanceof TypeError || error instanceof S3Error &&
          ([0,408,429].includes(error.status)||error.status>=500))) throw error
        return {partial:true,at:this.#snapshotAt}
      }
    }).finally(()=>{this.#catalogRefresh=undefined})
  }
  refresh(progress,verifySources=false,signal) {
    return this.#serial(async()=>{
      signal?.throwIfAborted()
      // Bind only these reads to the operation, keeping the same authority
      // and the denial guard. Never replace the session's shared transport.
      const store=signal && signal!==this.signal ? this.#guardReads(this.#store.withSignal(signal)) : this.#store
      if(verifySources) await this.#checkEnvelope(store)
      signal?.throwIfAborted()
      const snapshot=await this.#snapshot(verifySources,verifySources?progress:undefined,
        verifySources?undefined:progress,undefined,undefined,{store,signal})
      signal?.throwIfAborted()
      if(verifySources) for(const [id,hash] of this.#hashes)
        check(snapshot.hashes.get(id)===hash,'Un événement connu manque ou a été remplacé.')
      this.#commit(snapshot)
      return structuredClone(snapshot.entries)
    })
  }
  async #refresh(progress,onFolder,metrics) {
    const snapshot=await this.#snapshot(false,undefined,progress,onFolder,metrics)
    this.#commit(snapshot)
    return snapshot.entries
  }
  #commit({next,clock,hashes,entries,view}) {
    this.#active()
    this.#snapshotAt=Date.now()
    if(next===this.#events && this.#index && view===this.#cached) return
    for(const [id,event] of next){
      if(!this.#events.has(id)) this.#trackSelection(event)
    }
    if(view!==this.#cached || !this.#index){
      const parents=new Map()
      this.#index=folderIndex(entries,parents)
      this.#parents=parents
      this.#visible=new Set(entries.map(e=>e.id))
      this.#pendingRestores.clear()
      for(const event of next.values()) if(event.trash && !event.trash.restore) this.#pendingRestores.add(event.id)
      for(const event of next.values()) if(event.trash?.restore) this.#pendingRestores.delete(event.trash.restore)
    }
    this.#cached=view
    this.#nameIndex=null
    const changed=this.#events.size!==next.size
    this.#anchor=undefined
    this.#anchorV2=undefined
    this.#events=next
    this.#clock=clock
    this.#hashes=hashes
    if(changed) this.#notifyJournal()
  }
  async #snapshot(full=false,report=()=>{},progress,onFolder,metrics,{skipIndex=true,capture,store=this.#store,signal}={}) {
      const ensureActive=()=>{this.#active();signal?.throwIfAborted()}
      ensureActive()
      const opening=!full && this.#access==='owner' && typeof progress==='function'
      // Reads are serialized. Copy only on the first new verified event so
      // an unchanged poll never duplicates two maps of the complete journal.
      let next = full ? new Map() : this.#events
      let hashes = full ? new Map() : this.#hashes
      let clock = this.#clock
      const start=metrics && performance.now()
      let active=0,indexed=0,localReused=0,indexPromise,localLoadError=''
      const versions=new Map(),witnesses=new Set()
      const useLocalIndex=!full && !skipIndex && this.#access==='owner' && !this.#events.size &&
        (typeof globalThis.guuuLocalState==='function' || typeof indexedDB!=='undefined' || !!globalThis.__guuuLocalIndexBackend) &&
        (typeof localStorage==='undefined' || localStorage.getItem('guuu-keep-local-index-v1')!=='0')
      const localIdentity=this.#localIndexIdentity()
      const localBackend=globalThis.__guuuLocalIndexBackend || undefined
      let localCache=null
      if(useLocalIndex){
        try{ localCache=await loadLocalIndex(this.#key,localIdentity,localBackend) }
        catch(err){ localLoadError=err?.name || 'load-error' }
      }
      const localMap=new Map(localCache && !localCache.corrupted ? (localCache.records||[]) : [])
      const localHashes=new Map(localCache && !localCache.corrupted ? (localCache.hashes||[]) : [])
      const localVersions=new Map(localCache && !localCache.corrupted ? (localCache.versions||[]) : [])
      const read=async path=>{
          ensureActive()
          const id=path.slice(8)
          check(validId(id) && path==='journal/'+id)
          if (next.has(id)) return
          const version=versions.get(path)
          const cachedVer=localVersions.get(id)
          const localMatch=localMap.has(id) && localHashes.has(id) && cachedVer &&
            version && usable(version.size,version.tag) &&
            version.size===cachedVer.size && version.tag===cachedVer.tag
          if (localMatch && !witnesses.has(path)) {
            const event=localMap.get(id)
            if(next===this.#events){
              next=new Map(next)
              hashes=new Map(hashes)
            }
            hashes.set(id,localHashes.get(id))
            next.set(id,event)
            if(event.clock>clock) clock=event.clock
            indexed++
            localReused++
            return
          }
          const copy=indexPromise && (await indexPromise)?.get(path)
          const reuse=copy && version?.tag===copy.tag && version.size===copy.size
          let bytes
          if(!reuse || witnesses.has(path)){
            if(metrics){
              metrics.gets++
              metrics.peak=Math.max(metrics.peak,++active)
            }
            bytes=await store.get(path,16384,opening)
            ensureActive()
            if(metrics){
              active--
              metrics.bytes+=bytes?.length || 0
              metrics.lastGetMs=Math.round(performance.now()-start)
            }
            if(copy) check(bytes?.length===copy.size && bytes.every((v,i)=>copy.bytes[i]===v),
              'Un événement indexé a été remplacé. Contrôlez le journal.')
            if(capture){
              const row=capture.get(path)
              check(bytes?.length===row.size)
              row.bytes=bytes
            }
          }
          if(reuse){ bytes=copy.bytes; indexed++ }
          ensureActive()
          const [plain,hash]=await Promise.all([unseal(this.#key,bytes,this.#prefix+path),sha256(bytes)])
          const event = decode(plain)
          check(event?.id === id)
          validate(event)
          if (event.op==='profile') {
            check(event.target!==this.id)
            if (event.value!==null) check(await resolvedId(profile(event.value))===event.target)
          }
          ensureActive()
          if(next===this.#events){
            next=new Map(next)
            hashes=new Map(hashes)
          }
          hashes.set(id,hash)
          next.set(id,event)
          if(metrics && event.op==='add' && event.folder && !event.parent)
            metrics.firstRootMs ??= Math.round(performance.now()-start)
          clock = Math.max(clock,event.clock)
      }
      let keys
      if(opening){
        // LIST does not confer GetObject. Start authenticated reads as pages arrive,
        // keeping a single pool across pages and publishing only the complete snapshot.
        const queue=[]
        let cursor=0, done=0, last=Date.now(), finished=false, failed=false
        let wake, ready=new Promise(resolve=>{wake=resolve})
        const notify=()=>{
          wake()
          if(!finished && !failed) ready=new Promise(resolve=>{wake=resolve})
        }
        const update=()=>progress('Lecture du journal chiffré · '+done+' / '+queue.length)
        const inventory=async()=>{
          keys=await store.list('journal/',undefined,(count,page,sizes,tags)=>{
            if(failed) throw new VaultError('Lecture interrompue.')
            ensureActive()
            check(count<=MAX_READ)
            progress('Inventaire du journal · '+count+(count===1?' événement':' événements'))
            if(metrics){
              metrics.firstPageMs ??= Math.round(performance.now()-start)
              metrics.pages++
            }
            if(page){
              if(!skipIndex && (indexEligible(store) || useLocalIndex) && tags && page.length){
                for(const [i,path] of page.entries()) versions.set(path,{size:sizes?.[i],tag:tags[i]})
                // A direct read per page detects blanket denials. Individual rights
                // still require the explicit, independent grant on the published copy.
                witnesses.add(page[0])
                if(indexEligible(store) && !indexPromise && usable(sizes?.[0],tags[0])){
                  indexPromise=readIndex(this.#indexOptions()).catch(()=>null)
                }
              }
              // Folders are exposed only after all tombstones are applied;
              // sorting each page by size no longer advances first display.
              for(const path of page) queue.push(path)
              notify()
            }
          })
          if(failed) return
          ensureActive()
          check(keys.length<=MAX_READ)
          // Stores without paginated notifications still return the complete inventory.
          if(metrics) metrics.listMs=Math.round(performance.now()-start)
          if(!queue.length) for(const path of keys) queue.push(path)
          else check(keys.length===queue.length && keys.every((path,i)=>path===queue[i]))
          finished=true
          update()
          notify()
        }
        // Allocate extra lanes only after observing actual request latency.
        // On sustained delays stop starting extra reads, without cancelling in-flight GETs.
        // Keep the mobile budget on small screens, slow or metered connections.
        const network=globalThis.navigator?.connection
        const desktop=globalThis.matchMedia?.('(min-width: 900px) and (pointer: fine)').matches
        const unrestricted=!network?.saveData && (!network?.effectiveType || network.effectiveType==='4g')
        const native=store.nativeJournal && unrestricted
        const length=native ? (desktop?24:20) : desktop && unrestricted ? 16 : 8
        let congested=false, lanes=0
        const worker=async(extra=false)=>{
          while(!failed){
            if(cursor>=queue.length){
              if(finished) return
              await ready
              continue
            }
            if(extra && congested) return
            ensureActive()
            const started=Date.now()
            await read(queue[cursor++])
            if(failed) return
            ensureActive()
            done++
            const now=Date.now(),elapsed=now-started
            if(elapsed>600) congested=true
            if(done===1 || done===queue.length || done%20===0 || now-last>=500){
              last=now
              update()
            }
            if(!extra && desktop && unrestricted && !this.#events.size && !congested &&
                elapsed>=40 && queue.length-cursor>=96){
              // A later LIST page may cross the threshold after the first wave.
              const limit=queue.length>=1000 ? (native?48:64) : native?24:32
              if(lanes<limit){
                lanes++
                return Promise.all([worker(),worker(true)])
              }
            }
          }
        }
        try {
          if(metrics) metrics.nativeJournal=Number(!!native)
          lanes=length
          await Promise.all([inventory(),...Array.from({length},()=>worker())])
        } finally {
          failed=true
          notify()
        }
      }else{
        keys=capture ? [...capture.keys()] : await store.list('journal/')
        ensureActive()
        check(keys.length<=MAX_READ)
        // Avoid empty Promise batches for cached events. Still compare the complete
        // inventory below and always re-read every object during a full audit.
        const pending=full || !this.#events.size ? keys :
          keys.filter(path=>!this.#events.has(path.slice(8)))
        const width=capture ? 16 : 4
        for(let i=0;i<pending.length;i+=width){
          if(full && i%(capture?80:100)===0) report('Contrôle du journal · '+(i+1)+' / '+keys.length)
          ensureActive()
          await Promise.all(pending.slice(i,i+width).map(read))
          ensureActive()
        }
      }
      ensureActive()
      const inventoryKeys=new Set(keys)
      check(inventoryKeys.size===keys.length,'Événement en double dans le journal.')
      check(keys.length <= MAX_READ,'Limite de lecture du journal atteinte.')
      if(this.#events.size){
        for(const id of this.#events.keys()) check(inventoryKeys.has('journal/'+id),'Journal incomplet. La dernière vue saine reste disponible.')
      }
      const copy=indexPromise && await indexPromise
      if(copy){
        for(const path of copy.keys()) check(next.has(path.slice(8)),
          'Journal incomplet. Un événement indexé est absent.')
        if(indexed){
          // A second inventory catches mutations across page boundaries.
          // When a provider omits validators on just one page, retry once
          // from authoritative sources. Never silently accept a changed list.
          if(versions.size!==keys.length || [...versions.values()].some(row=>!usable(row.size,row.tag)))
            return this.#snapshot(false,report,progress,undefined,metrics,{skipIndex:true,store,signal})
          const stable=await inventory(store)
          ensureActive()
          check(unchanged(versions,stable),'Le journal a changé. Recommencez la connexion.')
        }
      }
      const projectStart=metrics && performance.now()
      const view=!full && next.size===this.#events.size ? this.#projection() : projectAll([...next.values()])
      // A later authenticated event may hide a whole subtree.
      if(opening && onFolder) for(const {id,parent,name,folder} of view.entries){
        if(folder){ensureActive();onFolder({id,parent,name})}
      }
      if(metrics){
        metrics.events=keys.length
        metrics.projectMs=Math.round(performance.now()-projectStart)
      }
      return {view,entries:view.entries,next,hashes,clock,indexed,localReused,versions,useLocalIndex,localCache,localMapSize:localMap.size,localLoadError}
  }
  async ownerEnvelope(){
    this.#owner()
    await this.#checkEnvelope()
    this.#owner()
    return this.#envelope.slice()
  }
  // Atomic owner password rotation preserving the master key (Audit E2 & E3).
  // Replaces ONLY account.key via conditional PUT If-Match (never DELETE+PUT, never touches data/journal blocks).
  changePassword({currentPassword,recoveryKey,newPassword,onRecovery,signal}={}){
    return this.#serial(async()=>{
      this.#owner()
      check(typeof newPassword==='string' && newPassword.length<=4096 && Array.from(newPassword).length>=12 &&
        !/[\uD800-\uDFFF]/u.test(newPassword),'Le nouveau mot de passe doit contenir au moins 12 caractères.')
      const useRecovery=typeof recoveryKey==='string' && recoveryKey.length>0
      check(useRecovery || (typeof currentPassword==='string' && currentPassword.length>0),
        'Indiquez le mot de passe actuel ou la clé de récupération.')
      const store=signal && signal!==this.signal ? this.#guardReads(this.#store.withSignal(signal)) : this.#store
      signal?.throwIfAborted()
      const [{bytes:remoteEnv,etag}]=await Promise.all([
        store.getWithETag('account.key',184),
        readDescriptor(store,this.#prefix)
      ])
      this.#owner()
      signal?.throwIfAborted()
      check(remoteEnv?.length===184 && remoteEnv.every((v,i)=>v===this.#envelope[i]),
        'L’enveloppe distante a changé. Reconnectez-vous avant de modifier le mot de passe.')
      check(typeof etag==='string' && etag.trim().length>0,
        'Le stockage n’a pas exposé d’ETag. Vérifiez CORS (ExposeHeaders: ETag) avant de changer le mot de passe.')
      const scope=keyScope(this.#prefix)
      let candidate
      try{
        candidate=useRecovery
          ? await rewrapKeys(remoteEnv,recoveryKey,newPassword,scope)
          : await rewrapKeysWithPassword(remoteEnv,currentPassword,newPassword,scope)
      }catch{
        throw new VaultError(useRecovery
          ? 'Clé de récupération incorrecte.'
          : 'Mot de passe actuel incorrect.')
      }
      this.#owner()
      signal?.throwIfAborted()
      // Verify candidate locally with BOTH newPassword and new recovery key, and prove master-key continuity.
      const verifyKeyPw=await unlockKeys(candidate.envelope,newPassword,scope,false)
      await unlockKeys(candidate.envelope,candidate.recovery,scope,true)
      const nonce=crypto.getRandomValues(new Uint8Array(32))
      const sealedProof=await seal(this.#key,nonce,'GUUU-rewrap-proof-v1|'+this.#prefix)
      const openedProof=await unseal(verifyKeyPw,sealedProof,'GUUU-rewrap-proof-v1|'+this.#prefix)
      try{ check(openedProof.length===32 && openedProof.every((v,i)=>v===nonce[i]),'Continuité de la clé maîtresse non vérifiée.') }
      finally{ nonce.fill(0); openedProof.fill(0) }
      if(typeof onRecovery==='function'){
        const accepted=await onRecovery(candidate.recovery)
        check(accepted===true,'Changement annulé avant envoi sur S3.')
      }
      this.#owner()
      signal?.throwIfAborted()
      let putError=null
      try{
        await store.putIfMatch('account.key',candidate.envelope,etag)
      }catch(err){
        putError=err
      }
      // Re-read account.key after success, 409, 412, or network timeout to determine exact outcome.
      let finalEnv
      try{
        finalEnv=await store.get('account.key',184)
      }catch{
        throw Object.assign(new VaultError('Modification à confirmer. Vérifiez la connexion et reconnectez-vous pour savoir quel mot de passe est actif.'),{code:'rotation_uncertain'})
      }
      this.#owner()
      if(finalEnv?.length===184 && finalEnv.every((v,i)=>v===candidate.envelope[i])){
        await unlockKeys(finalEnv,newPassword,scope,false)
        this.#envelope=finalEnv.slice()
        return {rotated:true,fingerprint:await sha256(this.#envelope),recovery:candidate.recovery}
      }
      if(finalEnv?.length===184 && finalEnv.every((v,i)=>v===remoteEnv[i])){
        if(putError?.code==='precondition_failed' || putError?.status===412 || putError?.status===409){
          throw new VaultError('Modification refusée par précondition S3. L’ancien mot de passe reste actif.')
        }
        throw putError instanceof VaultError || putError instanceof S3Error
          ? putError
          : new VaultError('Modification non appliquée. L’ancien mot de passe reste actif.')
      }
      throw new VaultError('L’enveloppe a été modifiée par un autre appareil. Reconnectez-vous avec le nouveau secret.')
    })
  }
  migrationStep(operation,config,password,options){
    return this.#serial(async()=>{
      this.#owner()
      check(globalThis.guuuMigration!==false && !inboxName.test(this.label),forbidden)
      const {runMigration}=await import('./migration.js')
      const signal=options.signal ? AbortSignal.any([this.signal,options.signal]) : this.signal
      signal.throwIfAborted()
      await this.#checkEnvelope()
      const source=this.#guardReads(new S3(this.#config,this.#prefix,signal))
      const verify=async()=>{
        const snapshot=await this.#snapshot(true)
        for(const [id,hash] of this.#hashes)
          check(snapshot.hashes.get(id)===hash,'Un événement connu manque ou a été remplacé.')
        this.#commit(snapshot)
        await this.#checkEnvelope()
      }
      return runMigration(operation,this,config,password,{...options,signal},source,verify)
    })
  }
  async #checkEnvelope(store=this.#store) {
    this.#active()
    const [bytes]=await Promise.all([store.get('account.key',184),readDescriptor(store,this.#prefix)])
    this.#active()
    check(bytes?.length===184 && bytes.every((v,i)=>v===this.#envelope[i]),
      'Enveloppe du compte absente ou modifiée.')
  }
  audit(mode,file,report=()=>{}) {
    return this.#serial(async()=>{
      this.#owner()
      check(['check','export','verify'].includes(mode) &&
        (mode==='verify' ? file instanceof Blob : file==null),'Mode de contrôle invalide.')
      try {
        const {encodeTrust,encodeTrustV2,decodeTrust,compareTrustV2}=await import('./trust.js')
        this.#active()
        let reference
        if (mode==='verify') {
          try { reference=await decodeTrust(this.#key,this.id,file) }
          catch { throw new VaultError('Repère illisible, altéré ou lié à un autre compte.') }
        }
        await this.#checkEnvelope()
        const snapshot=await this.#snapshot(true,report)
        this.#active()
        const {next,hashes}=snapshot
        let added=0
        try {
          compareTrustV2(this.#hashes,hashes)
          if (mode==='verify') added=compareTrustV2(reference,hashes)
        } catch { throw new VaultError('Un événement connu manque ou a été remplacé. Recul possible du journal.') }
        const media=[...next.values()].filter(e=>e.op==='add' && !e.folder)
        let bytes=0
        for (const [i,entry] of media.entries()) {
          this.#active()
          const source=next.get(entry.id)
          const status='Contrôle des fichiers · '+(i+1)+' / '+media.length
          report(status)
          let size=0
          for await (const chunk of this.#chunks(source)) {
            size+=chunk.length
            chunk.fill(0)
            if (size%(16*PART)===0) report(status+' · '+Math.floor(100*size/entry.size)+' %')
          }
          check(size===entry.size && Number.isSafeInteger(bytes+size))
          bytes+=size
          if (entry.thumbnail) check(await this.#thumbnail(source,true),'Miniature absente.')
        }
        this.#active()
        const blob=mode==='export' ? await (hashes.size>MAX_EVENTS ? encodeTrustV2(this.#key,this.id,hashes) : encodeTrust(this.#key,this.id,hashes)) : null
        await this.#checkEnvelope()
        const final=await this.#store.list('journal/')
        check(final.length===hashes.size && final.every(path=>hashes.has(path.slice(8))),
          'Le journal a changé pendant le contrôle. Recommencez.')
        this.#commit(snapshot)
        return {events:hashes.size,files:media.length,bytes,added,blob}
      } catch (error) {
        this.#active()
        if (error instanceof VaultError) throw error
        throw new VaultError('Contrôle impossible. Vérifiez la référence, les données et la connexion.')
      }
    })
  }
  #folder(parent) {
    let path=parent, depth=1
    while (path !== '') {
      const entry = this.#events.get(path)
      check(entry?.folder && ++depth<=64,'Dossier invalide ou profondeur maximale atteinte.')
      path=entry.parent
    }
    const physicalDepth=depth
    depth=1
    for(path=parent;path!=='';path=this.#parents.get(path)){
      check(this.#parents.has(path) && ++depth<=64,'Dossier invalide ou profondeur maximale atteinte.')
    }
    return physicalDepth
  }
  async #append(fields) {
    if (fields.op==='add') this.#deposit()
    else this.#owner()
    const reserved=fields.trash?.restore?0:this.#pendingRestores.size+(fields.trash?1:0)
    check(this.revision+reserved<MAX_WRITE_EVENTS,'Limite du journal atteinte. Les places de restauration sont réservées.')
    const event = {v:1,id:randomId(),clock:this.#clock+1,...fields}
    validate(event)
    if (event.op === 'add') this.#folder(event.parent)
    else if (event.op!=='preference' && event.op!=='profile') check(this.hasEntry(event.target))
    const path = 'journal/'+event.id
    const bytes = await seal(this.#key,encode(event),this.#prefix+path)
    this.#active()
    check(bytes.length<=16384)
    const hash=await sha256(bytes)
    this.#active()
    await this.#store.put(path,bytes)
    this.#active()
    this.#anchor=undefined
    this.#anchorV2=undefined
    this.#clock=event.clock
    this.#events.set(event.id,event)
    this.#cached=this.#index=undefined
    this.#trackSelection(event)
    if(event.trash?.restore) this.#pendingRestores.delete(event.trash.restore)
    else if(event.trash) this.#pendingRestores.add(event.id)
    if(event.op==='add'){
      this.#visible.add(event.id)
      // Audit T5: update private (parent, normalizedName) index incrementally without rebuilding projection.
      if(this.#nameIndex){
        const k=event.parent+'\0'+event.name.normalize('NFC').toLowerCase()
        let list=this.#nameIndex.get(k)
        if(!list){ list=[]; this.#nameIndex.set(k,list) }
        list.push({id:event.id,parent:event.parent,name:event.name,folder:event.folder,size:event.size})
      }
    }else if(event.trash || event.move){
      this.#nameIndex=null
    }
    if(event.folder) this.#parents.set(event.id,event.parent)
    if(event.move && this.#parents.has(event.move.id)) this.#parents.set(event.move.id,event.move.parent)
    this.#hashes.set(event.id,hash)
    this.#notifyJournal()
    return event.id
  }
  #ensureNameIndex(){
    if(!this.#nameIndex){
      const idx=new Map()
      for(const e of this.#projection().entries){
        const k=e.parent+'\0'+e.name.normalize('NFC').toLowerCase()
        let list=idx.get(k)
        if(!list){ list=[]; idx.set(k,list) }
        list.push({id:e.id,parent:e.parent,name:e.name,folder:e.folder,size:e.size})
      }
      this.#nameIndex=idx
    }
    return this.#nameIndex
  }
  #findFolder(parent,name) {
    const list=this.#ensureNameIndex().get(parent+'\0'+name.normalize('NFC').toLowerCase())
    return list?.find(e=>e.folder) || null
  }
  #findSimilarFile(parent,name,size) {
    const list=this.#ensureNameIndex().get(parent+'\0'+name.normalize('NFC').toLowerCase())
    return list?.find(e=>!e.folder && e.size===size) || null
  }
  #dir(parent,name) {
    const existing=this.#findFolder(parent,name)
    if(existing) return Promise.resolve(existing.id)
    return this.#append({op:'add',parent,name,folder:true,size:0,type:'',modified:Date.now(),secret:''})
  }
  async invite() {
    // No wrapping, IAM output or inbox creation without verified isolation.
    denyDelegation(VaultError)
  }
  saveProfile(otherSession,label) {
    return this.#serial(async()=>{
      this.#owner()
      check(otherSession instanceof Session && otherSession.id!==this.id,'Ouvrez un autre compte.')
      otherSession.#owner()
      const target=otherSession.id
      const value=profile({...otherSession.#coordinates,label})
      check(await resolvedId(value)===target,'Identité du compte incohérente.')
      this.#active()
      otherSession.#owner()
      check(!this.profiles.some(p=>p.id===target || p.label===value.label),
        'Ce compte ou ce nom est déjà enregistré.')
      return this.#append({op:'profile',target,value})
    })
  }
  removeProfile(target) {
    return this.#serial(()=>{
      check(this.profiles.some(p=>p.id===target),'Profil introuvable.')
      return this.#append({op:'profile',target,value:null})
    })
  }
  // The legacy add tree is immutable. A parent moved towards the root may
  // still be 64 levels deep for RC8, so check both trees before any writes.
  #copyDepth(plan,parent) {
    const first=this.#folder(parent), depths=new Map()
    for(const item of plan){
      const depth=item.parent===parent ? first : depths.has(item.parent) ? depths.get(item.parent)+1 : this.#folder(item.parent)
      check(depth<=64,'Copie trop profonde pour les versions antérieures du coffre.')
      if(item.entry.folder) depths.set(item.entry.id,depth)
    }
  }
  async #copyData(file,id,secret,signal,onBlock) {
    const key=await fileKey(secret)
    const store=signal && AbortSignal.any
      ? this.#guardReads(new S3(this.#config,this.#prefix,AbortSignal.any([this.signal,signal]))) : this.#store
    const put=async(path,plain)=>{
      try {
        this.#active()
        signal?.throwIfAborted()
        const bytes=await seal(key,plain,this.#prefix+path)
        this.#active()
        signal?.throwIfAborted()
        await store.put(path,bytes)
      }finally{plain.fill(0)}
    }
    let i=0
    for await(const plain of this.#chunks(file,0,undefined,store,true)){
      await put('data/'+id+'/'+i++,plain)
      signal?.throwIfAborted()
      onBlock(plain.byteLength)
    }
    if(file.thumbnail){
      const blob=await this.#thumbnail(file,false)
      check(blob,'Miniature source absente.')
      await put('thumb/'+id,new Uint8Array(await blob.arrayBuffer()))
    }
  }
  async paste(mode,ids,parent,onProgress=()=>{},control={}) {
    let done=0,total=0
    const {signal}=control
    const active=()=>{this.#owner();signal?.throwIfAborted()}
    try {
      active()
      check(Array.isArray(ids) && ids.length>0 && ids.length<=MAX_WRITE_EVENTS && ids.every(validId) &&
        (mode==='copy' || mode==='move') && (parent==='' || validId(parent)) && typeof onProgress==='function',
        'Sélection ou destination invalide.')
      const selected=[...ids]
      const {plan,profiles,revision}=await this.#serial(async()=>{
        active()
        const entries=await this.#refresh()
        active()
        const plan=planPaste(entries,mode,selected,parent)
        check(this.revision+this.#pendingRestores.size+plan.length<=MAX_WRITE_EVENTS,'Limite du journal atteinte.')
        if(mode==='copy' && plan.length) this.#copyDepth(plan,parent)
        const profiles=new Set()
        if(mode==='move') for(const event of this.#events.values()){
          if(event.op==='profile') profiles.add(event.target)
        }
        return {plan,profiles,revision:this.#treeRevision}
      })
      total=plan.length
      // Count authenticated block writes and metadata commits separately.
      const blocks=mode==='copy'?plan.reduce((n,{entry})=>n+(entry.folder?0:Math.ceil(entry.size/PART)),0):0
      let written=0,bytes=0
      const progress=()=>onProgress({done,total,units:written+done,work:blocks+total,bytes})
      const block=size=>{
        written++
        bytes+=size
        control.onBlock?.({done,total,units:written+done,work:blocks+total,bytes})
        active()
      }
      progress()
      const mapped=new Map()
      for(const {entry,parent:sourceParent,name} of plan){
        active()
        const id=randomId()
        let event
        if(mode==='move'){
          check(id!==this.id && !profiles.has(id) && !this.#events.has(id))
          event={id,op:'profile',target:id,value:null,move:{id:entry.id,parent:sourceParent,name}}
        }else{
          const {folder,size,type,modified,media,thumbnail}=entry
          const secret=folder?'':randomId()
          const target=mapped.has(sourceParent) ? mapped.get(sourceParent) : sourceParent
          event={id,op:'add',parent:target,name,folder,size,type,modified,media,thumbnail,secret}
          validate({v:1,clock:1,...event})
          check(encode({v:1,clock:2**48-1,...event}).length+29<=16384,'Métadonnées trop volumineuses.')
          if(folder) mapped.set(entry.id,id)
          else await this.#copyData(this.#events.get(entry.id),id,secret,signal,block)
        }
        // Do not block unrelated operations while reading multi-GiB files.
        await this.#serial(()=>{
          active()
          check(this.#treeRevision===revision+done,'Le coffre a changé. Actualisez-le avant de poursuivre.')
          return this.#append(event)
        })
        done++
        progress()
      }
      return {done,total}
    }catch(reason){
      const error=signal?.aborted || reason?.name==='AbortError'
        ? new DOMException('Collage annulé.','AbortError')
        : new VaultError(reason instanceof VaultError || reason instanceof ClipboardError ? reason.message :
          'Collage interrompu. Actualisez le compte et vérifiez les fichiers déjà présents.')
      throw Object.assign(error,{done,total})
    }
  }
  trashEntries(ids,confirm,signal){return this.#changeTrash(ids,false,confirm,signal)}
  restoreEntries(ids,confirm,signal){return this.#changeTrash(ids,true,confirm,signal)}
  async #changeTrash(ids,restore,confirm,signal){
    const active=()=>{this.#owner();signal?.throwIfAborted()}
    active()
    check(Array.isArray(ids) && ids.length && ids.length<=MAX_WRITE_EVENTS && ids.every(validId) &&
      new Set(ids).size===ids.length && typeof confirm==='function','Sélection invalide.')
    const revision=this.revision
    const unchanged=()=>{
      active()
      check(revision===this.revision,'Le contenu du Drive a changé. Vérifiez la sélection.')
    }
    const selected=[...ids]
    const events=[]
    const plan=await this.#serial(async()=>{
      await this.#refresh()
      unchanged()
      if(!restore){
        const plan=trashSelection(this.#projection().entries,selected)
        for(const id of plan.ids) events.push({id})
        return plan
      }
      const roots=new Map(this.#projection().trash.map(entry=>[entry.id,entry]))
      const plan={ids:selected,count:0,files:0,folders:0,bytes:0}
      for(const id of selected){
        const entry=roots.get(id)
        check(entry,'Élément absent de la corbeille.')
        for(const field of ['count','files','folders','bytes']){
          plan[field]+=entry[field]
          check(integer(plan[field]),'Sélection trop volumineuse.')
        }
        for(const restore of entry.deletionIds) events.push({id,restore})
      }
      return plan
    })
    unchanged()
    const capacity=()=>check(trashCapacity(this.revision,this.#pendingRestores.size,events.length,restore),
      'Journal saturé. Espace insuffisant pour enregistrer l’opération et permettre la restauration.')
    capacity()
    // Never hold the journal queue while waiting for a user decision.
    if(await confirm(structuredClone(plan))!==true) return null
    return this.#serial(async()=>{
      unchanged()
      await this.#refresh()
      unchanged()
      capacity()
      const reserved=new Set()
      for(const e of this.#events.values()) if(e.op==='profile') reserved.add(e.target)
      try{
        for(const trash of events){
          active()
          const id=randomId()
          check(id!==this.id && !reserved.has(id) && !this.#events.has(id))
          await this.#append({op:'profile',id,target:id,value:null,trash})
        }
      }catch(error){
        active()
        throw new VaultError('Opération interrompue. Certaines modifications ont pu être enregistrées. Actualisez le Drive avant de réessayer.')
      }finally{
        // A partial batch is durable too. Rebuild once, including on cancellation.
        if(!this.locked && this.revision!==revision){
          const entries=this.#projection().entries
          this.#visible=new Set(entries.map(e=>e.id))
          this.#parents=new Map(entries.filter(e=>e.folder).map(e=>[e.id,e.parent]))
        }
      }
      return plan
    })
  }
  mkdir(parent,name) { return this.#serial(()=>this.#dir(parent,name)) }
  favorite(target,value) { return this.#serial(()=>this.#append({op:'favorite',target,value})) }
  media(target,value) {
    const snapshot={...value}
    return this.#serial(()=>{
      const entry=this.#events.get(target)
      check(entry?.op==='add' && !entry.folder,'Fichier inconnu.')
      return this.#append({op:'media',target,value:snapshot})
    })
  }
  resume(target,value) { return this.#serial(()=>this.#append({op:'resume',target,value,at:Date.now()})) }
  preference(key,value) { return this.#serial(()=>this.#append({op:'preference',key,value})) }
  playlist(name,target,value) { return this.#serial(()=>this.#append({op:'playlist',name:name.trim().normalize('NFC'),target,value})) }
  tags(target,value) { return this.#serial(()=>this.#append({op:'tags',target,value:[...value]})) }

  // Le contexte dédié évite de réutiliser ces marqueurs comme objets du coffre.
  async sealExport(id,value) {
    this.#active()
    check(this.#access!=='inbox' && validId(id),forbidden)
    const raw=encode(value)
    try{
      check(raw.length<=65536)
      const bytes=await seal(this.#key,raw,this.#prefix+'local-export-v1/'+this.connectionId+'/'+id)
      this.#active()
      let text=''
      for(let i=0;i<bytes.length;i+=4096) text+=String.fromCharCode(...bytes.subarray(i,i+4096))
      return btoa(text)
    }finally{raw.fill(0)}
  }
  async unsealExport(id,text) {
    this.#active()
    check(this.#access!=='inbox' && validId(id),forbidden)
    check(typeof text==='string' && text.length<=87420)
    const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0))
    const raw=await unseal(this.#key,bytes,this.#prefix+'local-export-v1/'+this.connectionId+'/'+id)
    try{this.#active();return decode(raw)}finally{raw.fill(0)}
  }

  // LIST contrôle la présence et les tailles annoncées, dans tout ordre.
  // Une modification de même taille hors dernier bloc sera détectée par GCM
  // à la lecture. La reprise évite ainsi de télécharger plusieurs Tio.
  async #inventory(store,id,size,required) {
    const prefix='data/'+id+'/', count=Math.ceil(size/PART)
    const bits=new Uint8Array(Math.ceil(count/8)) // 64 Kio au maximum
    const visit=(path,length)=>{
      check(path.startsWith(prefix))
      const suffix=path.slice(prefix.length), i=Number(suffix)
      check(integer(i) && i<count && String(i)===suffix)
      const bit=1<<(i%8)
      check(!(bits[i>>3]&bit),'Bloc de reprise en double.')
      bits[i>>3]|=bit
      check(length===undefined || length===Math.min(PART,size-i*PART)+29,'Bloc de reprise incomplet.')
    }
    const keys=await store.list(prefix,visit)
    for(const path of keys) visit(path)
    for(let i=0;i<required;i++) check(bits[i>>3]&(1<<(i%8)),'Bloc de reprise absent.')
  }
  #transfer(control,report,coordinator) {
    const signals=[this.signal,control.signal,control.batchSignal].filter(Boolean)
    const signal=signals.length>1 && AbortSignal.any ? AbortSignal.any(signals) : (signals[1] || signals[0])
    const store=this.#access==='owner' && signal!==this.signal
      ? this.#guardReads(new S3(this.#config,this.#prefix,signal)) : this.#store
    const assertActive=()=>{
      this.#active()
      control.signal?.throwIfAborted()
      control.batchSignal?.throwIfAborted()
    }
    const retry=task=>transferRetry(()=>{
      assertActive()
      return task(assertActive)
    },{
      signal,
      wait:control.wait && (()=>control.wait()),
      warning:text=>control.warning?control.warning(text):report?.(text),
      baseRetryDelay:control.baseRetryDelay,
      maxRetryDelay:control.maxRetryDelay,
      onTransient:info=>{
        coordinator?.onTransient(info)
        control.onTransient?.(info)
        if(control.uploadMetrics){
          control.uploadMetrics.retries=(control.uploadMetrics.retries||0)+1
          if(info.status===429 || info.status===503) control.uploadMetrics.throttled=(control.uploadMetrics.throttled||0)+1
        }
      },
      onSuccess:info=>{
        coordinator?.onSuccess(info)
        control.onSuccess?.(info)
      }
    })
    return {store,retry,signal}
  }
  // La relance attend hors du verrou du journal. Un PUT perdu peut avoir
  // réussi : le même ID est relu et contrôlé avant toute nouvelle publication.
  #publish(fields,retry) {
    let uncertain=false
    return retry(assertActive=>this.#serial(async()=>{
      assertActive()
      if(uncertain) await this.#refresh()
      assertActive()
      const existing=this.#events.get(fields.id)
      if(existing){
        check(this.hasEntry(existing.id) && existing.op==='add' && existing.folder===fields.folder && existing.name===fields.name &&
          existing.parent===fields.parent && existing.secret===fields.secret && existing.size===fields.size)
        return existing.id
      }
      uncertain=true
      return this.#append(fields)
    }))
  }
  #uploads=new Set()
  #uploadProfile
  bindUploadProfile(id){
    this.#owner()
    check(validId(id) && (!this.#uploadProfile || this.#uploadProfile===id))
    this.#uploadProfile=id
  }
  #temporary=new Map()
  planDirectory(parent,files,directories=[]){
    return this.#planUpload(parent,Array.from(files),directories,true).summary
  }
  #planUpload(parent,batch,extra,singleRoot){
    this.#deposit()
    const base=this.#folder(parent)-1
    let visibleDepth=0
    for(let id=parent;id!=='';id=this.#parents.get(id)) visibleDepth++
    const depth=Math.max(base,visibleDepth)
    const flat='Le sélecteur a renvoyé des fichiers sans leur arborescence. Choisissez à nouveau le dossier.'
    const collision='Plusieurs éléments portent le même nom. Renommez-les avant l’import.'
    const limit='Limite du journal atteinte. Réduisez la sélection.'
    check(Array.isArray(extra) && extra.length<=MAX_WRITE_EVENTS,limit)
    // Audit T2: no arbitrary 10,000-file ceiling on batch.length.
    check(batch.length || extra.length,singleRoot?flat:'Sélection vide.')
    const tree=new Map()
    let root,folders=0,total=0
    const inspect=(path,file)=>{
      check(typeof path==='string' && path.length>0 && path.length<=64*256,flat)
      const parts=path.split('/')
      check(parts.length+depth<=64,'Profondeur maximale de 64 niveaux dépassée.')
      check(!/^[a-z]:$/i.test(parts[0]),flat)
      if(singleRoot){
        root??=parts[0]
        check(parts[0]===root && (!file || parts.length>1),flat)
      }
      if(file) check(parts.at(-1)===file.name,flat)
      let children=tree
      for(const [index,name] of parts.entries()){
        safeName(name)
        check(!/[\uD800-\uDFFF]/u.test(name),'Nom de fichier ou de dossier invalide.')
        const key=name.normalize('NFC')
        const leaf=index===parts.length-1
        let child=children.get(key)
        if(!child){
          child={name,children:leaf && file?null:new Map()}
          children.set(key,child)
          if(child.children) check(++folders+batch.length<=MAX_WRITE_EVENTS,limit)
        }else{
          check(child.name===name && child.children && !(leaf && (file || child.declared)),collision)
        }
        if(leaf) child.declared=true
        children=child.children
      }
      return parts
    }
    const paths=batch.map(file=>{
      check(integer(file.size) && file.size<=MAX_FILE,'Un fichier dépasse 2 Tio.')
      check(typeof file.slice==='function' && typeof (file.type??'')==='string' && (file.type??'').length<=255,'Fichier illisible.')
      total+=file.size
      check(integer(total),'Réduisez la taille du lot.')
      return inspect(file.webkitRelativePath || (!singleRoot && file.name),file)
    })
    const explicit=extra.map(path=>inspect(path))
    check(this.revision+this.#pendingRestores.size+folders+batch.length<=MAX_WRITE_EVENTS,limit)
    return {paths,explicit,summary:{root,bytes:total,folders,count:batch.length}}
  }
  // Un seul curseur chiffré par lot, répertoires vides compris.
  async upload(parent,files,onProgress=()=>{},control={}) {
    const batch=Array.from(files)
    const singleRoot=control.directories!==undefined
    const {paths,explicit,summary:{bytes:total,folders}}=this.#planUpload(parent,batch,
      singleRoot?control.directories:control.dropDirectories??[],singleRoot)
    if(this.#access==='owner' && (singleRoot || control.dropDirectories)){
      // The chooser and the queue can outlive the displayed destination.
      control.signal?.throwIfAborted()
      const trail=()=>JSON.stringify(this.folderView(parent).trail.map(e=>[e.id,e.name]))
      const before=trail()
      await this.pollJournal()
      control.signal?.throwIfAborted()
      check(before===trail(),'Destination modifiée. Recommencez la sélection.')
      this.#folder(parent)
      check(this.revision+this.#pendingRestores.size+folders+batch.length<=MAX_WRITE_EVENTS,'Limite du journal atteinte.')
    }
    const identity=[parent,paths.map((path,i)=>[path,batch[i].size])]
    if(explicit.length) identity.push(explicit)
    const key='guuu.upload.v1.'+this.connectionId+'.'+await sha256(encode(identity))
    this.#active()
    const conflict='Ce lot est déjà en cours d’import.'
    check(!this.#uploads.has(key),conflict)
    this.#uploads.add(key)
    const run=()=>this.#importBatch({parent,batch,paths,explicit,total,key,onProgress,control})
    try {
      if(globalThis.navigator?.locks && this.#access==='owner')
        return await navigator.locks.request(key,{ifAvailable:true},lock=>{check(lock,conflict);return run()})
      return await run()
    } finally { this.#uploads.delete(key) }
  }
  async #importBatch({parent,batch,paths,explicit,total,key,onProgress,control}) {
    const batchController=new AbortController()
    const batchSignal=batchController.signal
    const active=()=>{this.#active();control.signal?.throwIfAborted();batchSignal.throwIfAborted()}
    active()
    const wait=async()=>{
      const tWait=control.uploadMetrics ? performance.now() : 0
      active()
      if(control.wait){
        // Une pause ne doit retenir ni la session verrouillée ni le verrou du lot.
        await new Promise((resolve,reject)=>{
          const abort=()=>reject(batchSignal.reason || control.signal?.reason || this.signal.reason)
          const clear=()=>{
            this.signal.removeEventListener('abort',abort)
            control.signal?.removeEventListener('abort',abort)
            batchSignal.removeEventListener('abort',abort)
          }
          this.signal.addEventListener('abort',abort,{once:true})
          control.signal?.addEventListener('abort',abort,{once:true})
          batchSignal.addEventListener('abort',abort,{once:true})
          Promise.resolve().then(()=>control.wait()).then(resolve,reject).finally(clear)
        })
      }
      active()
      if(control.uploadMetrics) control.uploadMetrics.waitMs=(control.uploadMetrics.waitMs||0)+(performance.now()-tWait)
    }
    const network=globalThis.navigator?.connection
    const desktop=globalThis.matchMedia?.('(min-width: 900px) and (pointer: fine)').matches
    const unrestricted=!network?.saveData && (!network?.effectiveType || network.effectiveType==='4g')
    // A concurrent export shares the session memory budget. Drain already
    // launched PUTs and avoid reading ahead until the output lane is free.
    const readLimit=limit=>control.duplex?.() ? 1 : Math.min(limit,coordinator.current)
    const defaultBlockConc=desktop && unrestricted ? 4 : 2
    const defaultFileConc=desktop && unrestricted ? 4 : 2
    const blockConc=control.sequential ? 1 :
      Number.isInteger(control.uploadConcurrency) && control.uploadConcurrency>=1 ? Math.min(6,control.uploadConcurrency) :
      defaultBlockConc
    const fileConc=control.sequential ? 1 :
      Number.isInteger(control.fileConcurrency) && control.fileConcurrency>=1 ? Math.min(8,control.fileConcurrency) :
      Number.isInteger(control.uploadConcurrency) && control.uploadConcurrency>=1 ? Math.min(8,control.uploadConcurrency) :
      defaultFileConc
    const maxInflightBytes=Math.max(PART, Number.isInteger(control.maxInflightBytes) ? control.maxInflightBytes : (desktop ? 32*1024*1024 : 16*1024*1024))
    const groupSize=Number.isInteger(control.groupSize) && control.groupSize>=1 ? control.groupSize : DEFAULT_GROUP_SIZE
    const coordinator=new ConcurrencyCoordinator({initial:Math.max(blockConc,fileConc),max:Math.max(blockConc,fileConc),min:1})
    const {store,retry}=this.#transfer({...control,batchSignal},onProgress,coordinator)
    const uploadMetrics=control.uploadMetrics
    const wallStart=performance.now()
    const putLatencies=[]
    if(uploadMetrics){
      uploadMetrics.readMs??=0; uploadMetrics.hashMs??=0; uploadMetrics.sealMs??=0
      uploadMetrics.waitMs??=0; uploadMetrics.putMs??=0; uploadMetrics.thumbMs??=0
      uploadMetrics.metaMs??=0; uploadMetrics.journalMs??=0; uploadMetrics.saveMs??=0
      uploadMetrics.blocks??=0; uploadMetrics.transferredBytes??=0; uploadMetrics.reusedBytes??=0
      uploadMetrics.confirmedBytes??=0; uploadMetrics.publishedBytes??=0
      uploadMetrics.publishedFiles??=0; uploadMetrics.skippedFiles??=0
      uploadMetrics.peakInFlight??=0; uploadMetrics.peakInFlightBytes??=0
      uploadMetrics.retries??=0; uploadMetrics.throttled??=0
    }
    const owner=this.#access==='owner'
    let storage, saved=this.#temporary.get(key)
    const warning=()=> (control.warning || onProgress)('Stockage local indisponible. Reprise limitée à cette session.')
    const native=globalThis.guuuLocalState
    const nativeKey=owner && native && this.#uploadProfile ?
      key.replace('guuu.upload.v1.','guuu.upload.v1.'+this.#uploadProfile+'.') : null
    if(nativeKey){
      try{saved??=await native('get',nativeKey)}
      catch{throw new VaultError('Reprise locale inaccessible. Vérifiez le stockage avant de recommencer.')}
      active()
    }else if(owner){
      try{
        if(!native) storage=globalThis.localStorage
        saved??=storage?.getItem(key)
      }catch{storage=undefined}
      if(!storage) warning()
    }
    const context=this.#prefix+key
    const dates=await sha256(encode(batch.map(f=>f.lastModified??null)))
    active()
    let chain=await sha256(context)
    let state={seed:randomId(),dates,index:0,block:0,chain}
    const mismatch='La source a changé. Sélectionnez les fichiers d’origine ou renommez la nouvelle sélection.'
    if(saved){
      try{
        check(saved.length<4096)
        const bytes=Uint8Array.from(atob(saved),c=>c.charCodeAt(0))
        state=decode(await unseal(this.#key,bytes,context))
        check(validId(state.seed) && validId(state.chain) && integer(state.index) && state.index<Math.max(1,batch.length) &&
          integer(state.block) && state.block<=Math.ceil((batch[state.index]?.size??0)/PART))
      }catch{throw new VaultError('Point de reprise illisible. Vérifiez le compte et la sélection.')}
      active()
      check(state.dates===dates,mismatch)
      onProgress('Reprise · vérification des fichiers déjà envoyés…')
      await retry(()=>this.refresh())
    }
    const save=async(index,block,saveChain=chain)=>{
      if(!owner || batchSignal.aborted || this.locked) return
      const tSave=uploadMetrics ? performance.now() : 0
      active()
      const bytes=await seal(this.#key,encode({...state,index,block,chain:saveChain}),context)
      if(batchSignal.aborted || this.locked) return
      active()
      const text=btoa(String.fromCharCode(...bytes))
      if(nativeKey){
        try{await native('set',nativeKey,text)}
        catch{throw new VaultError('Reprise non enregistrée. Libérez de l’espace local puis reprenez ce lot.')}
        active()
        if(uploadMetrics) uploadMetrics.saveMs+=(performance.now()-tSave)
        return
      }
      if(storage){
        try {
          storage.setItem(key,text)
          check(storage.getItem(key)===text)
          this.#temporary.delete(key)
          if(uploadMetrics) uploadMetrics.saveMs+=(performance.now()-tSave)
          return
        } catch { storage=undefined;warning() }
      }
      this.#temporary.set(key,text)
      if(uploadMetrics) uploadMetrics.saveMs+=(performance.now()-tSave)
    }
    if(!saved) await save(0,0)
    const seed=await crypto.subtle.importKey('raw',encode(state.seed),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const derive=async(kind,index)=>{
      const bytes=await crypto.subtle.sign('HMAC',seed,encode([context,kind,index]))
      return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
    }
    let done=0, sentCount=0, skippedCount=0
    const emitSummary=(failed=0)=>control.reportSummary?.({sent:sentCount,skipped:skippedCount,failed,totalFiles:batch.length})
    const directories=new Map(),tracks=[]
    const ensureFolder=async parts=>{
      let folder=parent
      for(const part of parts){
        const path=folder+'/'+part
        if(!directories.has(path)){
          const existing=this.#findFolder(folder,part)
          if(existing){
            directories.set(path,existing.id)
          }else{
            await wait()
            const id=await derive('dir',path)
            await this.#publish({id,op:'add',parent:folder,name:part,folder:true,size:0,type:'',modified:Date.now(),secret:''},retry)
            directories.set(path,id)
          }
        }
        folder=directories.get(path)
      }
      return folder
    }
    for(const parts of explicit) await ensureFolder(parts)

    // Helper for processing a single file (large files, resumed files, empty files, or sequential mode).
    const processSingleFile=async index=>{
      const file=batch[index]
      await wait()
      const parts=paths[index], name=parts.at(-1)
      const folder=await ensureFolder(parts.slice(0,-1))
      const id=await derive('file',index), secret=await derive('secret',index)
      active()
      const existing=this.#events.get(id)
      if(!existing){
        const similar=this.#findSimilarFile(folder,name,file.size)
        if(similar){
          done+=file.size
          skippedCount++
          if(uploadMetrics) uploadMetrics.skippedFiles++
          emitSummary(0)
          control.progress?.(done,total)
          onProgress('Ignoré (déjà présent) : '+(index+1)+' / '+batch.length)
          return
        }
      }
      if(existing) check(this.hasEntry(id) && !existing.folder && existing.parent===folder && existing.name===name &&
        existing.secret===secret && existing.size===file.size)
      else check(index>=state.index && this.#events.size<MAX_WRITE_EVENTS,'Journal incomplet ou saturé.')
      const cipher=await fileKey(secret)
      const acknowledged=existing ? Math.ceil(file.size/PART) : index===state.index ? state.block : 0
      if(index===state.index && state.block===0) check(chain===state.chain,mismatch)
      if(acknowledged) await retry(()=>this.#inventory(store,id,file.size,acknowledged))
      if(index>state.index) await save(index,0)
      const blockCount=Math.ceil(file.size/PART)
      // 1. Sequential pass for already-acknowledged prefix (hash chain + optional resume verify)
      const prefixEnd=Math.min(blockCount,acknowledged)
      for(let i=0;i<prefixEnd;i++){
        await wait()
        const offset=i*PART, path='data/'+id+'/'+i
        const plain=new Uint8Array(await file.slice(offset,Math.min(file.size,offset+PART)).arrayBuffer())
        try{
          active()
          check(plain.length===Math.min(PART,file.size-offset),mismatch)
          const digest=await sha256(plain)
          chain=await sha256(encode([chain,index,i,digest]))
          if(index===state.index && i+1===state.block) check(chain===state.chain,mismatch)
          const verify=i===acknowledged-1 || (existing && index===state.index && i>=state.block)
          if(verify){
            const bytes=await retry(()=>store.get(path,plain.length+29))
            active()
            check(bytes?.length===plain.length+29,'Bloc de reprise absent ou incomplet.')
            const opened=await unseal(cipher,bytes,this.#prefix+path)
            try { check(await sha256(opened)===digest,mismatch) }
            finally { opened.fill(0) }
          }
          active()
          done+=plain.length
          if(uploadMetrics){
            uploadMetrics.reusedBytes+=plain.length
            uploadMetrics.confirmedBytes+=plain.length
            uploadMetrics.blocks++
          }
        } finally { plain.fill(0) }
        control.progress?.(done,total)
        onProgress('Fichier '+(index+1)+' / '+batch.length+' · '+Math.floor(100*Math.min(offset+PART,file.size)/file.size)+' %')
      }
      // 2. Bounded parallel upload pipeline for remaining blocks (Audit T3, T4, T6)
      if(prefixEnd<blockCount){
        let nextBlock=prefixEnd, contig=prefixEnd, inFlightBytes=0, firstError=null
        const confirmed=new Map(), inFlight=new Set()
        let saveQueue=Promise.resolve()
        const failBatch=err=>{
          if(!firstError){
            firstError=err
            batchController.abort(err)
          }
        }
        const flushContig=()=>{
          let advanced=false, lastChain=chain
          while(confirmed.has(contig)){
            const entry=confirmed.get(contig)
            confirmed.delete(contig)
            contig++
            done+=entry.len
            lastChain=entry.chain
            advanced=true
          }
          if(advanced){
            const snapContig=contig, snapChain=lastChain, snapDone=done
            saveQueue=saveQueue.then(async()=>{
              if(firstError || batchSignal.aborted) return
              if(!existing) await save(index,snapContig,snapChain)
              control.progress?.(snapDone,total)
              onProgress('Fichier '+(index+1)+' / '+batch.length+' · '+Math.floor(100*Math.min(snapContig*PART,file.size)/file.size)+' %')
            }).catch(failBatch)
          }
        }
        try{
          while(!firstError && (nextBlock<blockCount || inFlight.size>0)){
            const limit=()=>readLimit(blockConc)
            while(!firstError && nextBlock<blockCount && inFlight.size<limit() && (inFlight.size===0 || inFlightBytes+PART<=maxInflightBytes)){
              await coordinator.waitGate(batchSignal)
              await wait()
              if(firstError) break
              const i=nextBlock++, offset=i*PART, path='data/'+id+'/'+i
              const tRead=performance.now()
              const plain=new Uint8Array(await file.slice(offset,Math.min(file.size,offset+PART)).arrayBuffer())
              let bytes, digest, myLen=plain.length, myChain
              try{
                active()
                check(plain.length===Math.min(PART,file.size-offset),mismatch)
                if(uploadMetrics) uploadMetrics.readMs+=(performance.now()-tRead)
                const tHash=performance.now()
                digest=await sha256(plain)
                chain=await sha256(encode([chain,index,i,digest]))
                myChain=chain
                if(uploadMetrics) uploadMetrics.hashMs+=(performance.now()-tHash)
                const tSeal=performance.now()
                bytes=await seal(cipher,plain,this.#prefix+path)
                if(uploadMetrics) uploadMetrics.sealMs+=(performance.now()-tSeal)
                active()
              } finally { plain.fill(0) }
              inFlightBytes+=bytes.length
              if(uploadMetrics) uploadMetrics.peakInFlightBytes=Math.max(uploadMetrics.peakInFlightBytes,inFlightBytes)
              const task=(async()=>{
                const tPut=performance.now()
                let verify=false, putOk=false
                try{
                  await retry(()=>store.put(path,bytes))
                  putOk=true
                }catch(error){
                  if(!owner || error.code!=='exists') throw error
                  verify=true
                }finally{
                  bytes.fill(0)
                  const dt=performance.now()-tPut
                  if(uploadMetrics){
                    uploadMetrics.putMs+=dt
                    putLatencies.push(dt)
                  }
                }
                if(verify){
                  const got=await retry(()=>store.get(path,myLen+29))
                  active()
                  check(got?.length===myLen+29,'Bloc de reprise absent ou incomplet.')
                  const opened=await unseal(cipher,got,this.#prefix+path)
                  try { check(await sha256(opened)===digest,mismatch) }
                  finally { opened.fill(0) }
                }
                active()
                // Audit T4: increment success counters ONLY after PUT or verified reuse succeeds.
                if(uploadMetrics){
                  if(putOk) uploadMetrics.transferredBytes+=myLen
                  else uploadMetrics.reusedBytes+=myLen
                  uploadMetrics.confirmedBytes+=myLen
                  uploadMetrics.blocks++
                }
                confirmed.set(i,{len:myLen,chain:myChain})
                flushContig()
              })()
              const settled=task.catch(failBatch).finally(()=>{
                inFlight.delete(settled)
                inFlightBytes-=myLen+29
              })
              inFlight.add(settled)
              if(uploadMetrics) uploadMetrics.peakInFlight=Math.max(uploadMetrics.peakInFlight,inFlight.size)
            }
            if(inFlight.size>0) await Promise.race(inFlight)
          }
        }catch(err){
          failBatch(err)
        }finally{
          // Audit T3: ALWAYS settle all in-flight tasks AND saveQueue before releasing batch lock.
          await Promise.allSettled(inFlight)
          await saveQueue.catch(()=>{})
        }
        if(firstError) throw firstError
      }
      await wait()
      if(!existing){
        if(control.directories!==undefined && !file.size){
          const empty=await file.slice(0,0).arrayBuffer()
          active()
          check(empty.byteLength===0,mismatch)
        }
        const tThumb=performance.now()
        const preview=await thumbnailBytes(file)
        if(preview){
          const path='thumb/'+id
          try{
            const bytes=await seal(cipher,preview,this.#prefix+path)
            active()
            try { await retry(()=>store.put(path,bytes)) }
            catch(error){
              if(!owner || error.code!=='exists') throw error
              const prior=await unseal(cipher,await retry(()=>store.get(path,MAX_THUMB+29)),this.#prefix+path)
              prior.fill(0)
            }
          }finally{preview.fill(0)}
        }
        if(uploadMetrics) uploadMetrics.thumbMs+=(performance.now()-tThumb)
        active()
        const tMeta=performance.now()
        const media=await mediaMetadata(file)
        if(uploadMetrics) uploadMetrics.metaMs+=(performance.now()-tMeta)
        const tJournal=performance.now()
        await this.#publish({id,secret,op:'add',parent:folder,name,folder:false,size:file.size,
          type:file.type||'',modified:Date.now(),importedAt:Date.now(),media:media||undefined,thumbnail:!!preview},retry)
        sentCount++
        emitSummary(0)
        if(uploadMetrics){
          uploadMetrics.journalMs+=(performance.now()-tJournal)
          uploadMetrics.publishedBytes+=file.size
          uploadMetrics.publishedFiles++
        }
      }
      this.#active()
      if(!file.size) control.progress?.(done,total)
      if(owner && file instanceof Blob && (/^audio\//.test(file.type) || /\.(mp3|flac|m4a|opus|ogg)$/i.test(name))){
        if(tracks.length>=32) tracks.shift()
        tracks.push({id,file})
      }
      onProgress('Fichiers importés : '+(index+1)+' / '+batch.length)
    }

    // Helper for bounded inter-file parallel pipeline on small files <= 256 KiB (Audit T1, T3, T4, T6).
    const processSmallFileRun=async indices=>{
      // 1. Prepare parent folders once & reserve deterministic IDs/secrets in logical order.
      const items=[]
      for(const index of indices){
        await wait()
        const file=batch[index]
        const parts=paths[index], name=parts.at(-1)
        const folder=await ensureFolder(parts.slice(0,-1))
        const id=await derive('file',index), secret=await derive('secret',index)
        active()
        const existing=this.#events.get(id)
        if(existing){
          await processSingleFile(index)
          continue
        }
        const similar=this.#findSimilarFile(folder,name,file.size)
        if(similar){
          done+=file.size
          skippedCount++
          if(uploadMetrics) uploadMetrics.skippedFiles++
          emitSummary(0)
          control.progress?.(done,total)
          onProgress('Ignoré (déjà présent) : '+(index+1)+' / '+batch.length)
          continue
        }
        check(index>=state.index && this.#events.size+items.length<MAX_WRITE_EVENTS,'Journal incomplet ou saturé.')
        items.push({index,file,folder,name,id,secret})
      }
      if(!items.length) return
      let nextLaunch=0, nextPublish=0, inFlightBytes=0, firstError=null, sinceLastSave=0
      const inFlight=new Set(), ready=new Map()
      let publishQueue=Promise.resolve()
      const failBatch=err=>{
        if(!firstError){
          firstError=err
          batchController.abort(err)
        }
      }
      const flushReady=()=>{
        publishQueue=publishQueue.then(async()=>{
          while(!firstError && !batchSignal.aborted && ready.has(nextPublish)){
            const slot=nextPublish++
            const res=ready.get(slot)
            ready.delete(slot)
            active()
            if(res.index===state.index && state.block===0) check(chain===state.chain,mismatch)
            chain=await sha256(encode([chain,res.index,0,res.digest]))
            const tJournal=performance.now()
            await this.#publish({id:res.id,secret:res.secret,op:'add',parent:res.folder,name:res.name,folder:false,
              size:res.file.size,type:res.file.type||'',modified:Date.now(),importedAt:Date.now(),media:res.media||undefined,thumbnail:res.hasThumb},retry)
            sentCount++
            emitSummary(0)
            if(uploadMetrics){
              uploadMetrics.journalMs+=(performance.now()-tJournal)
              uploadMetrics.publishedBytes+=res.file.size
              uploadMetrics.publishedFiles++
            }
            done+=res.file.size
            sinceLastSave++
            if(sinceLastSave>=16 || slot===items.length-1){
              sinceLastSave=0
              await save(res.index,1,chain)
            }
            control.progress?.(done,total)
            if(owner && res.file instanceof Blob && (/^audio\//.test(res.file.type) || /\.(mp3|flac|m4a|opus|ogg)$/i.test(res.name))){
              if(tracks.length>=32) tracks.shift()
              tracks.push({id:res.id,file:res.file})
            }
            onProgress('Fichiers importés : '+(res.index+1)+' / '+batch.length)
          }
        }).catch(failBatch)
      }
      try{
        while(!firstError && (nextLaunch<items.length || inFlight.size>0)){
          const limit=()=>readLimit(fileConc)
          while(!firstError && nextLaunch<items.length && inFlight.size<limit() &&
              (inFlight.size===0 || inFlightBytes+items[nextLaunch].file.size+29<=maxInflightBytes)){
            await coordinator.waitGate(batchSignal)
            await wait()
            if(firstError) break
            const slot=nextLaunch++
            const item=items[slot]
            const reservedBytes=item.file.size+29
            inFlightBytes+=reservedBytes
            if(uploadMetrics) uploadMetrics.peakInFlightBytes=Math.max(uploadMetrics.peakInFlightBytes,inFlightBytes)
            const task=(async()=>{
              const cipher=await fileKey(item.secret)
              const path='data/'+item.id+'/0'
              const tRead=performance.now()
              const plain=new Uint8Array(await item.file.slice(0,item.file.size).arrayBuffer())
              let bytes, digest
              try{
                active()
                check(plain.length===item.file.size,mismatch)
                if(uploadMetrics) uploadMetrics.readMs+=(performance.now()-tRead)
                const tHash=performance.now()
                digest=await sha256(plain)
                if(uploadMetrics) uploadMetrics.hashMs+=(performance.now()-tHash)
                const tSeal=performance.now()
                bytes=await seal(cipher,plain,this.#prefix+path)
                if(uploadMetrics) uploadMetrics.sealMs+=(performance.now()-tSeal)
                active()
              }finally{ plain.fill(0) }
              const tPut=performance.now()
              let verify=false, putOk=false
              try{
                await retry(()=>store.put(path,bytes))
                putOk=true
              }catch(error){
                if(!owner || error.code!=='exists') throw error
                verify=true
              }finally{
                bytes.fill(0)
                const dt=performance.now()-tPut
                if(uploadMetrics){
                  uploadMetrics.putMs+=dt
                  putLatencies.push(dt)
                }
              }
              if(verify){
                const got=await retry(()=>store.get(path,item.file.size+29))
                active()
                check(got?.length===item.file.size+29,'Bloc de reprise absent ou incomplet.')
                const opened=await unseal(cipher,got,this.#prefix+path)
                try{ check(await sha256(opened)===digest,mismatch) }
                finally{ opened.fill(0) }
              }
              active()
              if(uploadMetrics){
                if(putOk) uploadMetrics.transferredBytes+=item.file.size
                else uploadMetrics.reusedBytes+=item.file.size
                uploadMetrics.confirmedBytes+=item.file.size
                uploadMetrics.blocks++
              }
              const tThumb=performance.now()
              const preview=await thumbnailBytes(item.file)
              let hasThumb=false
              if(preview){
                const thumbPath='thumb/'+item.id
                try{
                  const tBytes=await seal(cipher,preview,this.#prefix+thumbPath)
                  active()
                  try{ await retry(()=>store.put(thumbPath,tBytes)) }
                  catch(error){
                    if(!owner || error.code!=='exists') throw error
                    const prior=await unseal(cipher,await retry(()=>store.get(thumbPath,MAX_THUMB+29)),this.#prefix+thumbPath)
                    prior.fill(0)
                  }
                  hasThumb=true
                }finally{ preview.fill(0) }
              }
              if(uploadMetrics) uploadMetrics.thumbMs+=(performance.now()-tThumb)
              active()
              const tMeta=performance.now()
              const media=await mediaMetadata(item.file)
              if(uploadMetrics) uploadMetrics.metaMs+=(performance.now()-tMeta)
              ready.set(slot,{...item,digest,media,hasThumb})
              flushReady()
            })()
            const settled=task.catch(failBatch).finally(()=>{
              inFlight.delete(settled)
              inFlightBytes-=reservedBytes
            })
            inFlight.add(settled)
            if(uploadMetrics) uploadMetrics.peakInFlight=Math.max(uploadMetrics.peakInFlight,inFlight.size)
          }
          if(inFlight.size>0) await Promise.race(inFlight)
        }
      }catch(err){
        failBatch(err)
      }finally{
        await Promise.allSettled(inFlight)
        await publishQueue.catch(()=>{})
      }
      if(firstError) throw firstError
    }

    // Process batch in bounded internal groups (Audit T2 + J3).
    for(let groupStart=0;groupStart<batch.length;groupStart+=groupSize){
      if(groupStart>0) await control.onBatchGroup?.()
      const groupEnd=Math.min(batch.length,groupStart+groupSize)
      let i=groupStart
      while(i<groupEnd){
        const f=batch[i]
        const canParallelSmall=fileConc>1 && f.size>0 && f.size<=SMALL_FILE_MAX && i>=state.index && !(i===state.index && state.block>0)
        if(canParallelSmall){
          const run=[]
          while(i<groupEnd && run.length<groupSize){
            const cur=batch[i]
            if(!(cur.size>0 && cur.size<=SMALL_FILE_MAX && i>=state.index && !(i===state.index && state.block>0))) break
            run.push(i++)
          }
          await processSmallFileRun(run)
        }else{
          await processSingleFile(i++)
        }
      }
    }

    if(uploadMetrics){
      const wallMs=Math.max(0.001,performance.now()-wallStart)
      uploadMetrics.wallMs=wallMs
      uploadMetrics.filesPerSec=uploadMetrics.publishedFiles/(wallMs/1000)
      uploadMetrics.usefulMBPerSec=(uploadMetrics.publishedBytes/(1024*1024))/(wallMs/1000)
      if(putLatencies.length){
        putLatencies.sort((a,b)=>a-b)
        uploadMetrics.p50PutMs=putLatencies[Math.floor(putLatencies.length*0.5)]
        uploadMetrics.p95PutMs=putLatencies[Math.min(putLatencies.length-1,Math.floor(putLatencies.length*0.95))]
      }
    }
    if(owner){
      try{
        if(nativeKey) await native('remove',nativeKey)
        else if(!native) globalThis.localStorage?.removeItem(key)
      }catch{(control.warning || onProgress)('Import terminé. Suppression du point de reprise non confirmée.')}
      this.#temporary.delete(key)
    }
    // Never hold the journal queue or delay publication for optional artwork.
    // Wait for the final tree revision so the next file does not expire its cache.
    if(tracks.length && !control.playing?.()){
      try{
        const {artwork}=await import('./artwork.js')
        const signal=AbortSignal.any([this.signal,control.signal,AbortSignal.timeout(3000)].filter(Boolean))
        const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}))
        for(const [index,{id,file}] of tracks.entries()){
          if(signal.aborted || control.playing?.()) break
          const entry=this.#events.get(id)
          if(!entry || !this.hasEntry(id)) continue
          onProgress('Pochettes audio · '+(index+1)+' / '+tracks.length)
          await Promise.race([artwork(this,entry,{signal,file,localOnly:true}),stopped])
        }
      }catch{ /* The files are already committed. */ }
    }
  }
  async #uploadFile(file,event,progress,restoring=false) {
    const {id,secret}=event
    const key=await fileKey(secret)
    for(let i=0;i*PART<file.size;i++) {
      this.#active()
      progress(Math.floor(100*i*PART/file.size))
      const offset=i*PART, chunk='data/'+id+'/'+i
      const plain=new Uint8Array(await file.slice(offset,offset+PART).arrayBuffer())
      check(plain.length===Math.min(PART,file.size-offset))
      const bytes=await seal(key,plain,this.#prefix+chunk)
      plain.fill(0)
      this.#active()
      await this.#store.put(chunk,bytes)
    }
    const preview=await thumbnailBytes(file)
    if (preview) {
      const path='thumb/'+id
      const bytes=await seal(key,preview,this.#prefix+path)
      preview.fill(0)
      this.#active()
      await this.#store.put(path,bytes)
    }
    this.#active()
    const media=restoring ? event.media : await mediaMetadata(file)
    return this.#append({...event,media:media||undefined,thumbnail:!!preview})
  }

  async checkBackupPassword(password) {
    this.#owner()
    check(typeof password==='string' && Array.from(password).length>=12 && password.length<=4096,
      'Choisissez un mot de passe de sauvegarde de 12 caractères minimum.')
    const envelope=this.#envelope
    try {
      await unlockKeys(envelope,password,keyScope(this.#prefix))
    } catch (error) {
      this.#active()
      if (error instanceof DOMException && error.name==='OperationError') return
      throw new VaultError('Vérification du mot de passe impossible.')
    }
    throw new VaultError('Choisissez un mot de passe différent de celui du compte.')
  }

  async #vaultPlan(data,archiveId,seed) {
    // Une graine privée par destination. Séparer les identifiants publics des clés.
    const raw=encode(seed)
    let key
    try {
      key=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign'])
    } finally { raw.fill(0) }
    const derive=async(kind,index)=>{
      this.#active()
      const context=encode(['restore-v1',this.id,archiveId,kind,index])
      const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',key,context))
      try { return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('') }
      finally { bytes.fill(0) }
    }
    const plan=[], sources=new Map(), mapping=new Map([['','']])
    const history=new Map(data.history.map(h=>[h.id,h.at]))
    const add=async fields=>{
      check(plan.length<MAX_WRITE_EVENTS,'Sauvegarde trop volumineuse pour le journal.')
      const clock=plan.length+1
      const event={v:1,id:await derive('event',clock),clock,...fields}
      validate(event)
      check(encode(event).length+29<=16384)
      plan.push(event)
      return event.id
    }
    for (const item of data.entries) {
      const {id,name,size,type,folder,modified,tags,favorite,resume,media}=item
      check(!mapping.has(id) && mapping.has(item.parent))
      const target=await add({op:'add',parent:mapping.get(item.parent),name,size,type,folder,
        modified,media,secret:folder?'':await derive('file',id)})
      mapping.set(id,target)
      if (!folder) sources.set(target,id)
      if (tags.length) await add({op:'tags',target,value:tags})
      if (favorite) await add({op:'favorite',target,value:true})
      if (resume || history.has(id)) await add({op:'resume',target,value:resume,at:history.get(id)})
    }
    for (const [key,value] of Object.entries(data.preferences)) {
      if (value) await add({op:'preference',key,value})
    }
    for (const {name,ids} of data.playlists) {
      for (const id of ids) await add({op:'playlist',name,target:mapping.get(id),value:true})
    }
    for (const {id,...fields} of data.profiles) {
      const value=profile(fields)
      check(await resolvedId(value)===id)
      if (id!==this.id) await add({op:'profile',target:id,value})
    }
    projection(plan)
    check(plan.length>0,'La sauvegarde est vide.')
    return {plan,sources}
  }

  async #restoreBlocks(event,stream,committed,resuming,progress) {
    const key=await fileKey(event.secret)
    const base='data/'+event.id+'/'
    this.#active()
    const previous=new Set(resuming ? await this.#store.list(base) : [])
    const count=Math.ceil(event.size/PART)
    check(previous.size<=count)
    for (let i=0;i<previous.size;i++) check(previous.has(base+i))
    if (committed) check(previous.size===count,'Fichier déjà restauré incomplet.')
    let offset=0
    for await (const plain of stream) {
      this.#active()
      check(plain instanceof Uint8Array && offset<event.size &&
        plain.length===Math.min(PART,event.size-offset),'Bloc de sauvegarde invalide.')
      const path=base+(offset/PART)
      const context=this.#prefix+path
      if (previous.has(path)) {
        const bytes=await this.#store.get(path,plain.length+29)
        check(bytes?.length===plain.length+29)
        const opened=await unseal(key,bytes,context)
        try {
          check(await sha256(opened)===await sha256(plain),'Données différentes sur la cible.')
        } finally { opened.fill(0) }
      } else {
        const bytes=await seal(key,plain,context)
        this.#active()
        await this.#store.put(path,bytes)
      }
      this.#active()
      offset+=plain.length
      progress(Math.floor(100*offset/event.size))
    }
    check(offset===event.size,'Fichier de sauvegarde incomplet.')
  }

  backupSnapshot() {
    this.#owner()
    const result=project([...this.#events.values()])
    for (const entry of result.entries) delete entry.thumbnail
    return result
  }
  restoreVault({manifest,chunks},archiveId,report=()=>{},scope) {
    return this.#serial(async()=>{
      this.#owner()
      try {
        const {validateVault}=await import('./vault-manifest.js')
        const data=structuredClone(manifest)
        check(validId(archiveId) && validId(scope) && await sha256(encode([scope,data]))===archiveId &&
          typeof chunks==='function' && typeof report==='function')
        await validateVault(data)
        await this.#checkEnvelope()
        const marker='restore.claim', context=this.#prefix+marker
        const resuming=(await this.#store.list(marker)).includes(marker)
        this.#active()
        const conflict='Ce compte contient déjà des données ou une autre restauration.'
        let seed
        if (resuming) {
          const bytes=await this.#store.get(marker,1024)
          this.#active()
          const claim=decode(await unseal(this.#key,bytes,context))
          check(claim?.v===1 && claim.archiveId===archiveId && validId(claim.seed),conflict)
          seed=claim.seed
        } else {
          check(this.revision===0 && !(await this.#store.list('journal/')).length,conflict)
          seed=randomId()
        }
        const {plan,sources}=await this.#vaultPlan(data,archiveId,seed)
        this.#active()
        if (!resuming) {
          const bytes=await seal(this.#key,encode({v:1,archiveId,seed}),context)
          this.#active()
          await this.#store.put(marker,bytes)
        }
        const verify=async()=>{
          this.#active()
          const snapshot=await this.#snapshot(true)
          const {next,hashes}=snapshot
          check(next.size<=plan.length,conflict)
          for (const [id,hash] of this.#hashes) check(hashes.get(id)===hash,conflict)
          for (let i=0;i<next.size;i++) {
            const event=plan[i]
            check(JSON.stringify(next.get(event.id))===JSON.stringify(event),conflict)
          }
          this.#commit(snapshot)
        }
        await verify()
        const done=this.revision
        check(resuming || !done,conflict)
        for (const event of plan) {
          this.#active()
          const committed=event.clock<=done
          const message=(committed?'Contrôle ':'Restauration ')+event.clock+' / '+plan.length
          report(message)
          if (sources.has(event.id)) {
            await this.#restoreBlocks(event,chunks(sources.get(event.id)),committed,resuming,
              percent=>report(message+' · '+percent+' %'))
          }
          if (!committed) await this.#append(event)
        }
        await this.#checkEnvelope()
        await verify()
        check(this.revision===plan.length,conflict)
      } catch (error) {
        this.#active()
        if (error instanceof VaultError) throw error
        throw new VaultError('Restauration interrompue. Vérifiez le compte et reprenez avec la même archive.')
      }
    })
  }

  restoreArchive({manifest,files},report=()=>{}) {
    return this.#serial(async()=>{
      this.#owner()
      const empty='La restauration exige un compte vide.'
      check(this.revision===0,empty)
      const {validateManifest}=await import('./backup.js')
      const data=structuredClone(manifest)
      await validateManifest(data)
      check(files instanceof Map && typeof report==='function')
      const plan=[], sources=new Map(), mapping=new Map([['','']])
      const history=new Map(data.history.map(h=>[h.id,h.at]))
      const add=fields=>{
        check(plan.length<MAX_WRITE_EVENTS,'Sauvegarde trop volumineuse pour le journal.')
        const event={v:1,id:randomId(),clock:plan.length+1,...fields}
        validate(event)
        check(encode({...event,thumbnail:false}).length+29<=16384)
        plan.push(event)
      }
      for (const item of data.entries) {
        const {id,name,size,type,folder,modified,tags,favorite,resume,media}=item
        check(!mapping.has(id) && mapping.has(item.parent))
        const target=randomId()
        mapping.set(id,target)
        if (!folder) {
          const file=files.get(id)
          check(file instanceof File && file.size===size && file.name===name &&
            file.type===type,'Fichier absent ou incohérent dans la sauvegarde.')
          sources.set(target,file)
        }
        add({op:'add',id:target,parent:mapping.get(item.parent),name,size,type,folder,modified,
          media,secret:folder?'':randomId()})
        if (tags.length) add({op:'tags',target,value:tags})
        if (favorite) add({op:'favorite',target,value:true})
        if (resume || history.has(id)) add({op:'resume',target,value:resume,at:history.get(id)})
      }
      check(files.size===sources.size)
      for (const [key,value] of Object.entries(data.preferences)) {
        if (value) add({op:'preference',key,value})
      }
      for (const {name,ids} of data.playlists) {
        for (const id of ids) add({op:'playlist',name,target:mapping.get(id),value:true})
      }
      projection(plan)
      check(plan.length>0,'La sauvegarde est vide.')
      await this.#refresh()
      check(this.revision===0,empty)
      const marker='restore.claim'
      const claim=await seal(this.#key,crypto.getRandomValues(new Uint8Array(32)),this.#prefix+marker)
      this.#active()
      try { await this.#store.put(marker,claim) }
      catch (error) {
        if (error.code==='exists') throw new VaultError('Une restauration a déjà commencé sur ce compte.')
        throw error
      }
      await this.#refresh()
      check(this.revision===0,empty)
      for (const [index,event] of plan.entries()) {
        this.#active()
        const message='Restauration '+(index+1)+' / '+plan.length
        report(message)
        if (sources.has(event.id)) {
          await this.#uploadFile(sources.get(event.id),event,p=>report(message+' · '+p+' %'),true)
        } else await this.#append(event)
      }
    })
  }
  #artProfile
  #artCache
  bindArtworkProfile(id){
    if(this.locked || this.#access!=='owner' || !validId(id) || !stableOrigin()) return
    this.#artProfile=id
    this.#artCache=artworkStore(id,this.connectionId,this.#key,this.signal)
  }
  #sampleCursor=0
  sampleEntries(limit=8){
    this.#owner()
    check(Number.isInteger(limit) && limit>0 && limit<=8)
    // Only a position survives between samples. Never retain a stale file
    // grant across a move, a trash operation or a change of session.
    const {entries}=this.#projection()
    const result=[]
    for(let scanned=0;scanned<entries.length && result.length<limit;scanned++){
      if(this.#sampleCursor>=entries.length) this.#sampleCursor=0
      const entry=entries[this.#sampleCursor++]
      if(!entry.folder && entry.size>0) result.push({id:entry.id,size:entry.size})
    }
    return result
  }
  get artworkCache(){return this.#artCache}
  get artworkRevision(){return this.#treeRevision}
  artworkNeighbors(parent){
    this.#active()
    this.#index ??= folderIndex(this.#projection().entries)
    const cache=this.#index.covers ??= new Map()
    if(cache.has(parent)) return structuredClone(cache.get(parent))
    const result=[]
    for(const item of this.#index.children.get(parent)||[]){
      if(!item.folder && /^(cover|folder)\.(jpe?g|png|webp)$/i.test(item.name)){
        const {id,parent,name,size,modified}=item
        result.push({id,parent,name,size,modified})
        if(result.length>=32) break
      }
    }
    if(cache.size>=64) cache.delete(cache.keys().next().value)
    cache.set(parent,result)
    return structuredClone(result)
  }
  async thumbnail(id) {
    this.#active()
    check(this.#access!=='inbox',forbidden)
    const file=this.#events.get(id)
    if (!this.hasEntry(id) || file?.op!=='add' || !file.thumbnail) return null
    const result=await this.#thumbnail(file,false)
    return this.hasEntry(id)?result:null
  }
  async #thumbnail(file,verify) {
    this.#active()
    const path='thumb/'+file.id
    const data=await this.#store.get(path,MAX_THUMB+29)
    this.#active()
    if (!data) return null
    const bytes=await unseal(await fileKey(file.secret),data,this.#prefix+path)
    try {
      this.#active()
      check(bytes[0]===255 && bytes[1]===216)
      return verify || new Blob([bytes],{type:'image/jpeg'})
    } finally { bytes.fill(0) }
  }
  #localHistory
  bindShareStore(profile,bridge){
    this.#owner()
    check(!stableOrigin() && validId(profile) && typeof bridge==='function')
    if(this.#localHistory) check(this.#localHistory.profile===profile)
    else this.#localHistory={profile,bridge}
  }
  async #nativeRead(name){
    const {profile,bridge}=this.#localHistory
    const raw=await bridge('get','guuu.'+name+'.v1.'+profile)
    this.#owner()
    return raw===null?null:atob(raw)
  }
  async #nativeWrite(name,text,previous){
    const {profile,bridge}=this.#localHistory
    const expected=await sha256(previous?btoa(previous):'')
    this.#owner()
    const result=await bridge(text?'set':'remove','guuu.'+name+'.v1.'+profile,
      text?btoa(text):undefined,expected)
    this.#owner()
    check(result===true && await this.#nativeRead(name)===text,'Enregistrement local non confirmé.')
  }
  async forgetReceived(profile){
    this.#owner()
    check(validId(profile))
    if(this.#localHistory){
      check(this.#localHistory.profile===profile)
      await this.#nativeWrite('received',null,await this.#nativeRead('received'))
    }else{
      check(stableOrigin())
      localStorage.removeItem('guuu:received:v1:'+profile)
    }
  }
  // The profile id selects the local slot. The vault and connection bind its ciphertext.
  async receivedLinks(profile,add){
    const {context}=this.#linkStore()
    check((stableOrigin() || this.#localHistory?.profile===profile) && validId(profile))
    const key='guuu:received:v1:'+profile, aad=context+'/'+key
    const saved=this.#localHistory?await this.#nativeRead('received'):localStorage.getItem(key)
    let rows=[]
    if(saved){
      check(saved.length<131072)
      const raw=await unseal(this.#key,Uint8Array.from(atob(saved),c=>c.charCodeAt(0)),aad)
      try{this.#owner();rows=decode(raw)}finally{raw.fill(0)}
    }
    const valid=row=>row && integer(row.expires) && integer(row.count) && integer(row.checked) &&
      parseLink(row.url).fragment.startsWith('#link=')
    check(Array.isArray(rows) && rows.length<=20 && rows.every(valid))
    if(!add) return rows
    const {url,expires,count}=add
    const item={url,expires,count,checked:Date.now()}
    check(valid(item) && expires>item.checked)
    rows=rows.filter(row=>row.url!==url && row.expires>item.checked)
    check(rows.length<20,'Vingt accès déjà conservés. Retirez une fiche avant de continuer.')
    rows.unshift(item)
    const raw=encode(rows)
    try{
      const data=await seal(this.#key,raw,aad)
      this.#owner()
      const encoded=historyBase64(data)
      if(this.#localHistory) await this.#nativeWrite('received',encoded,saved)
      else{
        const commit=()=>{
          this.#owner()
          check(localStorage.getItem(key)===saved,'Historique modifié dans une autre fenêtre.')
          localStorage.setItem(key,encoded)
          check(localStorage.getItem(key)===encoded)
        }
        if(globalThis.navigator?.locks) await navigator.locks.request(key,commit)
        else commit()
      }
    }finally{raw.fill(0)}
    return rows
  }
  #historyVersion
  checkLinkCapacity(items,ids){
    this.#owner()
    const clean=linkHistory(items)
    check(clean.length<200 && ids.length<=10000 &&
      clean.reduce((n,item)=>n+item.ids.length,ids.length)<=45000,
      'Historique plein. Vérifiez les liens expirés avant de publier.')
    // Reserve room for the maximum URL, escaped label, credentials and metadata.
    const raw=encode(clean)
    try{
      const estimate=raw.length+67*ids.length+6144
      check(estimate<=historyLimit,'Historique trop volumineux. Vérifiez les liens expirés.')
      const paged=clean.length>=50 || estimate>linkLimit || clean.reduce((n,item)=>n+item.ids.length,ids.length)>16000
      if(paged && globalThis.document){
        const flags=document.head.querySelectorAll('meta[name="guuu-history-pages"]')
        check(flags.length===1 && flags[0].content==='enabled','Écriture paginée désactivée.')
      }
      return paged && !this.#historyVersion?.startsWith('{')
    }
    finally{raw.fill(0)}
  }
  #linkStore(){
    this.#owner()
    check(!inboxName.test(this.#coordinates.username),forbidden)
    return {key:'guuu:links:v1:'+this.connectionId,
      context:this.#prefix+'local-share-history-v1/'+this.connectionId+
        (this.#localHistory?'/profile/'+this.#localHistory.profile:'')}
  }
  async loadLinks(){
    const {key,context}=this.#linkStore()
    let text=this.#localHistory?await this.#nativeRead('sent'):linkMemory.get(key)
    if(this.#localHistory) this.#historyVersion=text
    if(text===undefined && stableOrigin()){
      try{text=localStorage.getItem(key);this.#historyVersion=text??null}catch{}
    }
    if(text==null) return []
    try{
      const items=await unsealHistory(this.#key,context,text)
      this.#owner()
      return items
    }catch{throw new VaultError('Historique des liens illisible sur cet appareil.')}
  }
  async saveLinks(items){
    const {key,context}=this.#linkStore()
    const clean=linkHistory(items)
    return this.#serial(async()=>{
      this.#owner()
      const raw=encode(clean)
      try{
        check(raw.length<=historyLimit,'Historique trop volumineux. Retirez des liens.')
        const text=await sealHistory(this.#key,context,clean,raw)
        this.#owner()
        if(text.startsWith('{')){
          const verified=encode(await unsealHistory(this.#key,context,text))
          try{check(verified.length===raw.length && verified.every((v,i)=>v===raw[i]))}
          finally{verified.fill(0)}
          this.#owner()
        }
        if(this.#localHistory){
          const next=clean.length?text:null
          await this.#nativeWrite('sent',next,this.#historyVersion??null)
          this.#historyVersion=next
          return true
        }
        if(stableOrigin()){
          const commit=()=>{
            this.#owner()
            const previous=localStorage.getItem(key)??null
            if(previous!==(this.#historyVersion??null)) return false
            if(clean.length) localStorage.setItem(key,text)
            else localStorage.removeItem(key)
            this.#historyVersion=clean.length?text:null
            linkMemory.delete(key)
            return true
          }
          try{
            return globalThis.navigator?.locks ? await navigator.locks.request(key,commit) : commit()
          }catch{this.#owner()}
        }
        if(!linkMemory.has(key) && linkMemory.size>=32) return false
        linkMemory.set(key,text)
        return false
      }finally{raw.fill(0)}
    })
  }
  async startPairing(signal,origin,webBase) {
    this.#owner()
    check(!inboxName.test(this.#coordinates.username),forbidden)
    if(origin===undefined && webBase===undefined) webBase=newLinkRoute().webBase
    return sendPairing(this.#config,signal ? AbortSignal.any([this.signal,signal]) : this.signal,origin,webBase,this.reference)
  }
  #trackSelection(event){
    if(event.op==='add' || event.move || event.trash) this.#treeRevision++
    if(event.op==='playlist') this.#playlistRevision++
  }
  // A list edit changes the proposed share without invalidating artwork or copies.
  async publicationContext(ids=[],cancel){
    this.#owner()
    const revision=this.shareRevision
    const signal=AbortSignal.any([this.signal,cancel].filter(Boolean))
    const validate=()=>{
      this.#owner()
      signal.throwIfAborted()
      check(this.shareRevision===revision,'Drive modifié. Confirmez à nouveau la sélection.')
    }
    const {publicationStore}=await import('./publication.js')
    validate()
    const {url,region,accessKey}=this.#config
    const registry=await publicationStore(this.#key,JSON.stringify([url,region,this.#prefix,this.id]))
    validate()
    const byId=new Map(), children=new Map(), entries=[]
    for(const item of this.entries){
      byId.set(item.id,item)
      if(!children.has(item.parent)) children.set(item.parent,[])
      children.get(item.parent).push(item)
    }
    const roots=new Set(ids)
    function visit(item,path,depth){
      check(depth<64 && item.name && !/[\/\\]/.test(item.name) && !['.','..'].includes(item.name))
      path+=item.name
      entries.push({id:item.id,path,folder:item.folder,size:item.size,type:item.type})
      if(item.folder) for(const child of children.get(item.id)||[]) visit(child,path+'/',depth+1)
    }
    for(const id of roots){
      check(byId.has(id),'Sélection incomplète.')
      let parent=byId.get(id).parent,depth=0
      while(parent && !roots.has(parent)){
        check(++depth<64 && byId.get(parent)?.folder)
        parent=byId.get(parent).parent
      }
      if(!parent) visit(byId.get(id),'',0)
    }
    for(const entry of entries)entry.sourceHash=this.#hashes.get(entry.id)
    const store=this.#guardReads(this.#store.withSignal(signal))
    const reader={get:(...args)=>store.get(...args),list:(...args)=>store.list(...args)}
    const unchanged=async()=>{
      validate()
      await this.#checkEnvelope(reader)
      const keys=await reader.list('journal/')
      validate()
      check(keys.length===this.#events.size && keys.every(path=>this.#events.has(path.slice(8))),
        'Journal modifié. Synchronisez le Drive puis confirmez la sélection.')
      for(let i=0;i<keys.length;i+=6) await Promise.all(keys.slice(i,i+6).map(async path=>{
        validate()
        const bytes=await reader.get(path,16384)
        check(bytes && await sha256(bytes)===this.#hashes.get(path.slice(8)),'Journal modifié.')
      }))
      validate()
    }
    const selected=new Set(entries.filter(e=>!e.folder).map(e=>e.id))
    const read=async({id},start,end,stop)=>{
      validate()
      stop?.throwIfAborted()
      const file=this.#events.get(id)
      check(selected.has(id) && integer(start) && integer(end) && start<=end && end<=file.size && end-start<=PART)
      const result=new Uint8Array(end-start)
      if(end===start) return result
      let offset=Math.floor(start/PART)*PART
      try{
        for await(const bytes of this.#chunks(file,offset/PART,undefined,reader)){
          try{
            validate()
            stop?.throwIfAborted()
            result.set(bytes.subarray(Math.max(0,start-offset),end-offset),Math.max(0,offset-start))
            offset+=bytes.length
            if(offset>=end) return result
          }finally{bytes.fill(0)}
        }
        throw new VaultError('Lecture incomplète.')
      }catch(error){result.fill(0);throw error}
    }
    return {signal,registry,source:{url,region,accessKey},entries,check:unchanged,read,validate}
  }
  get shareRevision(){return this.#treeRevision+this.#playlistRevision}
  async shareLink(ids,options={}) {
    this.#owner()
    options={...options}
    ids=[...ids]
    check((options.rights===undefined || options.rights==='read') &&
      !options.sync && options.frozen!==false,
      'Seule une sélection figée en lecture est disponible. Choisissez un partage temporaire.')
    if(options.origin===undefined && options.webBase===undefined) options.webBase=newLinkRoute().webBase
    options.signal?.throwIfAborted()
    const {expectedRevision=this.shareRevision}=options
    const unchanged=()=>check(expectedRevision===this.shareRevision,
      'Le contenu du Drive a changé. Vérifiez la sélection avant de partager.')
    unchanged()
    await this.refresh()
    this.#owner()
    unchanged()
    return createLink(this.#config,this.version===2?this.reference:this.id,this.entries,ids,id=>this.#events.get(id).secret,
      {...options,ownerKey:this.#key,verifyTable:async()=>{await this.refresh(undefined,true,options.signal);this.#owner();unchanged()},signal:options.signal ? AbortSignal.any([this.signal,options.signal]) : this.signal})
  }
  async verifyDirectLink(link){
    this.#linkStore()
    const [item]=linkHistory([{...link,label:link.label??''}])
    return verifyDirectShare(this.#config,this.reference,item,this.signal)
  }
  async revokeDirectLink(link,signal){
    this.#linkStore()
    const [item]=linkHistory([{...link,label:link.label??''}])
    return removeDirectShare(this.#config,this.reference,item,signal?AbortSignal.any([this.signal,signal]):this.signal)
  }
  async cleanupExpiredShares(items,signal){
    this.#linkStore()
    const stop=signal?AbortSignal.any([this.signal,signal]):this.signal
    stop.throwIfAborted()
    const requested=linkHistory(items)
    const saved=new Map((await this.loadLinks()).map(item=>[item.id,item]))
    const removed=[],failed=[]
    for(const entry of requested){
      if(removed.length+failed.length>=10) break
      const item=saved.get(entry.id)
      if(!item?.direct || !item.etag || item.revoked || item.expires>Date.now() ||
        item.url!==entry.url || item.etag!==entry.etag || item.expires!==entry.expires) continue
      this.#owner()
      stop.throwIfAborted()
      try{
        await removeDirectShare(this.#config,this.reference,item,stop,true)
        removed.push(item.id)
      }catch{
        stop.throwIfAborted()
        failed.push(item.id)
      }
    }
    return {removed,failed}
  }
  async updateLink(link,options={}){
    this.#linkStore()
    const [item]=linkHistory([{...link,label:link.label??''}])
    check(!item.direct,'Un partage direct ne peut pas être actualisé.')
    options.signal?.throwIfAborted()
    await this.refresh()
    const revision=this.#treeRevision
    const unchanged=()=>{
      this.#owner()
      check(revision===this.#treeRevision,'Le contenu du Drive a changé. Vérifiez à nouveau la sélection.')
    }
    return updateLink(this.#config,this.version===2?this.reference:this.id,this.entries,item,id=>this.#events.get(id).secret,
      {...options,ownerKey:this.#key,unchanged,refresh:()=>this.refresh(),
        signal:options.signal ? AbortSignal.any([this.signal,options.signal]) : this.signal})
  }
  async *chunks(id,startBlock=0,control) {
    this.#active()
    check(this.#access!=='inbox',forbidden)
    const file=this.#events.get(id)
    check(this.hasEntry(id) && file?.op==='add' && !file.folder,'Fichier inconnu.')
    check(integer(startBlock) && startBlock<=Math.ceil(file.size/PART))
    for await(const block of this.#chunks(file,startBlock,control)){
      // A shared reader uses the session transport. A per-view cancellation
      // can arrive while a successful GET or authentication is still running.
      try {
        this.#active()
        control?.signal?.throwIfAborted()
        check(this.hasEntry(id),'Fichier absent du Drive.')
      } catch(error){block.fill(0);throw error}
      yield block
    }
  }
  async *#chunks(file,startBlock=0,control,store=this.#store,copyAhead=false) {
    const transfer=control && this.#transfer(control)
    this.#active()
    const id=file.id
    const key=await fileKey(file.secret)
    let pending
    for (let i=startBlock;i*PART<file.size;i++) {
      this.#active()
      control?.signal?.throwIfAborted()
      const path='data/'+id+'/'+i, size=Math.min(PART,file.size-i*PART)
      const bytes=pending ? await pending.then(result=>{
        if('error' in result) throw result.error
        return result.bytes
      }) : control?.mediaRange ? await transfer.store.get(path,size+29,false,control)
        : transfer ? await transfer.retry(()=>transfer.store.get(path,size+29))
        : await store.get(path,size+29)
      this.#active()
      if(bytes==null && control?.mediaRange) throw Object.assign(new VaultError('Bloc absent du stockage.'),{code:'missing'})
      check(bytes?.length===size+29,'Fichier incomplet.')
      control?.signal?.throwIfAborted()
      const plain=await unseal(key,bytes,this.#prefix+path)
      try {
        this.#active()
        control?.signal?.throwIfAborted()
        check(plain.length===size)
      } catch(error){plain.fill(0);throw error}
      // Copy only. Overlap the destination PUT with one encrypted source GET.
      // Observe rejection even if the consumer fails before requesting next().
      if(copyAhead && (i+1)*PART<file.size){
        const nextSize=Math.min(PART,file.size-(i+1)*PART)
        pending=store.get('data/'+id+'/'+(i+1),nextSize+29).then(bytes=>({bytes}),error=>({error}))
      }
      yield plain
    }
  }
  async read(id) {
    this.#active()
    check(this.#access!=='inbox',forbidden)
    check(this.#events.get(id)?.size<=256*1024**2,'Aperçu limité à 256 Mio.')
    const blocks=[]
    for await (const chunk of this.chunks(id)) blocks.push(chunk)
    this.#active()
    return new Blob(blocks,{type:'application/octet-stream'})
  }
}
