// RC17 fixture builder. Operates on synthetic bytes only, never on a session.
import {sha256,seal,createKeys} from '../crypto.js'
import {readFile} from 'node:fs/promises'
import {accountId,keyScope} from '../engine.js'

export async function legacyReader({url,region,username,reference},envelope,password,phrase){
  if(!new URL(url).hostname.endsWith('.invalid') && url!=='https://demo.s3.eu-west-4.idrivee2.com') throw Error('Origine de test requise')
  const prefix=reference??'guuu-portable-v1/'+await accountId({url,username})+'/'
  const space={username,fingerprint:await sha256(envelope),
    envelope:await invitationEnvelope(envelope,password,keyScope(prefix),phrase)}
  if(reference) space.reference=reference
  return encodeInvitation({url,region,role:'reader',space,inbox:null},phrase)
}

// Node-only access to the private RC17 slot primitives avoids shipping a
// rewrapping API or maintaining a second implementation of AES and Argon2.
// Only these two fixed repository modules are read, never a fixture as code.
async function internals(name,exports){
  const url=new URL('../'+name+'.js',import.meta.url)
  const source=(await readFile(url,'utf8')).replace(/from '(\.\/[a-z0-9-]+\.js)'/g,
    (_,path)=>"from '"+new URL(path,url).href+"'")
  return import('data:text/javascript;base64,'+Buffer.from(source+'\nexport {'+exports+'}').toString('base64'))
}
const {slot,wrap,invitationScope}=await internals('crypto','slot,wrap,invitationScope')
const {validate,serialize,context,magic,scope,headerSize,limit,encoder,check}=
  await internals('invitation','validate,serialize,context,magic,scope,headerSize,limit,encoder,check')

export async function invitationEnvelope(envelope,password,scope,phrase){
  check(typeof phrase==='string' && phrase!==password)
  const {unlockKeys}=await import('../crypto.js')
  await unlockKeys(envelope,password,scope)
  const raw=await slot(envelope,scope,password,false)
  return (await wrap(raw,phrase,invitationScope(scope))).envelope
}

export async function encodeInvitation(payload, phrase) {
  const raw = encoder.encode(serialize(validate(payload,false)))
  check(headerSize + raw.length + 29 <= limit)
  const {key,envelope} = await createKeys(phrase,scope)
  const header = new Uint8Array(headerSize)
  header.set(magic)
  header.set(envelope,magic.length)
  const encrypted = await seal(key,raw,await context(header))
  return new Blob([header,encrypted], {type:'application/octet-stream'})
}
