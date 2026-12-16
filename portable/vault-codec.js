import { createKeys, unlockKeys, seal, unseal, sha256 } from './crypto.js'
import { validateVault } from './vault-manifest.js'

const page = 1024 ** 2, part = 4 * page, maximum = 128 * page
const encoder = new TextEncoder()
const json = value => encoder.encode(JSON.stringify(value))
const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes))
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const journal = async name => 'journal/' + await sha256('GUUUV2/' + name)
const equal = (a,b) => a?.length === b.length && b.every((v,i) => a[i] === v)

function check(ok) {
  if (!ok) throw new Error('Archive incomplète, incompatible ou modifiée.')
}

function layout(manifest) {
  validateVault(manifest)
  const files = new Map()
  for (const entry of manifest.entries) {
    if (entry.folder) continue
    check(hex(entry.id) && !files.has(entry.id) && Number.isSafeInteger(entry.size) &&
      entry.size >= 0 && entry.size <= 2 * 1024 ** 4)
    files.set(entry.id, entry.size)
  }
  return files
}

export function vaultCipher(key,scope) {
  check(hex(scope))
  const aad = (path,digest) => JSON.stringify(['GUUUV2/' + scope,path,digest])
  return {
    encrypt: (path,plain,digest = '') => seal(key,plain,aad(path,digest)),
    decrypt: (path,bytes,digest = '') => unseal(key,bytes,aad(path,digest))
  }
}

async function matches(a,b) {
  return a.length===b.length && (a.length<65536 ? equal(a,b) : await sha256(a)===await sha256(b))
}

async function connection(store, scope, password, writing, signal) {
  check(hex(scope))
  const active = () => signal?.throwIfAborted()
  const domain = 'GUUUV2/' + scope
  const head = await journal('header'), end = await journal('complete')
  active()
  const names = await store.list('journal/')
  check(names.length <= 130 && new Set(names).size === names.length)
  const finished = names.includes(end)
  active()
  let envelope = await store.get('account.key',184)
  if (envelope === null && writing) {
    check(!names.length)
    const created = await createKeys(password,domain)
    active()
    try { await store.put('account.key',created.envelope) }
    catch (error) { if (error.code !== 'exists') throw error }
    envelope = await store.get('account.key',184)
  }
  check(envelope?.length === 184)
  const key = await unlockKeys(envelope,password,domain)
  const cipher = vaultCipher(key,scope)
  async function get(path,size,digest = '') {
    active()
    const bytes = await store.get(path,size+29)
    active()
    check(bytes && bytes.length <= size+29 && (path === head || bytes.length === size+29))
    const plain = await cipher.decrypt(path,bytes,digest)
    active()
    return plain
  }
  async function put(path,plain,digest = '') {
    active()
    if (!finished) {
      if (names.length) {
        const previous = await store.get(path,plain.length+29)
        active()
        if (previous !== null) {
          check(await matches(await cipher.decrypt(path,previous,digest),plain))
          return
        }
      }
      const sealed = await cipher.encrypt(path,plain,digest)
      active()
      try { await store.put(path,sealed); return }
      catch (error) { if (error.code !== 'exists') throw error }
    }
    // A resumed writer must prove equality before skipping any existing part.
    check(await matches(await get(path,plain.length,digest),plain))
  }
  async function pages(size) {
    const paths = []
    for (let i=0; i*page<size; i++) paths.push(await journal('page/'+i))
    const allowed = new Set([head,end,...paths])
    check(names.every(path => allowed.has(path)))
    return paths
  }
  async function confirm() {
    active()
    check(equal(await store.get('account.key',184),envelope))
    active()
  }
  return {active,head,end,finished,get,put,pages,confirm}
}

async function verify(io, report, publishing) {
  const header = await io.get(io.head,512)
  const {version,size,digest} = parse(header)
  check(version === 2 && Number.isSafeInteger(size) && size > 0 && size <= maximum && hex(digest))
  check(equal(header,json({version,size,digest})))
  const pages = await io.pages(size)
  const marker = json({version,digest})
  const complete = async () => check(equal(await io.get(io.end,marker.length,digest),marker))
  if (!publishing || io.finished) await complete()
  const raw = new Uint8Array(size)
  for (const [i,path] of pages.entries()) {
    raw.set(await io.get(path,Math.min(page,size-i*page),digest), i*page)
  }
  check(await sha256(raw) === digest)
  const manifest = parse(raw)
  const files = layout(manifest)
  async function* chunks(id) {
    io.active()
    check(files.has(id))
    const size = files.get(id)
    for (let i=0; i*part<size; i++) {
      yield await io.get('data/'+id+'/'+i,Math.min(part,size-i*part),digest)
    }
  }
  let n = 0
  for (const id of files.keys()) {
    report(`Vérification du fichier ${++n} sur ${files.size}…`)
    for await (const bytes of chunks(id)) check(bytes.length > 0)
  }
  await io.confirm()
  if (publishing && !io.finished) await io.put(io.end,marker,digest)
  await complete()
  return {manifest,chunks}
}

export async function writeVault(store,scope,password,manifest,chunks,report = () => {},signal) {
  signal?.throwIfAborted()
  const raw = json(manifest)
  check(raw.length <= maximum)
  const files = layout(parse(raw))
  const digest = await sha256(raw)
  report('Protection de l’archive…')
  const io = await connection(store,scope,password,true,signal)
  const pages = await io.pages(raw.length)
  await io.put(io.head,json({version:2,size:raw.length,digest}))
  for (const [i,path] of pages.entries()) {
    await io.put(path,raw.subarray(i*page,(i+1)*page),digest)
  }
  let n = 0
  for (const [id,size] of files) {
    io.active()
    report(`Chiffrement du fichier ${++n} sur ${files.size}…`)
    let remaining = size, index = 0
    for await (const bytes of chunks(id)) {
      check(bytes instanceof Uint8Array && remaining > 0 && bytes.length === Math.min(part,remaining))
      remaining -= bytes.length
      await io.put('data/'+id+'/'+index++,bytes,digest)
    }
    check(remaining === 0)
  }
  await verify(io,report,true)
}

export async function readVault(store,scope,password,report = () => {},signal) {
  report('Authentification de l’archive…')
  return verify(await connection(store,scope,password,false,signal),report,false)
}
