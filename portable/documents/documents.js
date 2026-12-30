// Pilote personnel isolé. Seule une tête confirmée désigne la version courante.
import {randomId} from '../crypto.js'
import {documentObjects} from './document-objects.js'
import {documentHeads} from './document-heads.js'

function identifier(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
    throw new TypeError('Identifiant documentaire invalide')
}

function snapshot(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Octets requis')
  return new Uint8Array(bytes)
}

export function openDocuments({key,space,store}) {
  if (!(key instanceof CryptoKey) || key.algorithm.name !== 'AES-GCM' ||
      !key.usages.includes('encrypt') || !key.usages.includes('decrypt'))
    throw new TypeError('Clé documentaire invalide')
  if (typeof space !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(space))
    throw new TypeError('Espace documentaire invalide')

  let objects, heads
  function guard() {
    if (!key) throw new Error('Documents verrouillés')
    if (store?.simulated !== true || store.qualified !== true)
      throw new Error('Stockage simulé qualifié requis')
  }
  guard()
  objects = documentObjects({key,space,store,guard})
  heads = documentHeads({key,space,store,guard,objects})

  async function read(id,revision) {
    guard()
    identifier(id)
    let head
    if (revision === undefined) {
      head = await heads.get(id)
      guard()
      if (!head) throw new Error('Document introuvable')
      revision = head.revision
    }
    identifier(revision)
    const doc = await objects.read(id,revision)
    guard()
    if (head && head.deleted !== doc.deleted) throw new Error('Tête incohérente')
    return doc
  }

  async function publish(id,parent,{name,folder,format,bytes},deleted=false) {
    guard()
    const revision = randomId()
    await objects.write({id,revision,parent,name,folder,format,bytes,deleted})
    guard()
    const {status,head} = await heads.publish({id,revision,parent,deleted})
    guard()
    return {status,id,revision,head}
  }

  async function create({name,folder='',format,bytes}) {
    guard()
    return publish(randomId(),null,{name,folder,format,bytes:snapshot(bytes)})
  }

  async function update(id,parent,changes) {
    guard()
    identifier(parent)
    const patch = {...changes}
    if (!Object.keys(patch).length ||
        Object.keys(patch).some(k => !['name','folder','format','bytes'].includes(k)))
      throw new TypeError('Modification documentaire invalide')
    if (Object.hasOwn(patch,'bytes')) patch.bytes = snapshot(patch.bytes)
    const base = await read(id,parent)
    if (base.deleted) throw new Error('Restauration explicite requise')
    return publish(id,parent,{...base,...patch})
  }

  async function remove(id,parent) {
    guard()
    identifier(parent)
    const base = await read(id,parent)
    if (base.deleted) throw new Error('Document déjà supprimé')
    return publish(id,parent,{...base,bytes:new Uint8Array()},true)
  }

  async function restore(id,parent,revision) {
    guard()
    identifier(parent)
    identifier(revision)
    const source = await read(id,revision)
    if (source.deleted) throw new Error('Révision supprimée')
    return publish(id,parent,source)
  }

  async function history(id) {
    guard()
    identifier(id)
    const head = await heads.get(id)
    guard()
    const revisions = new Set()
    let revision = head?.revision ?? null
    while (revision !== null) {
      if (revisions.has(revision)) throw new Error('Historique cyclique')
      revisions.add(revision)
      const doc = await read(id,revision)
      guard()
      revision = doc.parent
      if (revision !== null) identifier(revision)
    }
    return [...revisions]
  }

  // Recover complete unpublished revisions after losing the local conflict receipt.
  // An interrupted write may also leave a complete manifest without a pointer.
  async function unpublished(id) {
    guard()
    identifier(id)
    const prefix = 'documents/v1/'+space+'/'+id+'/revisions/'
    const cursors = new Set(), revisions = new Set()
    let cursor = null
    do {
      guard()
      if (cursors.has(cursor)) throw new Error('Pagination cyclique')
      cursors.add(cursor)
      const {keys,next} = await store.list(prefix,cursor)
      guard()
      if (!Array.isArray(keys) || (next !== null && (typeof next !== 'string' || !next)))
        throw new Error('Inventaire incomplet')
      for (const path of keys) {
        if (!path.startsWith(prefix)) throw new Error('Chemin documentaire invalide')
        const revision = path.slice(prefix.length)
        identifier(revision)
        revisions.add(revision)
      }
      cursor = next
    } while (cursor !== null)
    for (const revision of await history(id)) revisions.delete(revision)
    guard()
    for (const revision of revisions) await read(id,revision)
    guard()
    return [...revisions]
  }

  async function list() {
    guard()
    const result = await heads.list()
    guard()
    return result
  }

  async function exportBytes(id,revision) {
    const doc = await read(id,revision)
    guard()
    if (doc.deleted) throw new Error('Révision supprimée')
    return snapshot(doc.bytes)
  }

  function lock() {
    objects = heads = key = store = null
  }
  return {create,update,remove,restore,read,list,history,unpublished,exportBytes,lock}
}
