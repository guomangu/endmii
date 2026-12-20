// Export en clair, un bloc déchiffré à la fois. Un pont Android peut fournir
// les mêmes handles (getDirectoryHandle, getFileHandle, isSameEntry, getFile,
// createWritable avec keepExistingData et seek). Aucun chemin absolu transmis.
const PART = 4 * 1024 ** 2
const pending = new WeakMap()

export class ExportError extends Error {
  constructor(code) {
    super({
      limit: 'Archive trop volumineuse. Limitez la sélection à 128 Mio et 10 000 éléments ou choisissez un dossier local.',
      invalid: 'Nom, arborescence ou taille incompatible avec cet export.',
      exists: 'Un fichier existe déjà ou a changé. Choisissez un autre dossier.',
      quota: 'Espace disque insuffisant pour poursuivre l’export. Libérez de l’espace puis reprenez.',
      io: 'Export interrompu. Vérifiez la connexion, les droits et l’espace libre.'
    }[code])
    this.name = 'ExportError'
    this.code = code
  }
}

function check(ok, code = 'invalid') {
  if (!ok) throw new ExportError(code)
}

export function plan(entries, selection) {
  const byId = new Map(), children = new Map(), selected = new Set()
  for (const item of entries) {
    check(item.id && !byId.has(item.id))
    byId.set(item.id, item)
    if (!children.has(item.parent)) children.set(item.parent, [])
    children.get(item.parent).push(item)
  }
  for (const item of selection) {
    check(byId.has(item.id))
    selected.add(item.id)
  }
  const roots = [...selected].filter(id => {
    let parent = byId.get(id).parent, depth = 0, nested = false
    while (parent) {
      check(++depth <= 64 && byId.get(parent)?.folder)
      if (selected.has(parent)) nested = true
      parent = byId.get(parent).parent
    }
    return !nested
  }).map(id => byId.get(id))
  const multiParent = new Set(roots.map(r => r.parent)).size > 1
  const safeCheckName = name => {
    check(typeof name === 'string' && name.trim() && !/[<>:"/\\|?*\x00-\x1f\x7f]|[. ]$/u.test(name)
      && !/^\.guuu-.*\.resume$/i.test(name)
      && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
      && new TextEncoder().encode(name).length <= 255)
  }
  let total = 0
  function visit(items, depth) {
    check(depth <= 64)
    const names = new Set()
    return items.map(item => {
      const { name, folder, size } = item
      safeCheckName(name)
      const key = name.normalize('NFC').toLowerCase()
      check(!names.has(key), 'exists')
      names.add(key)
      if (folder) return { item, nested: visit(children.get(item.id) || [], depth + 1) }
      check(Number.isSafeInteger(size) && size >= 0 && size <= 2 * 1024 ** 4)
      total += size
      check(Number.isSafeInteger(total))
      return { item }
    })
  }
  if (!multiParent) {
    const tree = visit(roots, 0)
    return { tree, total }
  }
  // Audit C1/C2: preserve relative parent folder hierarchy for multi-parent selections
  // so homonyms from distinct folders never collide.
  const rootMap = new Map()
  const addChain = item => {
    const chain = []
    for (let p = item.parent; p; p = byId.get(p).parent) chain.unshift(byId.get(p))
    let container = rootMap, depth = 0
    for (const folder of chain) {
      check(++depth <= 64)
      safeCheckName(folder.name)
      let node = container.get(folder.id)
      if (!node) {
        node = { item: folder, childMap: new Map() }
        container.set(folder.id, node)
      }
      container = node.childMap
    }
    const leaf = item.folder
      ? { item, nested: visit(children.get(item.id) || [], depth + 1) }
      : (() => {
          safeCheckName(item.name)
          check(Number.isSafeInteger(item.size) && item.size >= 0 && item.size <= 2 * 1024 ** 4)
          total += item.size
          check(Number.isSafeInteger(total))
          return { item }
        })()
    container.set(item.id, leaf)
  }
  for (const r of roots) addChain(r)
  const materialize = map => {
    const names = new Set()
    const out = []
    for (const node of map.values()) {
      const key = node.item.name.normalize('NFC').toLowerCase()
      check(!names.has(key), 'exists')
      names.add(key)
      if (node.childMap) out.push({ item: node.item, nested: materialize(node.childMap) })
      else out.push(node)
    }
    return out
  }
  return { tree: materialize(rootMap), total }
}

// Empreinte chaînée de blocs de taille fixe. La reprise relit le préfixe
// local, sans redemander les blocs déjà authentifiés au fournisseur.
async function fingerprint(previous, bytes) {
  const pair = new Uint8Array(64)
  pair.set(previous)
  pair.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), 32)
  return new Uint8Array(await crypto.subtle.digest('SHA-256', pair))
}

