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
  // A delayed sync changes the resume position but cannot backdate the last reading.
  emit(4, 'resume', { target: b, value: 0, at: 120 })
  emit(2, 'resume', { target: c, value: 5 })
  const state = project(events)
  assert.deepEqual(project([...events].reverse()), state)
  assert.deepEqual(state.playlists, [{ name: 'Films', ids: [b] }])
  assert.deepEqual(state.preferences, { theme: 'dark', audio: 'fr', subtitle: 'en' })
  assert.deepEqual(state.history, [{ id: b, at: 300 }, { id: a, at: 200 }])
  assert.deepEqual(state.entries.map(e => [e.thumbnail, e.resume]), [[true, 2.5], [false, 0], [false, 5]])
  for (const bad of [{ at: -1 }, { op: 'preference', key: 'theme', value: 'red' },
    { op: 'playlist', name: '..', value: true }]) {
    assert.throws(() => project([...events.slice(0, -1), { ...events.at(-1), ...bad }]))
  }
})

test('SRT et WebVTT en texte brut, refus des directives et limites UTF-8', async () => {
  const { parseSubtitles: parse } = await import('../subtitles.js')
  const timing = '00:01.250 --> 00:03.500\n'
  const cue = timing + 'Été'
  assert.deepEqual(parse('\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\n<i>Été</i>\r\nici'),
    [{ start: 1.25, end: 3.5, text: 'Été\nici' }])
  assert.deepEqual(parse('WEBVTT\n\nintro\n' + cue), parse(cue))
  assert.equal(parse(timing + '<img src=x onerror=alert(1)>texte')[0].text, 'texte')
  const many = Array(10000).fill(cue).join('\n\n')
  assert.equal(parse(many).length, 10000)
  assert.equal(parse(timing + 'a'.repeat(4096))[0].text.length, 4096)
  for (const invalid of ['', 'WEBVTT', 'STYLE\n' + cue, 'NOTE\n' + cue, 'REGION\n' + cue,
    '00:02.000 --> 00:01.000\nx', '00:60.000 --> 01:01.000\nx',
    '00:01.000 --> 00:02.000 align:end\nx', cue + '\0', cue + ' --> x',
    timing + '<script></script>', timing + 'a'.repeat(4097), timing + 'x\n'.repeat(17),
    many + '\n\n' + cue, 'WEBVTT ' + 'é'.repeat(1024 ** 2) + '\n\n' + cue]) {
    assert.throws(() => parse(invalid))
  }
})

test('Pistes voisines par nom complet, langue et dossier', async () => {
  const { siblings } = await import('../subtitles.js')
  const video = { id: 'v', name: 'Film.1.mkv', parent: 'p' }
  const base = { id: 'a', name: 'film.1.SRT', parent: 'p' }
  const fr = { ...base, id: 'b', name: 'FILM.1.fr_CA.vtt' }
  assert.deepEqual(siblings(video, [base, fr, { ...base, parent: 'q' }, { ...base, folder: true },
    { ...base, id: 'v' }, { ...base, name: 'Film.10.srt' }, { ...base, name: 'Film.1.fr.srt.js' }]),
  [{ entry: base, language: '' }, { entry: fr, language: 'fr-ca' }])
})

test('Mesures audio et vidéo validées avant projection du journal', async () => {
  const { validMedia } = await import('../metadata.js')
  const { projection } = await import('../engine.js')
  const audio = { duration: 0.25, width: 0, height: 0 }
  const video = { duration: 604800, width: 16384, height: 16384 }
  const add = { v: 1, id: '1'.repeat(64), clock: 1, op: 'add', parent: '', name: 'film',
    folder: false, modified: 123, size: 12, type: 'video/webm', secret: randomId() }
  const update = { v: 1, id: '2'.repeat(64), clock: 2, op: 'media', target: add.id, value: audio }
  const last = { ...update, id: '3'.repeat(64), value: video }
  assert.equal(projection([add])[0].media, undefined)
  assert.deepEqual(projection([{ ...add, media: audio }])[0].media, audio)
  assert.deepEqual(projection([last, add, update])[0].media, video)
  const folder = { ...add, folder: true, type: '', size: 0, secret: '' }
  assert.throws(() => projection([{ ...folder, media: audio }]))
  assert.throws(() => projection([folder, update]))
  for (const patch of [{ duration: 0 }, { duration: Infinity }, { duration: 604801 },
    { width: 0 }, { height: -1 }, { width: 1.5 }, { height: 16385 }, { url: 'x' }]) {
    const value = { ...video, ...patch }
    assert.equal(validMedia(value), false)
    assert.throws(() => projection([{ ...add, media: value }]))
    assert.throws(() => projection([add, { ...update, value }]))
  }
})

const coordinates = { label: 'Cinéma', url: 'https://films.example.invalid', region: 'eu-west-1', username: 'Été' }

