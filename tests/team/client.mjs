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
export function teamClient({org,space,doc,device,epoch=1,generation=1,token,keys,request,outbox=new Map()}) {
  const channel = 'text'
  const ring = new Map(keys)
  check([org,space,doc,device].every(label) && positive(epoch) && positive(generation) && ring.has(epoch))
  const scope = {org,space,doc,generation,channel}
  let state = new Y.Doc(), after = 0, tail = Promise.resolve()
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
    check(typeof message.cipher === 'string' && message.cipher.length <= 4*1024*1024)
    const bytes = Buffer.from(message.cipher,'base64')
    check(bytes.toString('base64') === message.cipher)
    const update = await unseal(ring.get(message.epoch),bytes,context(message))
    active()
    const {structs,ds} = Y.decodeUpdate(update)
    // Ce pilote n'accepte que les insertions de texte brut.
    check(!ds.clients.size && structs.length > 0 && structs.every(item =>
      item.content instanceof Y.ContentString && (item.parent === null || item.parent === channel)))
    return update
  }

  function insert(index,value) {
    return serialize(async () => {
      const text = state.getText(channel)
      check(Number.isSafeInteger(index) && index >= 0 && index <= text.length &&
        typeof value === 'string' && value.length > 0 && value.isWellFormed() &&
        Buffer.byteLength(value) <= 2*1024**2)
      check(!(index && index < text.length && /[\uDC00-\uDFFF]/.test(text.toString()[index])))
      const message = {...scope,device,epoch,operation:randomId(),v:1}
      // Préparer sur une copie pour ne pas afficher une opération dont
      // le chiffrement ou la mise en file aurait échoué.
      const trial = new Y.Doc()
      try {
        Y.applyUpdate(trial,Y.encodeStateAsUpdate(state))
        let update
        trial.on('update',bytes => { update = bytes })
        trial.getText(channel).insert(index,value)
        const cipher = await seal(ring.get(message.epoch),update,context(message))
        active()
        outbox.set(message.operation,Object.freeze({...message,cipher:Buffer.from(cipher).toString('base64')}))
        Y.applyUpdate(state,update)
      } finally {
        trial.destroy()
      }
    })
  }

  function sync() {
    return serialize(async () => {
      for (const [id,message] of outbox) {
        check(id === message.operation && message.device === device)
        const update = await decrypt(message)
        Y.applyUpdate(state,update)
        if (message.epoch !== epoch) throw new Error('Opération en attente d’une ancienne époque')
        const result = await request('append',token,{...message})
        active()
        check(positive(result.seq))
        outbox.delete(id)
      }
      for (;;) {
        const {messages} = await request('pull',token,{...scope,device,epoch,after})
        active()
        check(Array.isArray(messages) && messages.length <= 128)
        for (const message of messages) {
          const id = JSON.stringify([message.device,message.operation])
          check(message.seq === after+1 && !seen.has(id))
          const update = await decrypt(message)
          Y.applyUpdate(state,update)
          seen.add(id)
          after++
        }
        if (messages.length < 128) break
      }
    })
  }

  return {
    insert,sync,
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
      state = token = null
      ring.clear()
      seen.clear()
    }
  }
}
