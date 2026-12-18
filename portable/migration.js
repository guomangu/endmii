// The caller receives a public estimate, never a transport or a credential.
import {normalize,S3} from './s3.js'
import {open,keyScope} from './engine.js'
import {sha256,unlockKeys} from './crypto.js'

export class MigrationError extends Error {}
function check(ok,message='Inventaire de migration incohérent.'){
  if(!ok) throw new MigrationError(message)
}
const plans=new WeakMap()
const verified=new WeakMap()
const conflict='La destination diverge de la source. Source conservée. Choisissez un emplacement vide ou vérifiez la copie existante.'
const changed='Inventaire modifié. Arrêtez les écritures et recommencez le contrôle.'
const same=(a,b)=>a?.length===b?.length && a.every((v,i)=>v===b[i])

async function inventory(store){
  const rows=new Map()
  let paths=0
  await store.list('',(path,size,etag)=>{
    check(typeof path==='string' && path.length<=900 && !rows.has(path) &&
      path.split('/').every(part=>/^[a-zA-Z0-9._-]+$/.test(part) && part!=='.' && part!=='..'))
    check(rows.size<600000 && (paths+=path.length)<=72*1024**2,'Inventaire trop volumineux.')
    check(Number.isSafeInteger(size) && size>=0 && size<=8*1024**2,'Taille absente ou objet supérieur à 8 Mio.')
    check(etag==null || typeof etag==='string' && etag.length<=256)
    rows.set(path,{size,etag})
  },undefined,true)
  return rows
}
function compare(before,after,strict=true){
  check(before.size===after.size,changed)
  for(const [path,row] of before){
    const other=after.get(path)
    check(other?.size===row.size && (!strict || other.etag===row.etag),changed)
  }
}
async function read(store,path,size){
  const bytes=await store.get(path,size)
  check(bytes instanceof Uint8Array && bytes.length===size,changed)
  return bytes
}
async function equalObject(source,target,path,size){
  const [a,b]=await Promise.all([read(source,path,size),read(target,path,size)])
  check(same(a,b),conflict)
  return a
}

async function checkpoint(session,id){
  const name='guuu.migration.v1.'+id
  let storage,resumed=false
  try{
    storage=globalThis.localStorage
    const saved=storage?.getItem(name)
    if(saved){
      const record=await session.unsealExport(id,saved)
      resumed=record?.migration===id && Number.isSafeInteger(record.processed)
    }
  }catch{storage=undefined}
  return {
    resumed,
    async write(processed){
      if(!storage) return false
      try{
        const text=await session.sealExport(id,{migration:id,processed})
        storage.setItem(name,text)
        return storage.getItem(name)===text
      }catch{return false}
    },
    clear(){try{storage?.removeItem(name)}catch{}}
  }
}

async function invoke(operation,session,config,password,options){
  check(session?.access==='owner' && !session.locked && globalThis.guuuMigration!==false,
    'Déplacement réservé au propriétaire connecté.')
  try{
    return await session.migrationStep(operation,{...config},password,{...options})
  }catch(error){
    options.signal?.throwIfAborted()
    if(error instanceof MigrationError) throw error
    if(error.status===401 || error.status===403) throw new MigrationError('Accès refusé. Source conservée. Vérifiez la lecture des deux emplacements et l’écriture à destination.')
    if(error.status===507) throw new MigrationError('Espace insuffisant sur la destination. Source conservée. Libérez de la place puis vérifiez à nouveau les deux emplacements.')
    if(error.status===0) throw new MigrationError('Connexion interrompue. Source conservée. Rétablissez le réseau puis contrôlez les deux emplacements.')
    throw new MigrationError('Changement de stockage non confirmé. Source conservée. Vérifiez la connexion, les droits et les données, puis recommencez.')
  }
}
export function inspectMigration(session,config,options={}){
  return invoke('inspect',session,config,null,options)
}
export function migrate(session,config,password,options={}){
  return invoke('copy',session,config,password,options)
}

