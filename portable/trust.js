import { seal, unseal } from './crypto.js'

// GUUUTR01 | seal(uint32 LE count | count × (32-byte id | 32-byte digest)).
const version = 'GUUUTR01'
const magic = new TextEncoder().encode(version)
const limit = 100000
const base = magic.length + 29 + 4
const digits = Array.from({length: 256}, (_, n) => n.toString(16).padStart(2, '0'))

function check(ok) {
  if (!ok) throw new Error('Repère de confiance invalide ou incomplet.')
}

function hash(value) {
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
}

function context(accountId) {
  hash(accountId)
  return JSON.stringify([version, accountId])
}

function validate(hashes) {
  check(hashes instanceof Map && hashes.size <= limit)
  for (const [id, digest] of hashes) {
    hash(id)
    hash(digest)
  }
}

export async function encodeTrust(key, accountId, hashes) {
  const aad = context(accountId)
  validate(hashes)
  const raw = new Uint8Array(4 + 64 * hashes.size)
  new DataView(raw.buffer).setUint32(0, hashes.size, true)
  let offset = 4
  for (const pair of hashes) {
    for (const value of pair) {
      for (let i = 0; i < 64; i += 2) raw[offset++] = parseInt(value.slice(i, i + 2), 16)
    }
  }
  const bytes = await seal(key, raw, aad)
  return new Blob([magic, bytes], {type:'application/octet-stream'})
}

export async function decodeTrust(key, accountId, blob) {
  const aad = context(accountId)
  check(blob instanceof Blob && blob.size >= base && blob.size <= base + 64 * limit &&
    (blob.size - base) % 64 === 0)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  check(magic.every((b, i) => bytes[i] === b))
  const raw = await unseal(key, bytes.subarray(magic.length), aad)
  const count = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0, true)
  check(count <= limit && raw.length === 4 + 64 * count)
  const hashes = new Map()
  function read(offset) {
    let value = ''
    for (let i = offset; i < offset + 32; i++) value += digits[raw[i]]
    return value
  }
  for (let offset = 4; offset < raw.length; offset += 64) {
    const id = read(offset)
    check(!hashes.has(id))
    hashes.set(id, read(offset + 32))
  }
  return hashes
}

export function compareTrust(reference, current) {
  validate(reference)
  validate(current)
  for (const [id, digest] of reference) {
    if (current.get(id) !== digest) throw new Error('Un événement connu manque ou a été remplacé.')
  }
  return current.size - reference.size
}
