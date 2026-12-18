import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { encodeKit, decodeKit } from '../account-codec.js'

const random = () => randomBytes(24).toString('hex')
const phrase = random()
const config = {
  url: 'https://bucket.example.invalid', region: 'eu-west-1',
  username: 'Compte éphémère', accessKey: random(), secretKey: random()
}
const unsafe = ['http://bucket.example.invalid', 'https://user@bucket.example.invalid',
  config.url + ':443', config.url + '/path', config.url + '?query', config.url + '#fragment']

test('Kit strict, sans secret supplémentaire ni réutilisation des clés', async () => {
  let accessed = false
  for (const invalid of [null, Object.create(config), { ...config, password: random() },
    { ...config, recovery: random() }, { ...config, [Symbol()]: 'extra' },
    { ...config, username: 'a\u202eb' }, { ...config, secretKey: '' },
    { ...config, get accessKey() { accessed = true; return config.accessKey } },
    Object.defineProperty({ ...config }, 'region', { enumerable: false })]) {
    await assert.rejects(encodeKit(invalid, phrase))
  }
  assert.equal(accessed, false)
  for (const bad of ['court', config.accessKey, config.secretKey, ' ' + config.secretKey]) {
    await assert.rejects(encodeKit(config, bad))
  }
  for (const url of unsafe) await assert.rejects(encodeKit({ ...config, url }, phrase))
})

test('Réouverture du kit, origine confirmée et authentification intégrale', async () => {
  const blob = await encodeKit(config, phrase)
  const bytes = Buffer.from(await blob.arrayBuffer())
  for (const value of [...Object.values(config), phrase]) assert.ok(!bytes.includes(value))
  for (const url of [config.url, config.url.toUpperCase() + '/']) {
    const restored = await decodeKit(new Blob([bytes]), phrase, url)
    assert.deepEqual(Object.keys(restored).sort(), Object.keys(config).sort())
    for (const key of Object.keys(config)) assert.ok(restored[key] === config[key], key)
  }
  for (const url of [...unsafe, undefined]) await assert.rejects(decodeKit(blob, phrase, url))
  await assert.rejects(decodeKit(blob, phrase, 'https://other.example.invalid'), /origine confirmée/)
  await assert.rejects(decodeKit(blob, random(), config.url))
  for (const offset of [0, 60, 211, bytes.length - 1]) {
    const changed = Buffer.from(bytes)
    changed[offset] ^= 1
    await assert.rejects(decodeKit(new Blob([changed]), phrase, config.url))
  }
  for (const invalid of [blob.slice(0, -1), new Blob([blob, 'x']), new Blob([new Uint8Array(16385)])]) {
    await assert.rejects(decodeKit(invalid, phrase, config.url))
  }
})

test('Politique limitée au compte et création conditionnelle', async () => {
  const { accountPolicy } = await import('../account-policy.js')
  const id = 'a'.repeat(64)
  const bucket = 'test-bucket'
  const arn = 'arn:aws:s3:::' + bucket
  const prefix = 'guuu-portable-v1/' + id + '/'
  const statements = accountPolicy(bucket, id).Statement
  assert.deepEqual(statements.map(s => s.Action), ['s3:ListBucket', 's3:GetObject', 's3:PutObject'])
  const [list, read, create] = statements
  assert.equal(list.Resource, arn)
  const paths = ['account.key', 'journal/*', 'restore.claim', 'data/*']
  assert.deepEqual(list.Condition.StringLike['s3:prefix'], paths.map(path => prefix + path))
  assert.deepEqual(read.Resource, [...paths, 'probe/*', 'thumb/*', 'pair/*', 'shares/*/manifest'].map(path => arn + '/' + prefix + path))
  assert.deepEqual(create.Resource, read.Resource)
  assert.deepEqual(create.Condition, { StringEquals: { 's3:if-none-match': '*' } })
  for (const bad of ['test/*', '127.0.0.1', 'a..b']) assert.throws(() => accountPolicy(bad, id))
  for (const bad of ['*', id.slice(1), id.toUpperCase()]) assert.throws(() => accountPolicy(bucket, bad))
})

test('Deux copies du kit en concurrence ne créent qu’un compte sans réactivation',async t=>{
  const {S3}=await import('../s3.js')
  const {open}=await import('../engine.js')
  const {useKit}=await import('../account-kit.js')
  const files=new Map()
  let attempts=0
  t.mock.method(S3.prototype,'list',async prefix=>[...files.keys()].filter(k=>k.startsWith(prefix)))
  t.mock.method(S3.prototype,'get',async path=>files.get(path)?.slice())
  t.mock.method(S3.prototype,'put',async(path,data)=>{
    if(path==='account.key') attempts++
    if(files.has(path)) throw Object.assign(new Error(),{code:'exists'})
    files.set(path,data.slice())
  })
  const blob=await encodeKit(config,phrase)
  const copy=new Blob([blob])
  await assert.rejects(useKit(copy,phrase,config.url,'autre',random(),true),/non confirmé/)
  const configs=await Promise.all([blob,copy].map(file=>decodeKit(file,phrase,config.url)))
  const passwords=[random(),random()]
  const activate=i=>open(configs[i],passwords[i],{kit:true,create:true})
  const results=await Promise.allSettled([activate(0),activate(1)])
  assert.equal(attempts,2)
  const winner=results.findIndex(r=>r.status==='fulfilled')
  assert.ok(winner>=0 && results[1-winner].status==='rejected')
  results[winner].value.lock()
  const saved=files.get('account.key').slice()
  await assert.rejects(activate(1-winner),/existe déjà/)
  assert.ok(saved.every((v,i)=>files.get('account.key')[i]===v))
  const reopened=await open(configs[1-winner],passwords[winner],{kit:true})
  reopened.lock()
  files.delete('account.key')
  files.set('journal/'+random(),new Uint8Array())
  await assert.rejects(activate(winner),/Journal déjà présent/)
  assert.equal(attempts,2)
})

test('Aucune écriture après un listing refusé ou une panne S3',async t=>{
  const {S3,S3Error}=await import('../s3.js')
  const {open}=await import('../engine.js')
  const writes=t.mock.method(S3.prototype,'put',async()=>{})
  t.mock.method(S3.prototype,'get',async()=>null)
  let failure
  t.mock.method(S3.prototype,'list',async()=>{throw failure})
  for(const status of [403,0]){
    failure=Object.assign(new S3Error('indisponible'),{status})
    for(const options of [{},{recover:true},{create:true},{create:true,kit:true},{create:true,version:2}]){
      await assert.rejects(open(config,random(),options),error=>error===failure)
      assert.equal(writes.mock.callCount(),0)
    }
  }
})
