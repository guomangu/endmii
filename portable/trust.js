import { seal, unseal } from './crypto.js'

// GUUUTR01 | seal(uint32 LE count | count × (32-byte id | 32-byte digest)).
// GUUUTR02 | same binary layout with extended capacity (Audit J5).
const version = 'GUUUTR01'
const versionV2 = 'GUUUTR02'
const magic = new TextEncoder().encode(version)
const magicV2 = new TextEncoder().encode(versionV2)
const limit = 100000
const limitV2 = 2000000
const base = magic.length + 29 + 4
const digits = Array.from({length: 256}, (_, n) => n.toString(16).padStart(2, '0'))

function check(ok) {
  if (!ok) throw new Error('Repère de confiance invalide ou incomplet.')
}

function hash(value) {
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
}

function context(accountId, ver=version) {
  hash(accountId)
  return JSON.stringify([ver, accountId])
}

function validate(hashes, max=limit) {
  check(hashes instanceof Map && hashes.size <= max)
  for (const [id, digest] of hashes) {
    hash(id)
    hash(digest)
  }
}

async function encodeWithVersion(key, accountId, hashes, ver, hdr, max) {
  const aad = context(accountId, ver)
  validate(hashes, max)
  const raw = new Uint8Array(4 + 64 * hashes.size)
  new DataView(raw.buffer).setUint32(0, hashes.size, true)
  let offset = 4
  for (const pair of hashes) {
    for (const value of pair) {
      for (let i = 0; i < 64; i += 2) raw[offset++] = parseInt(value.slice(i, i + 2), 16)
    }
  }
  const bytes = await seal(key, raw, aad)
  return new Blob([hdr, bytes], {type:'application/octet-stream'})
}

export function encodeTrust(key, accountId, hashes) {
  return encodeWithVersion(key, accountId, hashes, version, magic, limit)
}

export function encodeTrustV2(key, accountId, hashes) {
  return encodeWithVersion(key, accountId, hashes, versionV2, magicV2, limitV2)
}

export async function decodeTrust(key, accountId, blob) {
  check(blob instanceof Blob && blob.size >= base && (blob.size - base) % 64 === 0)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const isV1 = magic.every((b, i) => bytes[i] === b)
  const isV2 = !isV1 && magicV2.every((b, i) => bytes[i] === b)
  check(isV1 || isV2)
  const max = isV2 ? limitV2 : limit
  check(blob.size <= base + 64 * max)
  const aad = context(accountId, isV2 ? versionV2 : version)
  const raw = await unseal(key, bytes.subarray(magic.length), aad)
  const count = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0, true)
  check(count <= max && raw.length === 4 + 64 * count)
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
  validate(reference, limit)
  validate(current, limit)
  for (const [id, digest] of reference) {
    if (current.get(id) !== digest) throw new Error('Un événement connu manque ou a été remplacé.')
  }
  return current.size - reference.size
}

export function isTrustFileHeader(prefix, size) {
  if (typeof prefix !== 'string' || !Number.isSafeInteger(size) || size < base || (size - base) % 64 !== 0) return false
  if (prefix.startsWith(version)) return size <= base + 64 * limit
  if (prefix.startsWith(versionV2)) return size <= base + 64 * limitV2
  return false
}

export function compareTrustV2(reference, current) {
  validate(reference, limitV2)
  validate(current, limitV2)
  for (const [id, digest] of reference) {
    if (current.get(id) !== digest) throw new Error('Un événement connu manque ou a été remplacé.')
  }
  return current.size - reference.size
}