// Le marqueur accompagne le fichier, même si le serveur localhost change
// de port. L’empreinte du contenu est chiffrée avec la clé du compte.
// Le contrôle porte sur le fichier FERMÉ : un crash avant close() peut
// perdre les derniers blocs non publiés. Pas de recopie périodique du
// préfixe (keepExistingData recopierait plusieurs Tio à chaque étape).
async function markerFor(session, dir, item) {
  if (!session.sealExport || !session.unsealExport) return null
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.id))
  const name = '.guuu-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('') + '.resume'
  let marker, previous
  try {
    marker = await dir.getFileHandle(name)
    const file = await marker.getFile()
    check(file.size > 0 && file.size <= 65536, 'exists')
    previous = await file.text()
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error
  }
  let value
  if(previous) {
    try {
      value = await session.unsealExport(item.id, previous)
      check(value.name === item.name && value.size === item.size)
      for (const step of [value,value.prior].filter(Boolean)) {
        check(Array.isArray(step.hash) && step.hash.length === 32 &&
          step.hash.every(n=>Number.isInteger(n) && n>=0 && n<=255))
        check(Number.isSafeInteger(step.offset) && step.offset>=0 && step.offset<=item.size &&
          (step.complete ? step.offset===item.size : step.offset%PART===0))
      }
      check(!value.prior || value.prior.offset <= value.offset)
      await dir.authorize?.(item.name,name,value.offset,value.prior?.offset ?? 0,value.prior?.reserved)
    } catch { throw new ExportError('exists') }
  }
  async function unchanged() {
    const file = await marker.getFile()
    check(file.size <= 65536 && await file.text() === previous, 'exists')
  }
  return {
    async read(handle) {
      if (!previous) return null
      try {
        // Le marqueur contient les deux états possibles pendant le close
        // atomique. Un arrêt brutal laisse soit l'ancien, soit le nouveau.
        const match = value.prior && (await handle.getFile()).size !== value.offset ? value.prior : value
        return { ...match, hash: Uint8Array.from(match.hash) }
      } catch { throw new ExportError('exists') }
    },
    async save({ offset, hash, complete, reserved }, prior) {
      const sealed = await session.sealExport(item.id, {
        name: item.name, size: item.size, offset, hash: [...hash], complete, reserved,
        prior: prior && { offset: prior.offset, hash: [...prior.hash], reserved: prior.reserved, complete: false }
      })
      if (marker) await unchanged()
      else {
        marker = await dir.getFileHandle(name, { create: true })
        check((await marker.getFile()).size === 0, 'exists')
      }
      const out = await marker.createWritable({ mode: 'exclusive' })
      try {
        await out.write(sealed)
        await out.close()
        previous = sealed
      } catch (error) {
        await out.abort().catch(() => {})
        throw error
      }
    },
    async remove() {
      await unchanged()
      if (dir.removeMarker) await dir.removeMarker(name,item.name)
      else await dir.removeEntry(name)
    }
  }
}

