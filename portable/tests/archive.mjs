import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { encodeArchive, decodeArchive } from '../archive.js'
import { BackupError, validateManifest, verifyBackup } from '../backup.js'

const part = 4 * 1024 ** 2
const folder = { id: 'a'.repeat(64), parent: '', name: 'Cinéma', folder: true, type: '',
  modified: 123, size: 0, tags: [], favorite: false, resume: 0 }
const film = { ...folder, parent: folder.id, id: 'b'.repeat(64), folder: false, name: 'Séquence.bin',
  type: 'application/octet-stream', size: part + 37, tags: ['été', 'test'], favorite: true, resume: 1.25 }
const empty = { ...folder, id: 'c'.repeat(64), name: 'vide.txt', folder: false, type: 'text/plain' }
const manifest = { entries: [folder, film, empty], preferences: { theme: 'dark', audio: 'fr', subtitle: 'es' },
  playlists: [{ name: 'Films', ids: [film.id] }], history: [{ id: film.id, at: 321 }] }
const digest = data => createHash('sha256').update(data).digest('hex')

test('T12 manifeste strict, chemins, limites et références', () => {
  validateManifest(manifest)
  for (const change of [{ name: '../film' }, { name: 'D:\\film' }, { name: '..' },
    { parent: empty.id }, { id: folder.id }, { size: 256 * 1024 ** 2 + 1 },
    { tags: Array(33).fill('a') }, { tags: [' '] }, { secret: 'x' }]) {
    assert.throws(() => validateManifest({ ...manifest, entries: [folder, { ...film, ...change }, empty] }), BackupError)
  }
  for (const change of [{ profiles: [] }, { entries: Array(5001).fill(folder) },
    { history: [{ id: folder.id, at: 0 }] }, { playlists: [{ name: 'x', ids: [film.id, film.id] }] },
    { playlists: [{ name: 'x', ids: ['f'.repeat(64)] }] }]) {
    assert.throws(() => validateManifest({ ...manifest, ...change }), BackupError)
  }
})

test('T12 archive multibloc, fichier vide, intégrité et authentification', async () => {
  const password = randomBytes(32).toString('hex')
  const data = Buffer.alloc(film.size)
  for (let i = 0; i < data.length; i++) data[i] = i % 251
  async function* chunks(id) {
    if (id === empty.id) return
    assert.equal(id, film.id)
    yield data.subarray(0, part)
    yield data.subarray(part)
  }
  const blob = await encodeArchive(manifest, chunks, password)
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.equal(bytes.includes(film.name), false)
  const decoded = await decodeArchive(blob, password)
  assert.deepEqual(decoded.manifest, manifest)
  assert.equal(decoded.files.size, 2)
  for (const file of [empty, film]) {
    const restored = decoded.files.get(file.id)
    assert.equal(restored.lastModified, file.modified)
    assert.equal(restored.name, file.name)
    assert.equal(restored.size, file.size)
    assert.equal(digest(new Uint8Array(await restored.arrayBuffer())), digest(data.subarray(0, file.size)))
  }
  assert.deepEqual(await verifyBackup(blob, password), { count: 3, size: film.size })
  await assert.rejects(decodeArchive(blob, randomBytes(32).toString('hex')))
  for (const offset of [196 + 13, bytes.length - 128, bytes.length - 1]) {
    bytes[offset] ^= 1
    await assert.rejects(decodeArchive(new Blob([bytes]), password))
    bytes[offset] ^= 1
  }
  await assert.rejects(decodeArchive(blob.slice(0, -1), password))
  await assert.rejects(decodeArchive(new Blob([blob, 'x']), password))
})

test('Une invitation, un profil ou un accès renommé ne restaure aucun fichier',async()=>{
  for(const marker of ['GUUU-ACCESS\n1','GUUUINV1','GUUUACC1','{"type":"GUUU-owner-kit-v1"}','{"type":"GUUU-windows-profile-v1"}']){
    const file=new File([marker],'copie.guuu')
    await assert.rejects(verifyBackup(file,'mot de passe indépendant'),/contient un accès/)
  }
})
