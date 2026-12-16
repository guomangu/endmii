import { createKeys, unlockKeys, seal, unseal, sha256 } from './crypto.js'
import { normalize } from './s3.js'

const encoder = new TextEncoder()
const magic = encoder.encode('GUUUACC1')
const scope = 'GUUU-portable-account-kit-v1'
const headerSize = magic.length + 184
const limit = 16 * 1024
const fields = ['url','region','username','accessKey','secretKey']

function check(ok) {
  if (!ok) throw new Error('Kit de connexion invalide ou incompatible.')
}

function origin(value) {
  check(typeof value === 'string' && value.length <= 262 && /^https:\/\/[a-z0-9.-]+\/?$/i.test(value))
  return value.toLowerCase().replace(/\/$/, '')
}

function validate(value, phrase) {
  check(value && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === fields.length)
  const input = Object.create(null)
  for (const name of fields) {
    const field = Object.getOwnPropertyDescriptor(value,name)
    check(field?.enumerable && typeof field.value === 'string' &&
      field.value.length <= 1024 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(field.value))
    input[name] = field.value
  }
  input.url = origin(input.url)
  const config = normalize(input)
  check(typeof phrase === 'string' && Array.from(phrase).length >= 12 &&
    phrase.trim() !== config.accessKey && phrase.trim() !== config.secretKey)
  return config
}

async function context(header) {
  return scope + '/config/' + await sha256(header)
}

export async function encodeKit(config, phrase) {
  const clean = validate(config,phrase)
  const {key,envelope} = await createKeys(phrase,scope)
  const header = new Uint8Array(headerSize)
  header.set(magic)
  header.set(envelope,magic.length)
  const bytes = encoder.encode(JSON.stringify(clean))
  try {
    check(headerSize + bytes.length + 29 <= limit)
    const ciphertext = await seal(key,bytes,await context(header))
    return new Blob([header,ciphertext], {type:'application/octet-stream'})
  } finally {
    bytes.fill(0)
  }
}

export async function decodeKit(blob, phrase, confirmedUrl) {
  const expected = origin(confirmedUrl)
  check(blob instanceof Blob && blob.size > headerSize + 29 && blob.size <= limit)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  check(magic.every((b,i) => bytes[i] === b))
  const header = bytes.subarray(0,headerSize)
  const key = await unlockKeys(header.subarray(magic.length),phrase,scope)
  const raw = await unseal(key,bytes.subarray(headerSize),await context(header))
  try {
    const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw)
    const config = validate(JSON.parse(text),phrase)
    check(JSON.stringify(config) === text)
    if (expected !== config.url) throw new Error('L’origine confirmée ne correspond pas au kit.')
    return config
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('Kit de connexion invalide.')
    throw error
  } finally {
    raw.fill(0)
  }
}
