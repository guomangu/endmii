import {sha256} from './crypto.js'

// Historical derivation only. A moved vault must retain its original identifier.
export function legacyId(config) {
  return sha256(new URL(config.url).origin+'\n'+config.username.trim().normalize('NFC'))
}

export function identityV1(id) {
  if(typeof id!=='string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('Identité de coffre invalide.')
  return Object.freeze({version:1,id,prefix:'guuu-portable-v1/'+id+'/'})
}

export function identityV2(id) {
  identityV1(id)
  return Object.freeze({version:2,id,prefix:'guuu/v2/'+id+'/'})
}

export function parseReference(prefix) {
  const v2=typeof prefix==='string' && /^guuu\/v2\/([0-9a-f]{64})\/$/.exec(prefix)
  if(v2) return identityV2(v2[1])
  const match=typeof prefix==='string' && /^guuu-portable-v1\/([0-9a-f]{64})\/$/.exec(prefix)
  if(!match) throw new Error('Référence de coffre invalide.')
  return identityV1(match[1])
}
