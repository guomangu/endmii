import {signMessage,verifyMessage,signSnapshot,verifySnapshot,base64,decode64} from './web-signatures.mjs'
import * as Y from 'yjs'
import {seal,unseal,randomId,sha256} from '../../portable/crypto.js'

function check(ok) {
  if (!ok) throw new Error('Message collaboratif invalide')
}
const positive = n => Number.isSafeInteger(n) && n > 0
const label = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v)
function context({org,space,doc,device,epoch,generation,channel,operation,v}) {
  return JSON.stringify(['team',org,space,doc,device,epoch,generation,channel,operation,v])
}

function snapshotContext({org,space,doc,device,epoch,generation,channel,frontier,v}) {
  return JSON.stringify(['team-snapshot',org,space,doc,device,epoch,generation,channel,frontier,v])
}
function sameBytes(a,b) {
  return a.length===b.length && a.every((byte,i)=>byte===b[i])
}

function provenance(name,format,revision,text) {
  check(typeof name==='string' && name.length<=1024 && name.trim() && name.isWellFormed() && !name.includes('\0'))
  check((format==='txt' || format==='md') && typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision))
  check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !text.includes('\0'))
}

// v2 is a complete, standalone initial string. Re-encoding that string with
// the same client ID rejects hidden metadata, dependencies and trailing bytes.
function initialUpdate(text,clientID) {
  const doc=new Y.Doc()
  try {
    if(clientID!==undefined) doc.clientID=clientID
    if(text) doc.getText('text').insert(0,text)
    return Y.encodeStateAsUpdate(doc)
  } finally { doc.destroy() }
}

function openInitial(bytes) {
  const plain=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  const {update,name,format,revision}=JSON.parse(plain)
  check(typeof update==='string' && update.length<=260000 &&
    plain===JSON.stringify({update,name,format,revision}))
  const content=decode64(update)
  const {structs,ds}=Y.decodeUpdate(content)
  check(!ds.clients.size && structs.length<=1)
  const [item]=structs
  check(!item || item.content instanceof Y.ContentString)
  const text=item ? item.content.str : ''
  provenance(name,format,revision,text)
  check(sameBytes(content,initialUpdate(text,item?.id.client)))
  return content
}

