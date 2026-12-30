import {seal, unseal} from '../crypto.js'

const validId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
function check(ok) {
  if (!ok) throw new Error('Pointeur documentaire invalide ou publication indéterminée')
}

export function documentHeads({key, space, store, guard, objects}) {
  check(typeof space === 'string' && /^[A-Za-z0-9_-]+$/.test(space))
  const prefix = 'documents/v1/' + space + '/'
  const path = id => prefix + id + '/head'

  async function get(id) {
    check(validId(id))
    guard()
    const entry = await store.get(path(id))
    guard()
    if (entry === null) return null
    const {bytes, etag} = entry
    check(typeof etag === 'string' && etag.trim() && etag !== '*' && bytes.length <= 1024)
    const clear = await unseal(key, bytes, path(id))
    guard()
    const value = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(clear))
    const {revision, deleted, generation} = value
    check(value.id === id && validId(revision) && typeof deleted === 'boolean' &&
      Number.isSafeInteger(generation) && generation > 0)
    return {id, revision, deleted, generation, etag}
  }

  // A later publication may already have advanced the pointer after a lost reply.
  async function contains(head, revision, parent) {
    let current = head?.revision
    const visited = new Set()
    while (current && current !== parent) {
      if (current === revision) return true
      check(!visited.has(current) && visited.size < head.generation)
      visited.add(current)
      guard()
      const version = await objects.read(head.id, current)
      guard()
      check(version.id === head.id && version.revision === current &&
        (version.parent === null || validId(version.parent)))
      current = version.parent
    }
    return false
  }

  async function publish({id, revision, parent, deleted}) {
    check(validId(id) && validId(revision) && (parent === null || validId(parent)) &&
      parent !== revision && typeof deleted === 'boolean')
    guard()
    const version = await objects.read(id, revision)
    guard()
    check(version.id === id && version.revision === revision &&
      version.parent === parent && version.deleted === deleted)
    let head = await get(id)
    guard()
    for (let attempt = 0; attempt < 2; attempt++) {
      if ((head?.revision ?? null) !== parent) {
        const known = await contains(head, revision, parent)
        guard()
        return {status: known ? 'published' : 'conflict', head, created:false}
      }
      const generation = (head?.generation ?? 0) + 1
      check(Number.isSafeInteger(generation))
      const data = new TextEncoder().encode(JSON.stringify({id, revision, deleted, generation}))
      const bytes = await seal(key, data, path(id))
      guard()
      let failure
      try {
        await store.put(path(id), bytes, head ? {match:head.etag} : {create:true})
      } catch (error) {
        failure = error
      }
      guard()
      head = await get(id)
      guard()
      const known = await contains(head, revision, parent)
      guard()
      // A competing import may have published this same immutable revision.
      // Distinguish a refused creation from an acknowledgement lost in transit.
      if (known) return {status:'published', head,
        created:parent===null && ![409,412].includes(failure?.status)}
      if (head && head.revision !== parent) return {status:'conflict', head}
      if (failure?.status === 412) return {status:'conflict', head}
      if (failure?.status !== 409 || (parent && !head)) throw failure ?? new Error('Publication indéterminée')
    }
    throw new Error('Publication indéterminée après deux tentatives')
  }

  async function list() {
    const heads = new Map(), cursors = new Set()
    let cursor = null
    do {
      check(!cursors.has(cursor))
      cursors.add(cursor)
      guard()
      const {keys, next} = await store.list(prefix, cursor)
      guard()
      check(Array.isArray(keys) && (next === null || (typeof next === 'string' && next.length)))
      for (const name of keys) {
        check(name.startsWith(prefix))
        if (!name.endsWith('/head')) continue
        const id = name.slice(prefix.length, -5)
        if (heads.has(id)) continue
        const head = await get(id)
        guard()
        check(head)
        heads.set(id, head)
      }
      cursor = next
    } while (cursor !== null)
    return [...heads.values()]
  }

  return {get, publish, list}
}
