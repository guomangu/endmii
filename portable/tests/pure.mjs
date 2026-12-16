import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createKeys, unlockKeys, rewrapKeys, seal, unseal, randomId, sha256 } from '../crypto.js'

test('Clé du compte, enveloppe et rotation après récupération', async () => {
  const scope = randomId()
  const password = randomId()
  const next = randomId()
  await assert.rejects(createKeys('court', scope))
  const { key, envelope, recovery } = await createKeys(password, scope)
  assert.equal(key.extractable, false)
  assert.equal(envelope.length, 184)
  assert.match(recovery, /^[a-f0-9]{64}$/)
  const plain = new TextEncoder().encode('Données de test')
  const encrypted = await seal(key, plain, 'file:1')
  assert.equal(Buffer.from(encrypted).includes(plain), false)
  const second = await seal(key, plain, 'file:1')
  assert.ok(second.some((b, i) => b !== encrypted[i]))
  const verify = async k => assert.deepEqual(await unseal(k, encrypted, 'file:1'), plain)
  await verify(await unlockKeys(envelope, password, scope))
  await verify(await unlockKeys(envelope, recovery, scope, true))
  await assert.rejects(unseal(key, encrypted, 'file:2'))
  await assert.rejects(unseal(key, encrypted.slice(1), 'file:1'))
  const damaged = encrypted.slice()
  damaged[13] ^= 1
  await assert.rejects(unseal(key, damaged, 'file:1'))
  await assert.rejects(unlockKeys(envelope, password, randomId()))
  await assert.rejects(unlockKeys(envelope, next, scope))
  await assert.rejects(unlockKeys(envelope.slice(0, -1), password, scope))
  const modified = envelope.slice()
  modified[120] ^= 1
  await assert.rejects(unlockKeys(modified, password, scope))
  const rotated = await rewrapKeys(envelope, recovery, next, scope)
  await verify(await unlockKeys(rotated.envelope, next, scope))
  await assert.rejects(unlockKeys(rotated.envelope, password, scope))
  await assert.rejects(unlockKeys(rotated.envelope, recovery, scope, true))
  assert.equal(await sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('Signature SigV4 calculée hors réseau', async () => {
  const { normalize, sign } = await import('../s3.js')
  const config = normalize({ url: 'https://demo.s3.eu-west-1.idrivee2.com', username: 'demo', accessKey: 'TEST', secretKey: 'example' })
  assert.equal(config.region, 'eu-west-1')
  for (const url of ['http://a.b.invalid', config.url + '/path', config.url + '?query']) {
    assert.throws(() => normalize({ ...config, url }))
  }
  const headers = await sign(config, 'GET', '/', { prefix: 'a/b', 'list-type': 2 },
    new Uint8Array(), new Date('2026-01-01T00:00:00Z'))
  assert.equal(headers['x-amz-date'], '20260101T000000Z')
  assert.ok(headers.Authorization.endsWith('Signature=29a39be1b6745b01cdd706705f29b20fe7e1436a636ceb9f02d723bb178a93bb'))
})

test('Projection indépendante de l’ordre, homonymes et égalité des horloges', async () => {
  const { projection } = await import('../engine.js')
  const add = { v: 1, id: '1'.repeat(64), clock: 1, op: 'add', parent: '', name: 'test',
    folder: true, modified: 123, size: 0, type: '', secret: '' }
  const other = { ...add, id: '2'.repeat(64) }
  const favorite = { v: 1, id: '3'.repeat(64), clock: 2, op: 'favorite', target: add.id, value: false }
  const events = [add, other, favorite, { ...favorite, id: '4'.repeat(64), value: true }]
  for (const order of [events, [...events].reverse()]) {
    const entries = projection(order)
    assert.equal(entries.length, 2)
    assert.equal(entries.find(e => e.id === add.id).favorite, true)
    assert.equal(entries.find(e => e.id === other.id).favorite, false)
    assert.ok(entries.every(e => !('secret' in e)))
  }
})

test('Convergence des listes, préférences et reprises datées ou anciennes', async () => {
  const { project } = await import('../engine.js')
  const events = []
  function emit(clock, op, fields) {
    const id = (events.length + 1).toString(16).padStart(64, '0')
    events.push({ v: 1, id, clock, op, ...fields })
    return id
  }
  const file = { parent: '', folder: false, modified: 123, size: 12, type: 'video/webm', secret: randomId() }
  const a = emit(1, 'add', { ...file, name: 'a', thumbnail: true })
  const b = emit(1, 'add', { ...file, name: 'b' })
  const c = emit(1, 'add', { ...file, name: 'c' })
  emit(2, 'playlist', { name: 'Films', target: a, value: true })
  emit(2, 'playlist', { name: 'Films', target: b, value: true })
  emit(2, 'playlist', { name: 'Films', target: a, value: false })
  emit(2, 'playlist', { name: 'Vide', target: b, value: true })
  emit(3, 'playlist', { name: 'Vide', target: b, value: false })
  emit(2, 'preference', { key: 'theme', value: 'light' })
  emit(2, 'preference', { key: 'theme', value: 'dark' })
  emit(3, 'preference', { key: 'audio', value: 'fr' })
  emit(3, 'preference', { key: 'subtitle', value: 'en' })
  emit(2, 'resume', { target: a, value: 8, at: 100 })
  emit(3, 'resume', { target: a, value: 2.5, at: 200 })
  emit(2, 'resume', { target: b, value: 1, at: 300 })
  emit(2, 'resume', { target: c, value: 5 })
  const state = project(events)
  assert.deepEqual(project([...events].reverse()), state)
  assert.deepEqual(state.playlists, [{ name: 'Films', ids: [b] }])
  assert.deepEqual(state.preferences, { theme: 'dark', audio: 'fr', subtitle: 'en' })
  assert.deepEqual(state.history, [{ id: b, at: 300 }, { id: a, at: 200 }])
  assert.deepEqual(state.entries.map(e => [e.thumbnail, e.resume]), [[true, 2.5], [false, 1], [false, 5]])
  for (const bad of [{ at: -1 }, { op: 'preference', key: 'theme', value: 'red' },
    { op: 'playlist', name: '..', value: true }]) {
    assert.throws(() => project([...events.slice(0, -1), { ...events.at(-1), ...bad }]))
  }
})