// Un journal par appareil et document. Par défaut sa durée de vie est celle
// de la session. Un Map réutilisé permet de rejouer les enveloppes au sync.
export function teamClient({org,space,doc,device,epoch=1,generation=1,token,keys,privateKey,authors,request,role,proof,outbox=new Map(),canReceive=()=>true,onReceive}) {
  const channel = 'text'
  const trusted = new Map(authors)
  const ring = new Map(keys)
  check([org,space,doc,device].every(label) && positive(epoch) && positive(generation) && ring.has(epoch))
  const scope = {org,space,doc,generation,channel}
  let state = new Y.Doc(), after = 0, tail = Promise.resolve()
  // Mirror verified updates instead of serializing the entire document for
  // each keystroke. A failed staging attempt invalidates only the mirror.
  let trial = new Y.Doc()
  function receive(update) {
    active()
    Y.applyUpdate(state,update)
    if (trial) Y.applyUpdate(trial,update)
  }
  let seen = new Set(), snapshotVerifiedLocally=false, initialization
  function active() {
    if (!state) throw new Error('Client fermé')
  }
  function serialize(fn) {
    const task = tail.then(() => { active(); return fn() })
    tail = task.catch(() => {})
    return task
  }

  async function decrypt(message) {
    check(Object.entries(scope).every(([k,v]) => message[k] === v))
    check((message.v===1 || (message.v===2 && message.seq===1)) && label(message.device) && positive(message.epoch) &&
      message.epoch <= epoch && ring.has(message.epoch) &&
      typeof message.operation === 'string' && /^[a-f0-9]{64}$/.test(message.operation))
    check(typeof message.cipher === 'string' && message.cipher.length <= 900000)
    check(await verifyMessage(message,trusted.get(message.device)))
    active()
    const bytes = decode64(message.cipher)
    const update = await unseal(ring.get(message.epoch),bytes,context(message))
    active()
    if (message.v===2) {
      try { return openInitial(update) } finally { update.fill(0) }
    }
    const {structs,ds} = Y.decodeUpdate(update)
    // Insertions et suppressions de texte brut uniquement.
    check((ds.clients.size > 0 || structs.length > 0) && structs.every(item =>
      item.content instanceof Y.ContentString && (item.parent === null || item.parent === channel)))
    return update
  }

  function initialize({name,format,revision,text}) {
    const expectedEpoch=epoch
    function guard() {
      active()
      check(epoch===expectedEpoch && !after && !seen.size && !outbox.size && !initialization)
    }
    return serialize(async()=>{
      guard()
      check(sameBytes(Y.encodeStateAsUpdate(state),new Uint8Array([0,0])))
      provenance(name,format,revision,text)
      const body={...scope,device,epoch,operation:randomId(),v:2}
      const update=base64(initialUpdate(text))
      const bytes=new TextEncoder().encode(JSON.stringify({update,name,format,revision}))
      try {
        body.cipher=base64(await seal(ring.get(epoch),bytes,context(body)))
      } finally { bytes.fill(0) }
      guard()
      check(body.cipher.length<=900000)
      body.signature=await signMessage(body,privateKey)
      guard()
      check(await verifyMessage(body,trusted.get(device)))
      guard()
      // Reuse the same operation and signature on an ambiguous network failure.
      // Never put this envelope in the ordinary editable append queue.
      let result
      try {
        result=await request('initialize',token,{...body})
      } catch(error) {
        guard()
        if(error?.name==='AbortError' || (error?.status && error.status<500)) throw error
        result=await request('initialize',token,{...body})
      }
      guard()
      check(result.seq===1)
      initialization=body.signature
      return result.seq
    })
  }

  function replace(index,length,value) {
    return serialize(async () => {
      check(!initialization)
      const text = state.getText(channel)
      check(Number.isSafeInteger(index) && index >= 0 && index <= text.length &&
        Number.isSafeInteger(length) && length >= 0 && index+length <= text.length &&
        typeof value === 'string' && (length > 0 || value.length > 0) && value.isWellFormed() &&
        new TextEncoder().encode(value).length <= 640*1024)
      check(!(index && index < text.length && /[\uDC00-\uDFFF]/.test(text.toString()[index])))
      check(!(index+length < text.length && /[\uDC00-\uDFFF]/.test(text.toString()[index+length])))
      const message = {...scope,device,epoch,operation:randomId(),v:1}
      // Préparer sur une copie pour ne pas afficher une opération dont
      // le chiffrement ou la mise en file aurait échoué.
      try {
        if (!trial) {
          trial = new Y.Doc()
          Y.applyUpdate(trial,Y.encodeStateAsUpdate(state))
        }
        let update
        const collect = bytes => { update = bytes }
        trial.on('update',collect)
        try {
          trial.transact(()=>{
            if (length) trial.getText(channel).delete(index,length)
            if (value) trial.getText(channel).insert(index,value)
          })
        } finally { trial.off('update',collect) }
        const cipher = await seal(ring.get(message.epoch),update,context(message))
        active()
        check(cipher.length <= 675000)
        message.cipher = base64(cipher)
        message.signature = await signMessage(message,privateKey)
        active()
        check(await verifyMessage(message,trusted.get(device)))
        active()
        Object.freeze(message)
        if (outbox.browser===true) {
          await outbox.set(message.operation,message,trial.getText(channel).toString())
          active()
        } else outbox.set(message.operation,message)
        Y.applyUpdate(state,update)
      } catch (error) {
        trial?.destroy()
        trial = null
        throw error
      }
    })
  }

  function sync() {
    return serialize(async () => {
      if (outbox.browser===true && outbox.size) {
        // Revalidate current access before sending any queued ciphertext. This
        // request only gates replay. The normal pull consumes verified messages.
        const {messages}=await request('pull',token,{...scope,device,epoch,after})
        active()
        check(Array.isArray(messages) && messages.length<=128)
        if (!canReceive()) return
      }
      for (const [id,queued] of outbox) {
        const message = {...queued}
        check(message.v===1 && id === message.operation && message.device === device)
        const update = await decrypt(message)
        active()
        if (outbox.browser===true && !canReceive()) return
        receive(update)
        if (message.epoch !== epoch) throw new Error('Opération en attente d’une ancienne époque')
        const result = await request('append',token,{...message})
        active()
        check(positive(result.seq))
        if (outbox.browser===true) {
          await outbox.delete(id)
          active()
        } else outbox.delete(id)
      }
      for (;;) {
        const {messages} = await request('pull',token,{...scope,device,epoch,after})
        active()
        check(Array.isArray(messages) && messages.length <= 128)
        if(initialization) check(messages[0]?.signature===initialization)
        for (const entry of messages) {
          const message = {...entry}
          const id = JSON.stringify([message.epoch,message.device,message.operation])
          check(message.seq === after+1 && !seen.has(id))
          const update = await decrypt(message)
          active()
          if (!canReceive()) return
          receive(update)
          initialization=undefined
          seen.add(id)
          after++
          onReceive?.(state.getText(channel).toString())
        }
        if (messages.length < 128) break
      }
    })
  }

  function snapshotGuard(expectedEpoch) {
    active()
    check(epoch===expectedEpoch && !outbox.size && !initialization && canReceive())
  }

  // A cache miss requires rebuilding the entire signed journal prefix and
  // comparing its canonical state before applying the snapshot to Yjs.
  async function verifyPrefix(frontier,expected,guard) {
    const replay = new Y.Doc(), identities = new Set()
    let cursor = 0
    try {
      while (cursor<frontier) {
        guard()
        const {messages}=await request('pull',token,{...scope,device,epoch,after:cursor})
        guard()
        check(Array.isArray(messages) && messages.length>0 && messages.length<=128)
        for (const entry of messages) {
          if (cursor===frontier) break
          const message={...entry}
          const id=JSON.stringify([message.epoch,message.device,message.operation])
          check(message.seq===cursor+1 && !identities.has(id))
          const update=await decrypt(message)
          guard()
          Y.applyUpdate(replay,update)
          identities.add(id)
          cursor++
        }
      }
      check(!replay.store.pendingStructs && !replay.store.pendingDs)
      check(sameBytes(Y.encodeStateAsUpdate(replay),expected))
      return identities
    } finally { replay.destroy() }
  }

  // The cache authenticates entries against this exact binding. It is never
  // an authorization source or a replacement for snapshot signature checks.
  async function proofBinding(body,guard) {
    if(!proof || !['admin','editor','reader','commenter'].includes(role)) return null
    const directory=[...trusted].sort(([a],[b])=>a<b?-1:a>b?1:0)
    if(!directory.every(([id,pem])=>label(id) && typeof pem==='string')) return null
    const fields=['org','space','doc','device','epoch','generation','frontier','channel','v','cipher','signature']
    const digest=await sha256(JSON.stringify(fields.map(field=>body[field])))
    guard()
    // Bump with the pinned dependency or any change to the prefix verifier.
    return JSON.stringify(['GUUU-team-proof-v2','13.6.33',org,space,doc,generation,epoch,
      channel,device,role,directory,digest])
  }

  async function cachedPrefix(binding,frontier,guard) {
    if(!binding) return null
    guard()
    try {
      const entries=await proof.read(binding)
      guard()
      if(!Array.isArray(entries) || entries.length!==frontier) return null
      const identities=new Set()
      for(const id of entries) {
        check(typeof id==='string' && id.length<=256 && !identities.has(id))
        const [version,author,operation]=JSON.parse(id)
        check(positive(version) && version<=epoch && ring.has(version) &&
          label(author) && trusted.has(author) &&
          typeof operation==='string' && /^[a-f0-9]{64}$/.test(operation) &&
          JSON.stringify([version,author,operation])===id)
        identities.add(id)
      }
      check(identities.size===frontier)
      return identities
    } catch {
      guard()
      return null
    }
  }

  async function remember(binding,identities,guard) {
    if(!binding) return
    guard()
    try { await proof.write(binding,[...identities]) }
    catch { /* Quota or cache failures never invalidate a verified replay. */ }
    guard()
  }

  function saveSnapshot() {
    const expectedEpoch=epoch
    const guard=()=>snapshotGuard(expectedEpoch)
    return serialize(async()=>{
      guard()
      check(positive(after))
      check(!state.store.pendingStructs && !state.store.pendingDs)
      const body={...scope,device,epoch,frontier:after,v:1}
      const bytes=Y.encodeStateAsUpdate(state)
      try {
        check(bytes.length+29<=675000)
        const identities=await verifyPrefix(after,bytes,guard)
        guard()
        body.cipher=base64(await seal(ring.get(epoch),bytes,snapshotContext(body)))
        guard()
        body.signature=await signSnapshot(body,privateKey)
        guard()
        check(await verifySnapshot(body,trusted.get(device)))
        guard()
        const result=await request('snapshot',token,{...body})
        guard()
        check(result.frontier===after)
        const binding=await proofBinding(body,guard)
        await remember(binding,identities,guard)
        guard()
        return after
      } finally { bytes.fill(0) }
    })
  }

  function restoreSnapshot() {
    const expectedEpoch=epoch
    const guard=()=>snapshotGuard(expectedEpoch)
    return serialize(async()=>{
      guard()
      check(after===0 && !seen.size && sameBytes(Y.encodeStateAsUpdate(state),new Uint8Array([0,0])))
      const {snapshot}=await request('latest',token,{...scope,device,epoch})
      guard()
      if (snapshot===null) return 0
      const body={...snapshot}
      check(Object.keys(body).length===11)
      check(Object.entries(scope).every(([k,v])=>body[k]===v))
      check(body.v===1 && label(body.device) && body.epoch===epoch && positive(body.frontier))
      check(typeof body.cipher==='string' && body.cipher.length<=900000)
      check(await verifySnapshot(body,trusted.get(body.device)))
      guard()
      const bytes=await unseal(ring.get(epoch),decode64(body.cipher),snapshotContext(body))
      let candidate,mirror
      try {
        guard()
        const binding=await proofBinding(body,guard)
        const cached=await cachedPrefix(binding,body.frontier,guard)
        guard()
        const identities=cached ?? await verifyPrefix(body.frontier,bytes,guard)
        guard()
        candidate=new Y.Doc()
        mirror=new Y.Doc()
        Y.applyUpdate(candidate,bytes)
        Y.applyUpdate(mirror,bytes)
        check(!candidate.store.pendingStructs && !candidate.store.pendingDs)
        check(sameBytes(Y.encodeStateAsUpdate(candidate),bytes))
        if(!cached) await remember(binding,identities,guard)
        guard()
        snapshotVerifiedLocally=!!cached
        state.destroy()
        trial?.destroy()
        state=candidate
        trial=mirror
        candidate=mirror=null
        seen=identities
        after=body.frontier
        return after
      } finally {
        candidate?.destroy()
        mirror?.destroy()
        bytes.fill(0)
      }
    })
  }

  return {
    insert:(index,value) => replace(index,0,value),replace,sync,initialize,saveSnapshot,restoreSnapshot,
    get snapshotVerifiedLocally() { return snapshotVerifiedLocally },
    get text() { active(); return state.getText(channel).toString() },
    get pending() { return outbox.size },
    get after() { return after },
    setEpoch(next,key) {
      active()
      check(positive(next) && next > epoch && key?.algorithm?.name === 'AES-GCM')
      ring.set(next,key)
      epoch = next
      snapshotVerifiedLocally=false
    },
    close() {
      state?.destroy()
      trial?.destroy()
      trial = null
      state = token = null
      privateKey = proof = null
      snapshotVerifiedLocally=false
      trusted.clear()
      ring.clear()
      seen.clear()
    }
  }
}
