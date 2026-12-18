import {createKeys,unlockKeys,seal,unseal,sha256} from './crypto.js'
import {descriptor,keyScope} from './engine.js'
import {parseReference} from './vault-identity.js'
import {S3} from './s3.js'

const domain='GUUU-owner-kit-v1'
const referenceType='GUUU-reference-v1'
const encode=text=>new TextEncoder().encode(text)
const hex=data=>Array.from(data,x=>x.toString(16).padStart(2,'0')).join('')
const bytes=text=>Uint8Array.from(text.match(/../g),pair=>parseInt(pair,16))
const equal=(a,b)=>a?.length===b.length && b.every((v,i)=>a[i]===v)
function check(ok,message='Kit propriétaire ou référence invalide.'){
  if(!ok) throw new Error(message)
}
function canonical(text,fields){
  check(typeof text==='string' && text.length<=8192)
  const object=JSON.parse(text)
  check(object && fields.every(field=>Object.hasOwn(object,field)))
  check(text===JSON.stringify(Object.fromEntries(fields.map(field=>[field,object[field]]))))
  return object
}
function owner(session){
  check(session.access==='owner' && !session.locked,'Connexion propriétaire requise.')
}
function secret(password){
  check(typeof password==='string' && password.length<=4096 && Array.from(password).length>=12,
    'Choisissez au moins 12 caractères pour le kit.')
}
export async function exportReference(session){
  owner(session)
  const identity=parseReference(session.reference)
  const fingerprint=await session.localFingerprint()
  owner(session)
  return JSON.stringify({type:referenceType,...identity,fingerprint})
}
export async function readReference(text){
  const {type,version,id,prefix,fingerprint}=canonical(text,['type','version','id','prefix','fingerprint'])
  const identity=parseReference(prefix)
  check(type===referenceType && identity.version===version && identity.id===id &&
    typeof fingerprint==='string' && /^[a-f0-9]{64}$/.test(fingerprint))
  return {...identity,fingerprint}
}

export async function exportOwnerKit(session,kitPassword){
  owner(session)
  secret(kitPassword)
  const reference=await exportReference(session)
  const account=await session.ownerEnvelope()
  check(account.length===184 && await sha256(account)===(await readReference(reference)).fingerprint)
  // Reuse the account KDF and envelope format under a separate authenticated
  // domain. The independent random recovery slot of the kit is discarded.
  const {key,envelope}=await createKeys(kitPassword,domain)
  const data=encode(JSON.stringify({reference,account:hex(account)}))
  try {
    const payload=await seal(key,data,domain)
    owner(session)
    return JSON.stringify({type:domain,wrapped:hex(envelope),payload:hex(payload)})
  } finally {data.fill(0)}
}

export function ownerKitEnvelope(text){
  const {type,wrapped,payload}=canonical(text,['type','wrapped','payload'])
  check(type===domain && typeof wrapped==='string' && /^[a-f0-9]{368}$/.test(wrapped) &&
    typeof payload==='string' && /^(?:[a-f0-9]{2}){30,3072}$/.test(payload))
  return {wrapped,payload}
}

async function decrypt(text,password){
  secret(password)
  const {wrapped,payload}=ownerKitEnvelope(text)
  const key=await unlockKeys(bytes(wrapped),password,domain)
  const data=await unseal(key,bytes(payload),domain)
  try {
    const {reference,account}=canonical(new TextDecoder('utf-8',{fatal:true}).decode(data),['reference','account'])
    const identity=await readReference(reference)
    check(typeof account==='string' && /^[a-f0-9]{368}$/.test(account))
    const envelope=bytes(account)
    check(await sha256(envelope)===identity.fingerprint)
    return {identity,envelope}
  } finally {data.fill(0)}
}

export async function inspectOwnerKit(text,password){
  return (await decrypt(text,password)).identity
}

export async function restoreOwnerKit(config,text,kitPassword,vaultPassword,{signal,recover=false,confirm=false}={}){
  check(confirm===true && typeof vaultPassword==='string' && vaultPassword.length<=4096)
  const prefix=parseReference(config.reference).prefix
  const store=new S3({...config,username:config.username||'restauration'},prefix,signal)
  signal?.throwIfAborted()
  const {identity,envelope}=await decrypt(text,kitPassword)
  check(identity.prefix===prefix,'Ce kit appartient à un autre coffre.')
  await unlockKeys(envelope,vaultPassword,keyScope(prefix),recover)
  signal?.throwIfAborted()
  check(await store.get('account.key',184)===null,'Une enveloppe existe déjà. Restauration refusée.')
  // The v2 descriptor is fully determined by the authenticated prefix.
  const expected=identity.version===2 ? encode(descriptor(prefix)) : null
  const current=expected && await store.get('vault.json',expected.length)
  if(current) check(equal(current,expected),'Descripteur incompatible.')
  // All writes use S3.put with If-None-Match: *. A concurrent creation
  // cannot be overwritten. Normal v2 repair can finish an interrupted write.
  await store.put('account.key',envelope)
  check(equal(await store.get('account.key',184),envelope),'Restauration non confirmée.')
  if(expected){
    if(!current) await store.put('vault.json',expected)
    check(equal(await store.get('vault.json',expected.length),expected),'Descripteur non confirmé.')
  }
  return identity
}
