// Lot 0. Only the storage boundary is simulated. No browser or disk quota inferred.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createNativeStateBackend, loadLocalIndex, saveLocalIndex
} from '../portable/local-index.js'

function limitedBackend(native) {
  const rows = new Map()
  // Count ciphertext generations or the actual Base64 bridge payload, excluding keys.
  const bytes = value => native ? Buffer.byteLength(value)
    : value.active.cipher.byteLength + (value.previous?.cipher.byteLength ?? 0)
  const store = {
    quota: Infinity,
    requested: 0,
    used: () => [...rows.values()].reduce((sum, row) => sum + bytes(row), 0),
    async set(key, value) {
      store.requested = store.used() - (rows.has(key) ? bytes(rows.get(key)) : 0) + bytes(value)
      if (store.requested > store.quota) throw new DOMException('Simulation', 'QuotaExceededError')
      rows.set(key, value)
    }
  }
  store.open = () => native ? createNativeStateBackend(async (op, key, value) => {
    if (op === 'get') return rows.get(key)
    assert.equal(op, 'set')
    return store.set(key, value)
  }) : { get: async key => rows.get(key), set: store.set }
  return store
}

for (const native of [false, true]) {
  const mode = native ? 'native-base64' : 'memory-cipher'
  test(`Local index quota, reopen and retry (${mode})`, async () => {
    const store = limitedBackend(native)
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const a = { profileId: 'alpha', prefix: 'demo', origin: 'https://test.invalid' }
    const b = { ...a, profileId: 'bravo' }
    const save = (profile, generation, text) => saveLocalIndex(key, profile,
      { generation, validatedAt: 1, records: [text] }, store.open())
    const read = profile => loadLocalIndex(key, profile, store.open())

    await save(a, 1, 'first')
    assert.equal(await read(b), null)
    await save(b, 1, 'other')
    const initialBytes = store.used()
    const draft = 'x'.repeat(65536)
    store.quota = initialBytes
    await assert.rejects(save(a, 2, draft), { name: 'QuotaExceededError' })
    const requiredBytes = store.requested
    assert.ok(requiredBytes > initialBytes)
    store.quota = requiredBytes - 1
    await assert.rejects(save(a, 2, draft), { name: 'QuotaExceededError' })
    assert.equal(store.used(), initialBytes)
    assert.deepEqual((await read(a)).records, ['first'])
    assert.deepEqual((await read(b)).records, ['other'])

    store.quota = requiredBytes
    await save(a, 2, draft)
    assert.equal(store.used(), requiredBytes)
    const reopened = await read(a)
    assert.equal(reopened.generation, '2')
    assert.deepEqual(reopened.records, [draft])
    assert.deepEqual((await read(b)).records, ['other'])
    console.log(JSON.stringify({ mode, initialBytes, requiredBytes, rejectedBytes: requiredBytes - 1,
      draftBytes: Buffer.byteLength(draft), retry: true, isolated: true }))
  })
}
