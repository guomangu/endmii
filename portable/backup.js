import {encodeArchive,decodeArchive} from './archive.js'
import {BackupError, validateManifest} from './vault-manifest.js'
export {BackupError, validateManifest}
function check(ok,message) {
  if(!ok) throw new BackupError(message)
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
  await session.refresh(progress,true)
  const entries=session.entries.map(({id,name,size,type,folder,parent,modified,tags,favorite,resume,media})=>{
    const item={id,name,size,type,folder,parent,modified,tags,favorite,resume}
    if(media) item.media=media
    return item
  })
  const manifest={entries,preferences:session.preferences,playlists:session.playlists,history:session.history}
  validateManifest(manifest)
  const archive=await encodeArchive(manifest,id=>session.chunks(id),password,progress)
  progress('Archive chiffrée prête.')
  return archive
}
async function inspect(file,password,report) {
  passwordLength(password)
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