test('Profil strict sans champs secrets, accesseurs ou caractères de contrôle', async () => {
  const { profile } = await import('../profiles.js')
  const raw = { label: ' Cine\u0301ma ', url: 'HTTPS://FILMS.EXAMPLE.INVALID/', region: ' EU-WEST-1 ', username: ' E\u0301te\u0301 ' }
  assert.deepEqual(profile(raw), coordinates)
  assert.deepEqual(profile(Object.assign(Object.create(null), raw)), coordinates)
  let accessed = false
  const accessor = { ...raw, get label() { accessed = true; return 'x' } }
  for (const bad of [null, [], accessor, Object.create(raw), Object.assign(Object.create({ extra: 1 }), raw),
    Object.defineProperty({ ...raw }, 'label', { enumerable: false }), { ...raw, [Symbol()]: 1 }]) {
    assert.throws(() => profile(bad))
  }
  assert.equal(accessed, false)
  for (const key of ['accessKey', 'secretKey', 'password', 'recovery', 'id']) {
    assert.throws(() => profile({ ...raw, [key]: 'x' }))
  }
  for (const patch of [{ label: ' ' }, { label: 'x'.repeat(81) }, { label: 'a\u202eb' },
    { username: 'x'.repeat(257) }, { username: '\nnom' }, { username: 1 }, { username: '\ud800' },
    { region: '' }, { region: 'a b' }, { region: 'a'.repeat(64) }, { url: 'http://a.b.invalid' },
    { url: 'https://a.b.invalid/p' }, { url: 'https://u@a.b.invalid' }, { url: 'https://a.b.invalid?q' }]) {
    assert.throws(() => profile({ ...raw, ...patch }))
  }
})

test('Profils du journal par compte, suppression et réajout convergents', async () => {
  const { accountId, project } = await import('../engine.js')
  const second = { ...coordinates, username: 'Autre', label: 'Archives' }
  const a = await accountId(coordinates), b = await accountId(second)
  assert.notEqual(a, b)
  const event = (id, clock, target, value) => ({ v: 1, id: id.repeat(64), clock, op: 'profile', target, value })
  const events = [event('1', 1, a, coordinates), event('2', 1, b, second),
    event('3', 2, a, { ...coordinates, label: 'Renommé' }), event('4', 2, a, null)]
  for (const order of [events, [...events].reverse()]) {
    assert.deepEqual(project(order).profiles, [{ id: b, ...second }])
    const restored = event('0', 3, a, coordinates)
    assert.deepEqual(project([restored, ...order]).profiles, [{ id: b, ...second }, { id: a, ...coordinates }])
  }
  for (const bad of [event('5', 3, 'x', null), event('6', 3, a, { ...coordinates, password: 'x' })]) {
    assert.throws(() => project([...events, bad]))
  }
})

test('Suggestion S3 locale sur hôte connu et bucket compatible TLS', async t => {
  const { suggestBucketHost, normalize } = await import('../s3.js')
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Réseau interdit'))
  for (const [host,region,provider='Amazon S3'] of [
    ['s3.amazonaws.com','us-east-1'], ['s3.eu-west-3.amazonaws.com','eu-west-3'],
    ['s3.cn-north-1.amazonaws.com.cn','cn-north-1'], ['s3.cn-northwest-1.amazonaws.com.cn','cn-northwest-1'],
    ['s3.par-1.idrivee2.com','eu-west-4','IDrive e2'], ['s3.eu-west-4.idrivee2.com','eu-west-4','IDrive e2']
  ]) {
    for (const value of [host+'/abc', ' HTTPS://'+host.toUpperCase()+'/abc/ ']) {
      const url = 'https://abc.'+host
      assert.deepEqual(suggestBucketHost(value), {url,region,provider})
      assert.equal(normalize({url,username:'test',accessKey:'demo',secretKey:'demo'}).region,region)
    }
  }
  const base = 's3.amazonaws.com/'
  for (const value of [null, {}, 42, 'http://'+base+'abc', 'https://user@'+base+'abc',
    'bucket.'+base+'abc', 's3.amazonaws.com.evil.invalid/abc','s3.amazonaws.com:443/abc',
    's3.eu-test-1.amazonaws.com/abc','s3.unknown.idrivee2.com/abc','s3.cn-north-1.amazonaws.com/abc',
    's3.eu-west-1.amazonaws.com.cn/abc','s3.amazonaws.com', ...[
      '', 'ab', 'a'.repeat(64), 'ABC', '-abc', 'abc-', 'abc.def', '127.0.0.1', 'abc?redirect=evil',
      'abc#x', 'abc//', 'abc/x', 'abc/../def', '%2e%2e/abc', 'a%62c', 'abc\\def', 'abc\n', 'xn--abc',
      'sthree-abc','amzn-s3-demo-abc','abc-s3alias','abc--ol-s3','abc--x-s3','abc--table-s3'
    ].map(bucket => base+bucket)]) assert.equal(suggestBucketHost(value), null)
  assert.equal(fetch.mock.callCount(),0)
})
