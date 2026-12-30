import {decodeRich} from './rich.js'
import {createKeys, unlockKeys, seal, unseal, randomId} from '../crypto.js'
import {openDocuments} from './documents.js'
import {documentObjects} from './document-objects.js'
import {documentHeads} from './document-heads.js'

// Independent in-memory format. 184-byte key envelope, then authenticated
// length-prefixed JSON inventory and concatenated payloads. No drafts or keys
// from the source profile. Limit the complete file to 128 MiB and 4096 revisions.
const scope = 'GUUU-document-archive-v1'
const limit = 128 * 1024 * 1024
const maxVersions = 4096
const valid = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
function check(ok) {
  if (!ok) throw Error('Archive documentaire invalide, incomplète ou trop volumineuse')
}

function validateRich(item,bytes) {
  check(['txt','md','rich'].includes(item.format))
  if (item.format !== 'rich') return
  check(typeof item.name === 'string' && item.name.toLowerCase().endsWith('.guuu.json'))
  if (!item.deleted) decodeRich(bytes)
}

// Every branch must reach the unique original without cycles or missing parents.
function validate({v, heads, versions}, size) {
  check(v === 1 && Array.isArray(versions) && versions.length <= maxVersions)
  check(Array.isArray(heads) && heads.length <= versions.length)
  const docs = new Map()
  for (const item of versions) {
    const {id,revision,parent,length} = item
    check(valid(id) && valid(revision) && (parent === null || valid(parent)))
    check(Number.isSafeInteger(length) && length >= 0 && length <= 64*1024*1024)
    check(typeof item.deleted === 'boolean' && (!item.deleted || !length))
    size -= length
    if (!docs.has(id)) docs.set(id, new Map())
    check(!docs.get(id).has(revision))
    docs.get(id).set(revision,item)
  }
  check(size === 0)
  for (const items of docs.values()) {
    check([...items.values()].filter(x => x.parent === null).length === 1)
    const done = new Set()
    for (const revision of items.keys()) {
      const path = new Set()
      let r = revision
      while (r !== null && !done.has(r)) {
        check(items.has(r) && !path.has(r))
        path.add(r)
        r = items.get(r).parent
      }
      for (const entry of path) done.add(entry)
    }
  }
  check(heads.length === docs.size)
  const published = new Set()
  return heads.map(({id,revision,generation,deleted}) => {
    const items = docs.get(id)
    check(!published.has(id) && items?.has(revision) && items.get(revision).deleted === deleted)
    published.add(id)
    const chain = []
    for (let r = revision; r !== null; r = items.get(r).parent) chain.push(items.get(r))
    check(chain.length === generation)
    return chain.reverse()
  })
}

export async function packArchive(local,password) {
  const rows = await local.snapshot()
  const map = new Map(rows), seen = new Set()
  check(map.size === rows.length && map.size <= maxVersions * 18)
  const store = {
    simulated:true, qualified:true,
    get(path) { seen.add(path); return map.get(path) ?? null },
    list(prefix) { return {keys:[...map.keys()].filter(p => p.startsWith(prefix)),next:null} }
  }
  const session = openDocuments({key:local.key,space:local.space,store})
  const parts = [], versions = []
  let size = 0, plain
  try {
    const heads = (await session.list()).map(({id,revision,deleted,generation}) =>
      ({id,revision,deleted,generation}))
    const prefix = 'documents/v1/' + local.space + '/'
    for (const path of map.keys()) {
      check(path.startsWith(prefix))
      const match = /^([a-f0-9]{64})\/revisions\/([a-f0-9]{64})$/.exec(path.slice(prefix.length))
      if (!match) continue
      check(versions.length < maxVersions)
      const {bytes,...meta} = await session.read(match[1],match[2])
      parts.push(bytes)
      validateRich(meta,bytes)
      versions.push({...meta,length:bytes.length})
      size += bytes.length
      check(size <= limit)
    }
    check([...map.keys()].every(p => seen.has(p)))
    const index = {v:1,heads,versions}
    validate(index,size)
    const json = new TextEncoder().encode(JSON.stringify(index))
    check(json.length <= 8*1024*1024 && 184 + 29 + 4 + json.length + size <= limit)
    plain = new Uint8Array(4 + json.length + size)
    new DataView(plain.buffer).setUint32(0,json.length)
    plain.set(json,4)
    let offset = 4 + json.length
    for (const part of parts) {
      plain.set(part,offset)
      offset += part.length
      part.fill(0)
    }
    const {key,envelope} = await createKeys(password,scope)
    const cipher = await seal(key,plain,scope)
    const result = new Uint8Array(envelope.length + cipher.length)
    result.set(envelope)
    result.set(cipher,envelope.length)
    check(local.key)
    return result
  } finally {
    session.lock()
    plain?.fill(0)
    for (const part of parts) part.fill(0)
  }
}

export async function restoreArchive(local,password,bytes) {
  check(bytes instanceof Uint8Array && bytes.length >= 217 && bytes.length <= limit)
  const file = new Uint8Array(bytes)
  const key = await unlockKeys(file.subarray(0,184),password,scope)
  const plain = await unseal(key,file.subarray(184),scope)
  try {
    const length = new DataView(plain.buffer).getUint32(0)
    let offset = 4 + length
    check(length <= 8*1024*1024 && offset <= plain.length)
    const index = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain.subarray(4,offset)))
    const chains = validate(index,plain.length - offset)
    const rows = new Map()
    const store = {
      get(path) { return rows.get(path) ?? null },
      put(path,bytes,condition) {
        check(condition.create ? !rows.has(path) : rows.get(path)?.etag === condition.match)
        const etag = randomId()
        rows.set(path,{bytes,etag})
        return {etag}
      }
    }
    const options = {key:local.key,space:local.space,store,guard() { check(local.key) }}
    const objects = documentObjects(options)
    const heads = documentHeads({...options,objects})
    for (const item of index.versions) {
      const payload = plain.subarray(offset,offset+item.length)
      validateRich(item,payload)
      await objects.write({...item,bytes:payload})
      offset += item.length
    }
    for (const chain of chains) {
      for (const item of chain) check((await heads.publish(item)).status === 'published')
    }
    // install checks emptiness inside the same transaction as insertion.
    await local.install([...rows])
    return chains.length
  } finally {
    plain.fill(0)
  }
}