// Executed under the source session's serial queue. Never enqueue another source task.
export async function runMigration(operation,session,config,password,
  {plan,signal,accounts,onProgress=()=>{},recover=false,conditionalVerified=false},source,verify){
  const report=message=>{ signal.throwIfAborted(); onProgress(message); signal.throwIfAborted() }
  const route=normalize({...config,username:config.username || session.coordinates.username})
  const {reference}=session
  check(route.url!==session.coordinates.url,'Choisissez une destination distincte de la source.')
  check(config.reference===undefined || config.reference===reference,'Référence de destination incompatible.')
  // A connection ID includes credentials. Isolation instead follows the
  // normalized storage origin and exact vault prefix, across all local roles.
  const isolated=()=>{
    if(!accounts) return
    for(const {session:other} of accounts.values()){
      check(other.locked || other.coordinates?.url!==route.url || other.reference!==reference,
        'La destination est déjà ouverte. Verrouillez-la avant de recommencer.')
    }
  }
  isolated()
  const target=new S3(route,reference,signal)
  const id=await sha256(JSON.stringify(['migration-v1',session.connectionId,route.url,route.region,route.accessKey,reference]))
  const binding=await sha256(JSON.stringify([id,route.username,route.secretKey]))
  const record=await checkpoint(session,id)
  if(operation==='inspect'){
    report('Inventaire des deux emplacements…')
    const [a,b]=await Promise.all([inventory(source),inventory(target)])
    check(a.get('account.key')?.size===184 && (session.version!==2 || a.has('vault.json')))
    let bytes=0
    for(const row of a.values()) bytes+=row.size
    for(const [path,row] of b) check(a.get(path)?.size===row.size,conflict)
    // Inspection uses only metadata and the envelope. Full comparisons follow consent.
    if(b.has('account.key')) await equalObject(source,target,'account.key',184)
    const result=Object.freeze({count:a.size,bytes,existing:b.size,source:session.coordinates.url,
      target:route.url,reference,resumed:record.resumed,persistent:await record.write(b.size)})
    signal.throwIfAborted()
    isolated()
    plans.set(result,{session,binding,a,b,isolated})
    return result
  }
  check(conditionalVerified===true,'Confirmez la capacité et la protection conditionnelle du stockage de destination.')
  const pending=plans.get(plan)
  check(operation==='copy' && pending?.session===session && pending.binding===binding,'Vérifiez à nouveau la destination.')
  const ensureIsolated=pending.isolated
  ensureIsolated()
  plans.delete(plan)
  const {a,b}=pending
  report('Contrôle de la source et des accès…')
  const envelope=await session.ownerEnvelope()
  try{await unlockKeys(envelope,password,keyScope(reference),recover)}
  catch{throw new MigrationError('Mot de passe ou clé de récupération incorrecte.')}
  await verify()
  compare(a,await inventory(source))
  compare(b,await inventory(target))
  // Refuse conflicting partial copies before adding any more objects.
  for(const [path,{size}] of b){
    signal.throwIfAborted()
    await equalObject(source,target,path,size)
  }
  let processed=b.size
  const copy=async path=>{
    if(b.has(path)) return
    report('Copie chiffrée · '+(processed+1)+' / '+a.size)
    const bytes=await read(source,path,a.get(path).size)
    signal.throwIfAborted()
    ensureIsolated()
    try{await target.put(path,bytes)}
    catch(error){if(error.code!=='exists') throw error}
    check(same(bytes,await read(target,path,bytes.length)),conflict)
    if(++processed%32===0) await record.write(processed)
  }
  // Publish the opening envelope last on a fresh destination.
  for(const path of a.keys()) if(path!=='account.key') await copy(path)
  await copy('account.key')
  await record.write(processed)
  const copied=await inventory(target)
  compare(a,copied,false)
  const digests=new Map()
  let checked=0
  for(const [path,{size}] of a){
    report('Relecture intégrale · '+(++checked)+' / '+a.size)
    digests.set(path,await sha256(await equalObject(source,target,path,size)))
  }
  await verify()
  const destination=await open({...route,reference},password,{recover,signal,skipIndex:true})
  // A verified preview belongs to the source until the final comparison.
  // Closing either side or cancelling the task must invalidate that preview.
  const abort=()=>destination.lock()
  const detach=()=>{
    signal.removeEventListener('abort',abort)
    destination.signal.removeEventListener('abort',detach)
    verified.delete(destination)
  }
  signal.addEventListener('abort',abort,{once:true})
  destination.signal.addEventListener('abort',detach,{once:true})
  try{
    report('Contrôle du journal et des fichiers de destination…')
    await destination.audit('check',null,report)
    for(const field of ['entries','trash','profiles','preferences','playlists','history'])
      check(JSON.stringify(session[field])===JSON.stringify(destination[field]),changed)
    compare(a,await inventory(source))
    compare(copied,await inventory(target))
    signal.throwIfAborted()
    ensureIsolated()
    verified.set(destination,{session,source,target,a,copied,digests,signal,detach,ensureIsolated})
    record.clear()
    return destination
  }catch(error){destination.lock();throw error}
}


// A user may leave the preview open. Recheck both copies against the verified
// bytes before switching, even when a provider omits or reuses ETags.
export async function confirmMigration(session,destination){
  const review=verified.get(destination)
  check(review && review.session===session && !session.locked && !destination.locked,
    'Copie non vérifiée. Conservez la source et recommencez le contrôle.')
  verified.delete(destination)
  const {source,target,a,copied,digests,signal}=review
  const active=()=>{
    signal.throwIfAborted()
    destination.signal.throwIfAborted()
    review.ensureIsolated()
  }
  try{
    active()
    compare(a,await inventory(source))
    compare(copied,await inventory(target))
    for(const [path,{size}] of a){
      active()
      const bytes=await equalObject(source,target,path,size)
      check(await sha256(bytes)===digests.get(path),changed)
    }
    compare(a,await inventory(source))
    compare(copied,await inventory(target))
    active()
    review.detach()
  }catch(error){
    destination.lock()
    if(error instanceof MigrationError || error.name==='AbortError') throw error
    throw new MigrationError('Dernière vérification impossible. Source conservée. Vérifiez la connexion et les droits des deux emplacements.')
  }
}
