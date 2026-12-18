import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createKeys,  unlockInvitationKeys, unlockKeys,
  seal, unseal, randomId, sha256 } from '../crypto.js'
import {  decodeInvitation } from '../invitation.js'
import {encodeInvitation,invitationEnvelope} from './legacy-invitation.mjs'

test('Invitations chiffrées et séparation des droits', async t => {
  const phrase = randomId()
  async function account(username) {
    const password = randomId()
    const scope = randomId()
    const owner = await createKeys(password, scope)
    const envelope = await invitationEnvelope(owner.envelope, password, scope, phrase)
    const descriptor = { username, envelope, fingerprint: await sha256(owner.envelope) }
    const proof = await seal(owner.key, Uint8Array.of(42), 'preuve')
    return { password, scope, owner, descriptor, proof }
  }
  const main = await account('Bibliothèque')
  const box = await account('Dépôts')
  const space = main.descriptor, inbox = box.descriptor
  const reader = { role: 'reader', url: 'https://test.example.invalid', region: 'eu-west-1', space, inbox: null }
  const blob = await encodeInvitation(reader, phrase)

  await t.test('Le lecteur retrouve la clé initiale sans enveloppe de compte', async () => {
    const decoded = await decodeInvitation(blob, phrase)
    assert.deepEqual(decoded, reader)
    const key = await unlockInvitationKeys(decoded.space.envelope, phrase, main.scope)
    assert.deepEqual(await unseal(key, main.proof, 'preuve'), Uint8Array.of(42))
    await assert.rejects(invitationEnvelope(main.owner.envelope, main.password, main.scope, main.password))
    await assert.rejects(unlockKeys(space.envelope, phrase, main.scope))
    await assert.rejects(unlockInvitationKeys(space.envelope, phrase, box.scope))
    await assert.rejects(unlockInvitationKeys(main.owner.envelope, main.password, main.scope))
  })

  await t.test('Le déposant ne reçoit que la clé des dépôts', async () => {
    const payload = { ...reader, role: 'depositor', space: null, inbox }
    const decoded = await decodeInvitation(await encodeInvitation(payload, phrase), phrase)
    assert.deepEqual(decoded, payload)
    const key = await unlockInvitationKeys(decoded.inbox.envelope, phrase, box.scope)
    assert.deepEqual(await unseal(key, box.proof, 'preuve'), Uint8Array.of(42))
    await assert.rejects(unseal(key, main.proof, 'preuve'))
  })

  await t.test('Deux enveloppes distinctes pour le contributeur', async () => {
    const payload = { ...reader, role: 'contributor', inbox }
    assert.deepEqual(await decodeInvitation(await encodeInvitation(payload, phrase), phrase), payload)
    for (const patch of [{ role: 'owner' }, { role: 'depositor' }, { role: 'reader' },
      { inbox: null }, { space: null }, { inbox: space }, { inbox: { ...inbox, envelope: space.envelope } },
      { secretKey: 'x' }, { accessKey: 'x' }, { space: { ...space, password: 'x' } },
      { inbox: { ...inbox, recovery: 'x' } }, { space: { ...space, envelope: space.envelope.slice(1) } }]) {
      await assert.rejects(encodeInvitation({ ...payload, ...patch }, phrase))
    }
  })

  await t.test('Mauvaise phrase, troncature et altérations', async () => {
    await assert.rejects(decodeInvitation(blob, randomId()))
    await assert.rejects(decodeInvitation(blob.slice(0, -1), phrase))
    for (const index of [0, 60, 211, blob.size - 1]) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      bytes[index] ^= 1
      await assert.rejects(decodeInvitation(new Blob([bytes]), phrase))
    }
  })
})
