// node --test tests/rc17-access.mjs
// Simulation des préfixes S3, sans vérification cryptographique ni appel réseau.
// Les dossiers sont des préfixes de test, pas le format du journal chiffré.
import test from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../portable/s3.js'
import {accountPolicy} from '../portable/account-policy.js'
import {origin} from '../portable/tests/mock-s3.mjs'

test('RC17 • deux appareils, deux propriétaires et un invité en lecture seule', async t => {
  const a = 'a'.repeat(64), b = 'b'.repeat(64)
  const root = id => 'guuu-portable-v1/' + id + '/'
  const privateFile = 'data/private/file', sharedFile = 'data/shared/file'
  const objects = new Map()
  const grants = new Map([
    ['desktopA', root(a)], ['mobileA', root(a)], ['desktopB', root(b)],
    ['mobileGuest', root(a) + 'data/shared/']
  ])
  let conditional = true
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, {method, headers, body}) => {
    const key = new URL(url).pathname.slice(1)
    const identity = headers.Authorization.match(/Credential=([^/]+)/)?.[1]
    const prefix = grants.get(identity)
    const reply = status => new Response(null, {status})
    if (!prefix || !key.startsWith(prefix)) return reply(403)
    if (method === 'GET') return objects.has(key) ? new Response(objects.get(key)) : reply(404)
    if (method !== 'PUT' || identity === 'mobileGuest') return reply(403)
    writes.push(headers['if-none-match'])
    if (headers['if-none-match'] !== '*') return reply(400)
    if (!conditional) return reply(400)
    if (objects.has(key)) return reply(412)
    objects.set(key, body.slice())
    return reply(204)
  })
  const client = (accessKey, id) => new S3({
    url:origin, region:'eu-west-4', username:accessKey.replace(/desktop|mobile/, ''),
    accessKey, secretKey:'fixture-' + accessKey
  }, root(id))
  for (const id of [a,b]) {
    const policy = accountPolicy('demo', id)
    const write = policy.Statement.find(s => s.Action === 's3:PutObject')
    assert.deepEqual(write.Condition, {StringEquals:{'s3:if-none-match':'*'}})
    assert.ok(write.Resource.includes('arn:aws:s3:::demo/' + root(id) + 'data/*'))
    for (const path of write.Resource) assert.ok(path.startsWith('arn:aws:s3:::demo/' + root(id)))
  }
  const owner = client('desktopA', a), phone = client('mobileA', a)
  const other = client('desktopB', b), guest = client('mobileGuest', a)
  const first = Uint8Array.of(1), second = Uint8Array.of(2)
  await owner.put(privateFile, first)
  await owner.put(sharedFile, second)
  await other.put(privateFile, second)
  assert.deepEqual(await phone.get(privateFile, 1), first)
  assert.deepEqual(await other.get(privateFile, 1), second)
  assert.deepEqual(await guest.get(sharedFile, 1), second)
  await assert.rejects(guest.get(privateFile, 1), {status:403})
  await assert.rejects(guest.put(sharedFile, first), {status:403})
  await assert.rejects(client('desktopB', a).get(sharedFile, 1), {status:403})
  await assert.rejects(client('mobileA', b).put(privateFile, first), {status:403})
  await assert.rejects(phone.put(privateFile, second), {code:'exists'})
  conditional = false
  writes.length = 0
  await assert.rejects(phone.put('data/private/new', second), {status:400})
  assert.deepEqual(writes, ['*'])
  assert.equal(await phone.get('data/private/new', 1), null)
  assert.deepEqual(await owner.get(privateFile, 1), first)
})
