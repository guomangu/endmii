import test from 'node:test'
import assert from 'node:assert/strict'

// Single synthetic pointer. No socket, credentials or production storage.
// CORS models header exposure only. No real preflight or browser is involved.
function pointer({ignoreCreate, ignoreReplace, hideETag, missingETag} = {}) {
  let head = null
  let commits = 0
  return {
    read(browser = true) {
      return {id: head?.id, etag: missingETag || (browser && hideETag) ? null : head?.etag}
    },
    get commits() { return commits },
    async put(id, headers, loseReply = false) {
      // Yield before the atomic compare/write so both clients can issue requests.
      await Promise.resolve()
      if ('If-None-Match' in headers) {
        assert.equal(headers['If-None-Match'], '*')
        if (head && !ignoreCreate) return 412
      } else {
        assert.ok(headers['If-Match'])
        if (headers['If-Match'] !== head?.etag && !ignoreReplace) return 412
      }
      head = {id, etag: '"rev-' + (++commits) + '"'}
      if (loseReply) throw new Error('lost reply')
      return 200
    }
  }
}

const create = {'If-None-Match': '*'}
const pass = 'vérifié', fail = 'échec', skip = 'non testé'

async function race(store, clients, headers) {
  const replies = await Promise.all(clients.map(id => store.put(id, headers)))
  const winner = replies.indexOf(200)
  const valid = winner >= 0 && replies.includes(412) && store.read().id === clients[winner]
  return {status: valid ? pass : fail, replies}
}

async function probe(options, clients) {
  const store = pointer(options)
  const creation = await race(store, clients, create)
  const raw = store.read(false).etag
  const visible = store.read().etag
  const result = {
    creation,
    etag: raw ? pass : fail,
    cors: !raw ? skip : raw === visible ? pass : fail,
    replacement: {status: skip, replies: []},
    recovery: skip
  }
  if (!visible) return result

  // Independent probe even when the first race detected a faulty provider.
  const updates = clients.map(id => id + '-next')
  result.replacement = await race(store, updates, {'If-Match': visible})
  const current = store.read().etag
  if (!current || current === visible) result.etag = fail
  if ([creation.status, result.replacement.status, result.etag, result.cors].includes(fail)) return result

  const before = store.commits
  await assert.rejects(store.put('publication-3', {'If-Match': current}, true), /lost reply/)
  const confirmed = store.read()
  result.recovery = confirmed.id === 'publication-3' && confirmed.etag &&
    confirmed.etag !== current && store.commits === before + 1 ? pass : fail
  return result
}

for (const [name, options, expected] of [
  ['conforme', {}, [pass, pass, pass, pass, pass]],
  ['création ignorée', {ignoreCreate: true}, [fail, pass, pass, pass, skip]],
  ['remplacement ignoré', {ignoreReplace: true}, [pass, fail, pass, pass, skip]],
  ['deux préconditions ignorées', {ignoreCreate: true, ignoreReplace: true}, [fail, fail, pass, pass, skip]],
  ['ETag masqué', {hideETag: true}, [pass, skip, pass, fail, skip]],
  ['ETag absent', {missingETag: true}, [pass, skip, fail, skip, skip]]
]) {
  test('pointeur simulé — ' + name, async t => {
    for (const clients of [['A', 'B'], ['B', 'A']]) {
      const result = await probe(options, clients)
      const {creation, replacement, etag, cors, recovery} = result
      assert.deepEqual([creation.status, replacement.status, etag, cors, recovery], expected)
      for (const attempt of [creation, replacement]) {
        if (attempt.status === fail) assert.deepEqual(attempt.replies, [200, 200])
      }
      t.diagnostic(JSON.stringify({simulation: name, clients, ...result}))
    }
  })
}
