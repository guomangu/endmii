// GUUU portable v1. Fixed offsets bound parsing and KDF cost before authentication.
// Header: magic(4), two salts(16 each), three IVs(12 each). Two wrapped
// secrets(48 each), followed by an authentication tag over both slots(16).
import * as mod from './argon2.js'

const utf8 = new TextEncoder()
const magic = utf8.encode('GUK2')
const random = n => crypto.getRandomValues(new Uint8Array(n))
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const aad = (...fields) => utf8.encode(JSON.stringify(['GUUU-portable-v1', ...fields]))
const aes = (iv, additionalData) => ({ name: 'AES-GCM', iv, additionalData, tagLength: 128 })
const master = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

function check(ok) {
  if (!ok) throw new Error('Données de chiffrement invalides')
}

export const randomId = () => hex(random(32))

export async function sha256(input) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',
    typeof input === 'string' ? utf8.encode(input) : input)))
}

export async function seal(key, plaintext, context) {
  check(plaintext instanceof Uint8Array && typeof context === 'string')
  const result = new Uint8Array(13 + plaintext.length + 16)
  result[0] = 1
  const iv = result.subarray(1, 13)
  crypto.getRandomValues(iv)
  result.set(new Uint8Array(await crypto.subtle.encrypt(aes(iv, aad('data', context)), key, plaintext)), 13)
  return result
}

export async function unseal(key, bytes, context) {
  check(bytes instanceof Uint8Array && bytes.length >= 29 && bytes[0] === 1 && typeof context === 'string')
  return new Uint8Array(await crypto.subtle.decrypt(
    aes(bytes.subarray(1, 13), aad('data', context)), key, bytes.subarray(13)))
}

async function wrappingKey(value, recovery, salt) {
  check(typeof value === 'string')
  if (recovery) check(/^[0-9a-f]{64}$/.test(value))
  else check(Array.from(value).length >= 12 && !/[\uD800-\uDFFF]/u.test(value))
  const input = recovery ? Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16)) : utf8.encode(value)
  try {
    if (!recovery) {
      const library = globalThis.hashwasm || mod.default
      if (typeof library?.argon2id !== 'function') throw new Error('Argon2id indisponible')
      const derived = await library.argon2id({
        password: input, salt, memorySize: 65536, iterations: 3, parallelism: 1,
        hashLength: 32, outputType: 'binary'
      })
      try {
        return await master(derived)
      } finally {
        derived.fill(0)
      }
    }
    const source = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt }, source,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  } finally {
    input.fill(0)
  }
}

async function slot(bytes, scope, value, recovery, raw) {
  const offset = recovery ? 20 : 4
  const iv = recovery ? 48 : 36
  const start = recovery ? 120 : 72
  const key = await wrappingKey(value, recovery, bytes.subarray(offset, offset + 16))
  const params = aes(bytes.subarray(iv, iv + 12), aad('wrap', scope, recovery, hex(bytes.subarray(0, 72))))
  if (raw) bytes.set(new Uint8Array(await crypto.subtle.encrypt(params, key, raw)), start)
  else return new Uint8Array(await crypto.subtle.decrypt(params, key, bytes.subarray(start, start + 48)))
}

// Authenticate the unused slot as well, regardless of the unlock method.
function integrity(bytes, scope) {
  return aes(bytes.subarray(60, 72), aad('envelope', scope, hex(bytes.subarray(0, 168))))
}

async function wrap(raw, password, scope) {
  try {
    check(typeof scope === 'string' && scope.length > 0)
    const envelope = random(184)
    envelope.set(magic)
    const recovery = randomId()
    const key = await master(raw)
    await slot(envelope, scope, password, false, raw)
    await slot(envelope, scope, recovery, true, raw)
    envelope.set(new Uint8Array(await crypto.subtle.encrypt(integrity(envelope, scope), key, new Uint8Array())), 168)
    return { key, envelope, recovery }
  } finally {
    raw.fill(0)
  }
}

export async function createKeys(password, scope) {
  return wrap(random(32), password, scope)
}

async function open(envelope, value, scope, recovery, newPassword) {
  check(typeof scope === 'string' && scope.length > 0 && typeof recovery === 'boolean')
  check(envelope instanceof Uint8Array && envelope.length === 184)
  const bytes = new Uint8Array(envelope)
  check(magic.every((b, i) => b === bytes[i]))
  const raw = await slot(bytes, scope, value, recovery)
  try {
    const key = await master(raw)
    await crypto.subtle.decrypt(integrity(bytes, scope), key, bytes.subarray(168))
    return newPassword === undefined ? key : await wrap(raw, newPassword, scope)
  } finally {
    raw.fill(0)
  }
}

export async function unlockKeys(envelope, password, scope, recover = false) {
  return open(envelope, password, scope, recover)
}

export async function rewrapKeys(envelope, recovery, newPassword, scope) {
  check(typeof newPassword === 'string')
  return open(envelope, recovery, scope, true, newPassword)
}

export async function rewrapKeysWithPassword(envelope, currentPassword, newPassword, scope) {
  check(typeof currentPassword === 'string' && typeof newPassword === 'string')
  check(newPassword.length <= 4096 && Array.from(newPassword).length >= 12 && !/[\uD800-\uDFFF]/u.test(newPassword))
  return open(envelope, currentPassword, scope, false, newPassword)
}

function invitationScope(scope) {
  check(typeof scope==='string' && scope.length>0)
  return 'GUUUINV1/member/'+scope
}

export async function unlockInvitationKeys(envelope, phrase, scope) {
  return unlockKeys(envelope,phrase,invitationScope(scope))
}
