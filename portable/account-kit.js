import {normalize,S3Error} from './s3.js'
import {accountId} from './engine.js'
import {encodeKit,decodeKit} from './account-codec.js'
import {accountPolicy,checkRestricted} from './account-policy.js'

export class KitError extends Error {}

function coordinates(input){
  try {
    const config=normalize(input)
    if(!/^inbox-[a-f0-9]{64}$/.test(config.username)) return config
  } catch {}
  throw new KitError('Vérifiez l’origine HTTPS, la région et les coordonnées du compte.')
}
function secret(value){
  if(typeof value!=='string' || value.length>4096 || Array.from(value.trim()).length<12 || /\p{Cs}/u.test(value))
    throw new KitError('Chaque secret doit comporter au moins 12 caractères utiles.')
  return value.trim().normalize('NFC')
}

export async function makePolicy(bucket,config){
  const c=coordinates({...config,accessKey:'-',secretKey:'-'})
  if(!new URL(c.url).hostname.startsWith(bucket+'.'))
    throw new KitError('Le bucket doit correspondre au début du nom d’hôte.')
  try {
    const policy=accountPolicy(bucket,await accountId(c))
    return new Blob([JSON.stringify(policy,null,2)],{type:'application/json'})
  } catch { throw new KitError('Politique impossible. Vérifiez le nom du bucket.') }
}

export async function prepareKit(config,phrase,signal){
  signal?.throwIfAborted()
  secret(phrase)
  const snapshot={...config}
  const c=coordinates(snapshot)
  try {
    const sealed=await encodeKit(snapshot,phrase)
    await checkRestricted(c,await accountId(c),signal)
    return sealed
  } catch(error){
    throw new KitError(error instanceof S3Error ? error.message : 'Vérifiez les clés dédiées et la phrase de transport.')
  }
}

export async function useKit(file,phrase,url,username,password,create,signal,expected){
  signal?.throwIfAborted()
  const privateValue=secret(password)
  if(privateValue===secret(phrase)) throw new KitError('Choisissez un mot de passe privé différent de la phrase de transport.')
  let config
  try {
    config=await decodeKit(file,phrase,url)
    if(expected!==undefined && (expected?.role!=='kit' || expected.url!==config.url ||
      expected.region!==config.region || expected.username!==config.username ||
      /^inbox-[a-f0-9]{64}$/.test(config.username))) throw new Error()
    if(config.username!==username.trim().normalize('NFC') || typeof create!=='boolean') throw new Error()
  } catch { throw new KitError('Kit non confirmé. Vérifiez le fichier, la phrase, l’origine HTTPS et l’identifiant.') }
  if([config.accessKey,config.secretKey].includes(privateValue)) throw new KitError('Choisissez un autre mot de passe privé.')
  const {login}=await import('./app.js')
  signal?.throwIfAborted()
  const session=await login(config,password,{create,signal,kit:true}).catch(error=>{throw new KitError(error.message)})
  return session.coordinates
}
