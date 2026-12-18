import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readVault, writeVault } from '../vault-codec.js'
import { validateVault } from '../vault-manifest.js'

function directory(root) {
  function local(path) {
    assert.match(path, /^(?:account\.key|journal\/[0-9a-f]{64}|data\/[0-9a-f]{64}\/\d+)$/)
    return join(root, path)
  }
  return {
    async list(prefix) {
      assert.equal(prefix, 'journal/')
      const dir = join(root, prefix)
      await mkdir(dir, { recursive: true })
      return (await readdir(dir)).map(name => prefix + name)
    },
    async get(path, maxBytes) {
      const file = local(path)
      try {
        assert.ok((await stat(file)).size <= maxBytes)
        return new Uint8Array(await readFile(file))
      } catch (e) {
        if (e.code === 'ENOENT') return null
        throw e
      }
    },
    async put(path, bytes) {
      const file = local(path)
      await mkdir(dirname(file), { recursive: true })
      try {
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
      } catch (e) {
        if (e.code === 'EEXIST') e.code = 'exists'
        throw e
      }
    }
  }
}

const part = 4 * 1024 ** 2
const dirs = Array.from({ length: 5000 }, (_, i) => ({
  id: i.toString(16).padStart(64, '0'), parent: '', name: 'Dossier ' + i,
  folder: true, type: '', size: 0, modified: 100, tags: [], resume: 0, favorite: false
}))
const file = { ...dirs[0], id: 'f'.repeat(64), parent: dirs[0].id, folder: false,
  size: 64 * part + 37, name: 'grand.bin', type: 'application/octet-stream', tags: ['test'] }
const manifest = { entries: [...dirs, file], profiles: [], playlists: [], history: [],
  preferences: { theme: 'dark', audio: '', subtitle: '' } }

test('Manifeste V2 et limites', () => {
  validateVault(manifest)
  validateVault({ ...manifest, entries: [...dirs, { ...file, size: 2 * 1024 ** 4 }] })
  const all=Array.from({length:99999},(_,i)=>({...dirs[0],id:i.toString(16).padStart(64,'0')}))
  validateVault({...manifest,entries:all})
  assert.throws(()=>validateVault({...manifest,entries:[...all,{...dirs[0],id:file.id}]}))
  assert.throws(() => validateVault({ ...manifest, entries: [...dirs, { ...file, size: 2 * 1024 ** 4 + 1 }] }))
  assert.throws(() => validateVault({ ...manifest, entries: [file] }))
  assert.throws(() => validateVault({ ...manifest, profiles: [{ secretKey: 'x' }] }))
})

test('T12 coffre disque, interruption et reprise de 65 blocs sur 5 001 entrées', async () => {
  const root = await mkdtemp(join(import.meta.dirname, '.vault-'))
  try {
    const store = directory(root)
    const scope = randomBytes(32).toString('hex')
    const password = randomBytes(32).toString('hex')
    const read = () => readVault(store, scope, password)
    const expected = createHash('sha256')
    const controller = new AbortController()
    async function* source(id, interrupt = false) {
      assert.equal(id, file.id)
      for (let i = 0; i < 65; i++) {
        const bytes = Buffer.alloc(i === 64 ? 37 : part, i)
        if (!interrupt) expected.update(bytes)
        yield bytes
        if (interrupt && i === 1) controller.abort()
      }
    }
    await assert.rejects(writeVault(store, scope, password, manifest, id => source(id, true),
      undefined, controller.signal), { name: 'AbortError' })
    const first = join(root, 'data', file.id, '0')
    const initial = await readFile(first)
    await assert.rejects(read(), /incomplète/)
    await writeVault(store, scope, password, manifest, source)
    assert.ok(initial.equals(await readFile(first)))
    const restored = await read()
    assert.deepEqual(restored.manifest, manifest)
    const actual = createHash('sha256')
    let length = 0
    for await (const bytes of restored.chunks(file.id)) {
      actual.update(bytes)
      length += bytes.length
    }
    assert.equal(length, file.size)
    assert.equal(actual.digest('hex'), expected.digest('hex'))
    initial[42] ^= 1
    await writeFile(first, initial)
    await assert.rejects(read(), { name: 'OperationError' })
    initial[42] ^= 1
    await writeFile(first, initial)
    await unlink(join(root, 'journal', createHash('sha256').update('GUUUV2/complete').digest('hex')))
    await assert.rejects(read(), /incomplète/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Annuler depuis la progression interrompt la sauvegarde avant toute écriture',async()=>{
  const {transferBackup}=await import('../vault-backup.js')
  const control=new AbortController()
  let started=false
  const session={signal:control.signal,checkBackupPassword(){started=true}}
  await assert.rejects(transferBackup('export',session,{name:'test'},'copie indépendante',
    ()=>control.abort(),{}),{name:'AbortError'})
  assert.equal(started,false)
})
