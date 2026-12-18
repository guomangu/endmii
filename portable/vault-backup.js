import {normalize,S3,S3Error} from './s3.js'
import {sha256} from './crypto.js'
import {VaultError,resolvedId} from './engine.js'
import {BackupError,validateVault} from './vault-manifest.js'
import {writeVault,readVault} from './vault-codec.js'

export class VaultBackupError extends Error {}
function check(ok,message) {
  if(!ok) throw new VaultBackupError(message)
}
export async function backupId(name) {
  check(typeof name==='string' && !/[\/\\\p{Cc}\p{Cs}]/u.test(name),'Nom de sauvegarde invalide.')
  const label=name.trim().normalize('NFC')
  check(label && label.length<=120 && label!=='.' && label!=='..','Nom de sauvegarde invalide.')
  return sha256('GUUU-backup-v2\n'+label)
}

async function validateProfiles(manifest,signal) {
  for(const entry of manifest.profiles) {
    signal.throwIfAborted()
    check(await resolvedId(entry)===entry.id,'Identité incohérente dans le carnet de la sauvegarde.')
  }
}

export async function transferBackup(mode,session,config,password,report=()=>{},store=null) {
  check(['export','verify','restore'].includes(mode),'Opération inconnue.')
  check(typeof password==='string' && password.length<=4096 && [...password].length>=12 &&
    !/[\uD800-\uDFFF]/u.test(password),'Saisissez un mot de passe de sauvegarde indépendant de 12 caractères minimum.')
  const signal=session.signal
  const scope=await backupId(config.name)
  const progress=message=>{ signal.throwIfAborted(); report(message); signal.throwIfAborted() }
  signal.throwIfAborted()
  if(!store) {
    let target
    try { target=normalize({...config,username:'GUUU-backup-v2'}) }
    catch { throw new VaultBackupError('Vérifiez l’origine HTTPS, la région et les clés du stockage de sauvegarde.') }
    store=new S3(target,'guuu-portable-v1/'+scope+'/',signal)
  }
  let manifest
  try {
    if(mode==='export') {
      progress('Contrôle du mot de passe indépendant…')
      await session.checkBackupPassword(password)
      progress('Actualisation du compte…')
      await session.refresh(progress,true)
      manifest=session.backupSnapshot()
      validateVault(manifest)
      await validateProfiles(manifest,signal)
      await writeVault(store,scope,password,manifest,id=>session.chunks(id),progress,signal)
    } else {
      const archive=await readVault(store,scope,password,progress,signal)
      manifest=archive.manifest
      await validateProfiles(manifest,signal)
      if(mode==='restore') {
        progress('Archive vérifiée. Contrôle du compte de destination…')
        const archiveId=await sha256(JSON.stringify([scope,manifest]))
        await session.restoreVault(archive,archiveId,progress,scope)
      }
    }
    signal.throwIfAborted()
    return {count:manifest.entries.length,size:manifest.entries.reduce((n,e)=>n+e.size,0)}
  } catch(error) {
    if(error instanceof VaultError || error instanceof S3Error || error instanceof VaultBackupError ||
      error?.name==='AbortError') throw error
    if(error instanceof BackupError) throw new VaultBackupError(error.message)
    throw new VaultBackupError(mode==='export'
      ?'Copie des fichiers interrompue. Source conservée. Si le compte est inchangé, réessayez avec le même nom et le même mot de passe. Sinon utilisez un nouveau nom.'
      :'Archive absente, incomplète ou modifiée. Vérifiez le nom, le mot de passe et les droits de lecture.')
  }
}
