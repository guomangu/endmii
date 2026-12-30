import {signMessage,verifyMessage,base64,decode64} from './web-signatures.mjs'
import * as Y from 'yjs'
import {seal,unseal,randomId} from '../../portable/crypto.js'

function check(ok) {
  if (!ok) throw new Error('Message collaboratif invalide')
}
const positive = n => Number.isSafeInteger(n) && n > 0
const label = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v)
function context({org,space,doc,device,epoch,generation,channel,operation,v}) {
  return JSON.stringify(['team',org,space,doc,device,epoch,generation,channel,operation,v])
}

// Un journal par appareil et document. Par défaut sa durée de vie est celle
// de la session. Un Map réutilisé permet de rejouer les enveloppes au sync.
export function teamClient({org,space,doc,device,epoch=1,generation=1,token,keys,privateKey,authors,request,outbox=new Map(),canReceive=()=>true,onReceive}) {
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
  const seen = new Set()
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
    check(message.v === 1 && label(message.device) && positive(message.epoch) &&
      message.epoch <= epoch && ring.has(message.epoch) &&
      typeof message.operation === 'string' && /^[a-f0-9]{64}$/.test(message.operation))
    check(typeof message.cipher === 'string' && message.cipher.length <= 900000)
    check(await verifyMessage(message,trusted.get(message.device)))
    active()
    const bytes = decode64(message.cipher)
    const update = await unseal(ring.get(message.epoch),bytes,context(message))
    active()
    const {structs,ds} = Y.decodeUpdate(update)
    // Insertions et suppressions de texte brut uniquement.
    check((ds.clients.size > 0 || structs.length > 0) && structs.every(item =>
      item.content instanceof Y.ContentString && (item.parent === null || item.parent === channel)))
    return update
  }

  function replace(index,length,value) {
    return serialize(async () => {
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
        check(id === message.operation && message.device === device)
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
        for (const entry of messages) {
          const message = {...entry}
          const id = JSON.stringify([message.epoch,message.device,message.operation])
          check(message.seq === after+1 && !seen.has(id))
          const update = await decrypt(message)
          active()
          if (!canReceive()) return
          receive(update)
          seen.add(id)
          after++
          onReceive?.(state.getText(channel).toString())
        }
        if (messages.length < 128) break
      }
    })
  }

  return {
    insert:(index,value) => replace(index,0,value),replace,sync,
    get text() { active(); return state.getText(channel).toString() },
    get pending() { return outbox.size },
    get after() { return after },
    setEpoch(next,key) {
      active()
      check(positive(next) && next > epoch && key?.algorithm?.name === 'AES-GCM')
      ring.set(next,key)
      epoch = next
    },
    close() {
      state?.destroy()
      trial?.destroy()
      trial = null
      state = token = null
      privateKey = null
      trusted.clear()
      ring.clear()
      seen.clear()
    }
  }
}
