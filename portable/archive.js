import { createKeys, unlockKeys, seal, unseal, sha256 } from './crypto.js'
import { validateManifest } from './backup.js'

// GUUUARC1 | GUK2 (184 bytes) | uint32 LE encrypted manifest length |
// sealed JSON | sealed chunks in manifest order. No plaintext paths or offsets.
const encoder = new TextEncoder()
const magic = encoder.encode('GUUUARC1')
const scope = 'GUUU-portable-archive-v1'
const headerSize = magic.length + 184 + 4
const overhead = 29
const part = 4 * 1024 ** 2
const maxData = 64 * part
const maxManifest = 2 * part
const maxEntries = 5000

function check(ok) {
  if (!ok) throw new Error('Archive invalide, incomplète ou hors limites.')
}

function layout(manifest) {
  check(Array.isArray(manifest?.entries) && manifest.entries.length <= maxEntries)
  validateManifest(manifest)
  let size = 0
  let blocks = 0
  const files = []
  const ids = new Set()
  for (const entry of manifest.entries) {
    check(!ids.has(entry.id))
    ids.add(entry.id)
    if (entry.folder) continue
    check(Number.isSafeInteger(entry.size) && entry.size >= 0)
    size += entry.size
    check(size <= maxData)
    blocks += Math.ceil(entry.size / part)
    files.push(entry)
  }
  return { files, length: size + overhead * blocks }
}

const context = (digest, index, block) => [scope, digest, index, block].join('/')

export async function encodeArchive(manifest, chunks, password, report = () => {}) {
  check(Array.isArray(manifest?.entries) && manifest.entries.length <= maxEntries)
  const json = JSON.stringify(manifest)
  check(json.length <= maxManifest)
  const plain = encoder.encode(json)
  check(plain.length <= maxManifest)
  // Freeze the effective layout across asynchronous reads of a live library.
  const { files, length } = layout(JSON.parse(json))
  report('Protection de l’archive…')
  const { key, envelope } = await createKeys(password, scope)
  check(envelope.length === 184)
  const header = new Uint8Array(headerSize)
  header.set(magic)
  header.set(envelope, magic.length)
  new DataView(header.buffer).setUint32(headerSize - 4, plain.length + overhead, true)
  const encrypted = await seal(key, plain, scope + '/manifest/' + await sha256(header))
  const digest = await sha256(encrypted)
  const parts = [header, encrypted]
  for (const [index, file] of files.entries()) {
    report(`Chiffrement du fichier ${index + 1} sur ${files.length}…`)
    let remaining = file.size
    let block = 0
    for await (const bytes of chunks(file.id)) {
      check(bytes instanceof Uint8Array && remaining > 0 && bytes.length === Math.min(part, remaining))
      remaining -= bytes.length
      parts.push(await seal(key, bytes, context(digest, index, block++)))
    }
    check(remaining === 0)
  }
  const blob = new Blob(parts, { type: 'application/octet-stream' })
  check(blob.size === headerSize + encrypted.length + length)
  return blob
}

export async function decodeArchive(blob, password, report = () => {}) {
  check(blob instanceof Blob && blob.size >= headerSize + overhead &&
    blob.size <= headerSize + maxManifest + maxData + overhead * (1 + maxEntries + 64))
  let offset = 0
  async function take(count) {
    check(offset + count <= blob.size)
    const bytes = new Uint8Array(await blob.slice(offset, offset + count).arrayBuffer())
    check(bytes.length === count)
    offset += count
    return bytes
  }
  const header = await take(headerSize)
  check(magic.every((byte, i) => byte === header[i]))
  const size = new DataView(header.buffer).getUint32(headerSize - 4, true)
  check(size > overhead && size <= maxManifest + overhead && size <= blob.size - offset)
  report('Authentification de l’archive…')
  const key = await unlockKeys(header.subarray(magic.length, headerSize - 4), password, scope)
  const encrypted = await take(size)
  const raw = await unseal(key, encrypted, scope + '/manifest/' + await sha256(header))
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  const plan = layout(manifest)
  check(offset + plan.length === blob.size)
  const digest = await sha256(encrypted)
  const files = new Map()
  for (const [index, file] of plan.files.entries()) {
    report(`Vérification du fichier ${index + 1} sur ${plan.files.length}…`)
    const parts = []
    for (let position = 0; position < file.size; position += part) {
      const expected = Math.min(file.size - position, part)
      const bytes = await unseal(key, await take(expected + overhead), context(digest, index, parts.length))
      check(bytes.length === expected)
      parts.push(bytes)
    }
    files.set(file.id, new File(parts, file.name, { type: file.type, lastModified: file.modified }))
  }
  check(offset === blob.size)
  return { manifest, files }
}
