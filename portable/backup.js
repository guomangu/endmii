import {validMedia} from './metadata.js'

export class BackupError extends Error {}
function check(ok,message='Contenu de sauvegarde invalide.') {
  if(!ok) throw new BackupError(message)
}
const identifier = id => typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
const time = n => Number.isSafeInteger(n) && n>=0 && n<=8640000000000000
const text = (value,max) => typeof value==='string' && value.length<=max && !/[\x00-\x1f\x7f]/.test(value)
const name = value => text(value,255) && value.trim() && !/[\\/]/.test(value) && value!=='.' && value!=='..'
function fields(object,names) {
  check(object && Object.getPrototypeOf(object)===Object.prototype &&
    Object.keys(object).length===names.length && names.every(key=>Object.hasOwn(object,key)))
}

export function validateManifest(manifest) {
  fields(manifest,['entries','preferences','playlists','history'])
  const {entries,preferences,playlists,history}=manifest
  check(Array.isArray(entries) && entries.length<=5000,'La sauvegarde accepte 5 000 éléments au maximum.')
  fields(preferences,['theme','audio','subtitle'])
  check(['','light','dark'].includes(preferences.theme) && text(preferences.audio,64) && text(preferences.subtitle,64))
  const files=new Set(), folders=new Map([['',0]])
  let total=0
  for(const entry of entries) {
    const keys=['id','name','size','type','folder','parent','modified','tags','favorite','resume']
    if(entry?.media!==undefined) keys.push('media')
    fields(entry,keys)
    const {id,parent,size,folder,media,tags}=entry
    check(identifier(id) && !files.has(id) && !folders.has(id) && name(entry.name))
    check(folders.has(parent) && folders.get(parent)<64 && time(entry.modified))
    check(typeof folder==='boolean' && Number.isSafeInteger(size) && size>=0 && text(entry.type,255))
    check(typeof entry.favorite==='boolean' && Number.isFinite(entry.resume) && entry.resume>=0)
    check(Array.isArray(tags) && tags.length<=32 && tags.every(tag=>typeof tag==='string' && tag.length<=64 && tag.trim()))
    if(folder) {
      check(size===0 && entry.type==='' && media===undefined && !entry.resume)
      folders.set(id,folders.get(parent)+1)
    } else {
      check(media===undefined || validMedia(media))
      files.add(id)
      total+=size
      check(total<=256*1024**2,'La sauvegarde accepte 256 Mio de fichiers au maximum.')
    }
  }
  check(Array.isArray(playlists) && Array.isArray(history) && history.length<=files.size)
  const lists=new Set(), played=new Set()
  for(const list of playlists) {
    fields(list,['name','ids'])
    check(name(list.name) && !lists.has(list.name) && Array.isArray(list.ids) && list.ids.length>0)
    check(new Set(list.ids).size===list.ids.length && list.ids.every(id=>files.has(id)))
    lists.add(list.name)
  }
  for(const item of history) {
    fields(item,['id','at'])
    check(files.has(item.id) && !played.has(item.id) && time(item.at))
    played.add(item.id)
  }
}

function passwordLength(password) {
  check(typeof password==='string' && password.length<=4096 && Array.from(password).length>=12 &&
    !/[\uD800-\uDFFF]/u.test(password),'Choisissez au moins 12 caractères pour la sauvegarde.')
}
function monitor(session,report) {
  return message=>{
    check(!session.locked,'Compte verrouillé.')
    report(message)
  }
}
export async function exportBackup(session,password,report=()=>{}) {
  passwordLength(password)
  const progress=monitor(session,report)
  progress('Contrôle du mot de passe de sauvegarde…')
  await session.checkBackupPassword(password)
  progress('Actualisation du compte…')
  await session.refresh()
  const entries=session.entries.map(({id,name,size,type,folder,parent,modified,tags,favorite,resume,media})=>{
    const item={id,name,size,type,folder,parent,modified,tags,favorite,resume}
    if(media) item.media=media
    return item
  })
  const manifest={entries,preferences:session.preferences,playlists:session.playlists,history:session.history}
  validateManifest(manifest)
  const {encodeArchive}=await import('./archive.js')
  const archive=await encodeArchive(manifest,id=>session.chunks(id),password,progress)
  progress('Archive chiffrée prête.')
  return archive
}
async function inspect(file,password,report) {
  passwordLength(password)
  const {decodeArchive}=await import('./archive.js')
  try {
    const decoded=await decodeArchive(file,password,report)
    validateManifest(decoded.manifest)
    return decoded
  } catch(error) {
    if(error.name==='AbortError') throw error
    throw new BackupError('Archive invalide, incomplète ou mot de passe incorrect.')
  }
}
export async function verifyBackup(file,password,report=()=>{}) {
  const {manifest}=await inspect(file,password,report)
  return {count:manifest.entries.length,size:manifest.entries.reduce((n,e)=>n+e.size,0)}
}
export async function restoreBackup(session,file,password,report=()=>{}) {
  const progress=monitor(session,report)
  check(session.revision===0,'Utilisez un compte neuf, sans aucune entrée de journal.')
  progress('Vérification complète avant restauration…')
  const archive=await inspect(file,password,progress)
  progress('Archive vérifiée. Contrôle du compte de destination…')
  await session.restoreArchive(archive,progress)
}
