import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomId, seal } from '../crypto.js'
import { encodeTrust, decodeTrust, compareTrust } from '../trust.js'

const keygen = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
const account = randomId()
const key = await keygen()
const known = new Map([[randomId(), randomId()], [randomId(), randomId()]])
const decode = blob => decodeTrust(key, account, blob)

test('Repère vide ou renseigné, ajouts acceptés, retrait et substitution refusés', async () => {
  for (const reference of [new Map(), known]) {
    const blob = await encodeTrust(key, account, reference)
    const restored = await decode(blob)
    assert.deepEqual(restored, reference)
    const current = new Map([...reference].reverse())
    assert.equal(compareTrust(restored, current), 0)
    current.set(randomId(), randomId())
    assert.equal(compareTrust(restored, current), 1)
  }
  const [id] = known.keys()
  const changed = new Map(known)
  changed.set(id, randomId())
  assert.throws(() => compareTrust(known, changed))
  changed.delete(id)
  assert.throws(() => compareTrust(known, changed))
})

test('Compte, clé, signature de format, intégrité et taille', async () => {
  const blob = await encodeTrust(key, account, known)
  await assert.rejects(decodeTrust(key, randomId(), blob))
  await assert.rejects(decodeTrust(await keygen(), account, blob))
  for (const cut of [1, 64]) await assert.rejects(decode(blob.slice(0, -cut)))
  await assert.rejects(decode(new Blob([blob, new Uint8Array(64)])))
  for (const offset of [0, 25, blob.size - 1]) {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    bytes[offset] ^= 1
    await assert.rejects(decode(new Blob([bytes])))
  }
})

test('Doublons et décomptes incohérents même après authentification', async () => {
  const version = 'GUUUTR01'
  const context = JSON.stringify([version, account])
  const raw = new Uint8Array(4 + 128)
  raw.fill(1, 100) // Même identifiant, seconde empreinte distincte.
  for (const count of [2, 1, 100001]) {
    new DataView(raw.buffer).setUint32(0, count, true)
    const blob = new Blob([version, await seal(key, raw, context)])
    await assert.rejects(decode(blob), /Repère de confiance/)
  }
})

test('Format hexadécimal strict et plafond de 100 000 événements', async () => {
  for (const bad of ['A'.repeat(64), '0'.repeat(63), 'z'.repeat(64), null]) {
    await assert.rejects(encodeTrust(key, bad, known))
    await assert.rejects(encodeTrust(key, account, new Map([[bad, randomId()]])))
    assert.throws(() => compareTrust(new Map(), new Map([[randomId(), bad]])))
  }
  const events = new Map()
  const hash = randomId()
  for (let n = 0; n < 100000; n++) events.set(n.toString(16).padStart(64, '0'), hash)
  const blob = await encodeTrust(key, account, events)
  assert.equal(compareTrust(new Map(), events), 100000)
  events.set('f'.repeat(64), hash)
  await assert.rejects(encodeTrust(key, account, events))
  assert.throws(() => compareTrust(new Map(), events))
  await assert.rejects(decode(new Blob([blob, new Uint8Array(64)])))
})
