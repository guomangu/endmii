// Passwords belong to the browser's own manager. Never use site storage or
// network requests here. The identifier discloses no bucket or account name.
const failure=(code='unavailable')=>Object.assign(new Error('Gestionnaire de mots de passe indisponible ou demande annulée.'),{code})
export function browserPasswordAvailable(){
  try{
    return window===window.top && isSecureContext && location.protocol==='https:' &&
      location.hostname!=='appassets.androidplatform.net' &&
      typeof PasswordCredential==='function' &&
      typeof navigator.credentials?.store==='function' && typeof navigator.credentials.get==='function'
  }catch{return false}
}
export function browserPasswordId(profile){
  if(typeof profile?.id!=='string' || !/^[a-f0-9]{64}$/.test(profile.id)) throw failure()
  return 'GUUU-'+profile.id
}
function valid(value){
  return typeof value==='string' && value.length<=4096 && Array.from(value).length>=12 &&
    !/[\uD800-\uDFFF]/u.test(value)
}
export async function saveBrowserPassword(profile,password){
  if(!browserPasswordAvailable() || !valid(password)) throw failure()
  try{
    const id=browserPasswordId(profile)
    await navigator.credentials.store(new PasswordCredential({id,password,name:id.slice(0,13)}))
    // Completion does not guarantee that the user or browser kept the entry.
  }catch{throw failure()}
}
export async function readBrowserPassword(profile,{silent=false}={}){
  if(!browserPasswordAvailable()) throw failure()
  try{
    const id=browserPasswordId(profile)
    const result=await navigator.credentials.get({password:true,mediation:silent?'silent':'required'})
    if(!result) throw failure(silent?'no-secret':'cancelled')
    if(result?.type==='password' && result.id===id && valid(result.password)) return result.password
  }catch(error){
    if(error?.code==='no-secret') throw error
    throw failure(error?.code==='cancelled' || ['AbortError','NotAllowedError'].includes(error?.name)?'cancelled':'unavailable')
  }
  throw failure('mismatch')
}
