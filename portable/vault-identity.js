import {sha256} from './crypto.js'

// Historical derivation only. A moved vault must retain its original identifier.
export function legacyId(config) {
  return sha256(new URL(config.url).origin+'\n'+config.username.trim().normalize('NFC'))
}

export function identityV1(id) {
  if(typeof id!=='string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('Identité de coffre invalide.')
  return Object.freeze({version:1,id,prefix:'guuu-portable-v1/'+id+'/'})
}
