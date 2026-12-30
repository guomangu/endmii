import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto'

// Les tableaux imposent l’ordre des champs indépendamment du transport JSON.
// La séquence est attribuée par le relais après signature de l’enveloppe.
function payload(domain,fields) {
  if (!fields.every(value => (typeof value === 'string' && value.length > 0) ||
      (Number.isSafeInteger(value) && value > 0))) throw new TypeError('Champ signé invalide')
  return Buffer.from(JSON.stringify([domain,...fields]))
}

function message({org,space,doc,device,epoch,generation,operation,channel,v,cipher}) {
  return payload('GUUU-team-message-v1',[org,space,doc,device,epoch,generation,operation,channel,v,cipher])
}

function acceptance({org,space,doc,device,epoch,generation,subject,inviteId},token) {
  return payload('GUUU-team-acceptance-v1',[org,space,doc,device,epoch,generation,subject,inviteId,token])
}

function signed(bytes,pem) {
  const key = createPrivateKey({key:pem,format:'pem',type:'pkcs8'})
  if (key.asymmetricKeyType !== 'ed25519') throw new TypeError('Clé privée Ed25519 requise')
  return sign(null,bytes,key).toString('base64')
}

function valid(encode,signature,pem) {
  try {
    if (typeof pem !== 'string' || !pem.startsWith('-----BEGIN PUBLIC KEY-----') ||
        typeof signature !== 'string' || signature.length !== 88) return false
    const bytes = Buffer.from(signature,'base64')
    if (bytes.length !== 64 || bytes.toString('base64') !== signature) return false
    const key = createPublicKey({key:pem,format:'pem',type:'spki'})
    return key.asymmetricKeyType === 'ed25519' && verify(null,encode(),key,bytes)
  } catch {
    return false
  }
}

export function signMessage(body,privateKey) {
  return signed(message(body),privateKey)
}

export function verifyMessage(body,publicKey) {
  return valid(() => message(body),body?.signature,publicKey)
}

export function signAcceptance(body,token,privateKey) {
  return signed(acceptance(body,token),privateKey)
}

export function verifyAcceptance(body,token,publicKey) {
  return valid(() => acceptance(body,token),body?.proof,publicKey)
}

function snapshot({org,space,doc,device,epoch,generation,frontier,channel,v,cipher}) {
  return payload('GUUU-team-snapshot-v1',[org,space,doc,device,epoch,generation,frontier,channel,v,cipher])
}

export function signSnapshot(body,privateKey) {
  return signed(snapshot(body),privateKey)
}

export function verifySnapshot(body,publicKey) {
  return valid(() => snapshot(body),body?.signature,publicKey)
}