async function run(session, entries, root, control) {
  const { tree, total } = plan(session.view().entries, entries)
  const saved = pending.get(session) || new Map()
  pending.set(session, saved)
  const completed = []
  let done = 0
  const report = () => control.progress?.(done, total)
  async function wait() {
    control.signal?.throwIfAborted()
    await control.wait?.()
    control.signal?.throwIfAborted()
  }

  async function copy(dir, item) {
    const { id, name, size } = item
    const marker = await markerFor(session, dir, item)
    let record
    let handle, state = saved.get(id)
    try {
      handle = await dir.getFileHandle(name)
      record = await marker?.read(handle)
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error
      check(!await marker?.read(), 'exists')
      handle = await dir.getFileHandle(name, { create: true })
      const reservation = await handle.getFile()
      check(reservation.size === 0, 'exists')
      state = { handle, offset: 0, hash: new Uint8Array(32), complete: false,
        reserved: reservation.lastModified }
      saved.set(id, state)
      await marker?.save(state)
    }
    if (record) state = { ...record, handle }
    check(state && (handle === state.handle || await handle.isSameEntry?.(state.handle)), 'exists')
    let file = await handle.getFile()
    check(file.size === state.offset && file.size <= size, 'exists')
    if (!state.complete && !file.size) check(file.lastModified === state.reserved, 'exists')
    let hash = new Uint8Array(32)
    for (let i = 0; i < file.size; i += PART) {
      await wait()
      hash = await fingerprint(hash, await file.slice(i, i + PART).arrayBuffer())
    }
    check(hash.every((value, i) => value === state.hash[i]), 'exists')
    let offset = state.offset
    done += offset
    report()
    if (state.complete) return marker
    await wait()
    async function unchanged() {
      const latest = await handle.getFile()
      check(latest.size === file.size && latest.lastModified === file.lastModified, 'exists')
    }
    await unchanged()
    const begin = () => handle.createWritable({ keepExistingData: offset > 0, mode: 'exclusive' })
    let writer = await begin()
    async function publish(complete) {
      const next = { offset, hash, complete }
      try {
        check(!session.locked, 'io')
        await unchanged()
        check(!session.locked, 'io')
        // Linux appends can tear during close. Seal the two possible offsets
        // before writing, then confirm only after checking the closed file.
        if (handle.nonAtomicAppend && marker) {
          await marker.save(next, state)
          await unchanged()
          check(!session.locked, "io")
        }
        await writer.close()
        const closed = await handle.getFile()
        check(closed.size === offset, 'exists')
        await marker?.save(next, state)
        Object.assign(state, next)
      } catch (error) {
        await writer.abort().catch(() => {})
        throw error
      }
    }
    let writing = false
    try {
      await unchanged()
      if (offset) await writer.seek(offset)
      for await (const bytes of session.chunks(id, offset / PART, control)) {
        await wait()
        check(bytes instanceof Uint8Array && bytes.length > 0 &&
          bytes.length === Math.min(PART, size - offset))
        const next = await fingerprint(hash, bytes)
        writing = true
        await writer.write(bytes)
        writing = false
        hash = next
        offset += bytes.length
        done += bytes.length
        report()
        if (offset < size && handle.checkpointBytes && offset-state.offset >= handle.checkpointBytes) {
          // SAF append never copies the published prefix. Browser writable streams
          // retain one transaction to avoid rewriting that prefix every 64 MiB.
          writing = true
          await publish(false)
          writer = null
          await wait()
          file = await handle.getFile()
          check(file.size === offset, 'exists')
          writer = await begin()
          await writer.seek(offset)
          writing = false
        }
        if (offset < size) await wait()
      }
      check(offset === size)
    } catch (error) {
      // Ne publier que les blocs entièrement écrits. Une panne du disque
      // conserve le dernier fichier fermé, jamais une écriture incertaine.
      if (!writing && offset > state.offset && offset < size) {
        await publish(false)
      } else await writer?.abort().catch(() => {})
      throw error
    }
    await publish(true)
    return marker
  }

  const failed = []
  async function visit(dir, nodes) {
    for (const { item, nested } of nodes) {
      await wait()
      if (nested) await visit(await dir.getDirectoryHandle(item.name, { create: true }), nested)
      else {
        try {
          const marker = await copy(dir, item)
          completed.push({ id: item.id, marker })
        } catch (error) {
          // Audit C1: isolate per-file conflicts so independent files still complete;
          // account/storage-wide errors (abort, quota, io) still stop the batch.
          if (error instanceof ExportError && error.code === 'exists') {
            failed.push({ id: item.id, name: item.name, code: error.code })
            continue
          }
          throw error
        }
      }
    }
  }
  report()
  await visit(root, tree)
  control.signal?.throwIfAborted()
  for (const { id, marker } of completed) {
    try { await marker?.remove() }
    catch { control.warning?.('Export confirmé mais un marqueur temporaire n’a pas pu être supprimé.') }
    saved.delete(id)
  }
  const summary = { done, total, exported: completed.length, failed }
  control.reportSummary?.(summary)
  if (failed.length) {
    throw Object.assign(new ExportError('exists'), { summary })
  }
  return { done, total }
}

// Reprendre avec la même session et le même dossier. Aucun descripteur de
// fichier en clair n'est persisté après destruction de la session.
// Web Locks sérialise les onglets GUUU. File System Access ne fournit pas
// de création exclusive contre les logiciels externes : réserver le dossier.
export async function exportFiles(session, entries, root, control = {}) {
  try {
    const start = () => run(session, entries, root, control)
    return await (globalThis.navigator?.locks
      ? navigator.locks.request('guuu-export-files', { signal: control.signal }, start)
      : start())
  } catch (error) {
    control.signal?.throwIfAborted()
    if (error instanceof ExportError || error.name === 'AbortError') throw error
    if (error.name === 'QuotaExceededError') throw new ExportError('quota')
    throw new ExportError(['TypeMismatchError','InvalidModificationError'].includes(error.name) ? 'exists' : 'io')
  }
}
