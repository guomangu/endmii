import {parseReference} from './vault-identity.js'
import { createKeys, unlockKeys, seal, unseal, sha256 } from './crypto.js'
import { normalize } from './s3.js'

const encoder = new TextEncoder()
const magic = encoder.encode('GUUUINV1')
const scope = 'GUUU-portable-invitation-v1'
const headerSize = magic.length + 184
const limit = 16 * 1024
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('')

function check(ok) {
  if (!ok) throw new Error('Invitation invalide ou incompatible.')
}

function exact(value, fields) {
  check(value && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === fields.length)
  for (const field of fields) {
    const property = Object.getOwnPropertyDescriptor(value, field)
    check(property?.enumerable && Object.hasOwn(property,'value'))
  }
}

function text(value, max) {
  check(typeof value === 'string' && value.length && value.length <= max &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value))
}

function validate(payload, fromWire) {
  exact(payload,['role','url','region','space','inbox'])
  const {role,url,region} = payload
  check(['reader','depositor','contributor'].includes(role))
  text(url,262)
  text(region,63)
  check(/^https:\/\/[a-zA-Z0-9.-]+\/?$/i.test(url))
  function descriptor(value, required) {
    if (!required) {
      check(value === null)
      return null
    }
    const moved=!!value && Object.hasOwn(value,'reference')
    exact(value,['username','envelope','fingerprint',...(moved?['reference']:[])])
    const {username,fingerprint} = value
    text(username,256)
    check(typeof fingerprint === 'string' && /^[a-f0-9]{64}$/.test(fingerprint))
    let envelope = value.envelope
    if (fromWire) {
      check(typeof envelope === 'string' && /^[a-f0-9]{368}$/.test(envelope))
      envelope = Uint8Array.from(envelope.match(/../g), pair => parseInt(pair,16))
    }
    check(envelope instanceof Uint8Array && envelope.length === 184)
    envelope = new Uint8Array(envelope)
    check(hex(envelope.subarray(0,4)) === '47554b32')
    return {username:username.trim().normalize('NFC'),envelope,fingerprint,...(moved ? {reference:parseReference(value.reference).prefix} : {})}
  }
  const space = descriptor(payload.space, role !== 'depositor')
  const inbox = descriptor(payload.inbox, role !== 'reader')
  if (space && inbox) check(space.username !== inbox.username &&
    space.fingerprint !== inbox.fingerprint && hex(space.envelope) !== hex(inbox.envelope))
  let origin
  for (const item of [space,inbox]) {
    if (item) origin = normalize({url,region,username:item.username,accessKey:'-',secretKey:'-'})
  }
  return {role,url:origin.url,region:origin.region,space,inbox}
}

function serialize(payload) {
  return JSON.stringify(payload, (name,value) => name === 'envelope' ? hex(value) : value)
}

async function context(header) {
  return scope + '/payload/' + await sha256(header)
}

export async function encodeInvitation(payload, phrase) {
  const raw = encoder.encode(serialize(validate(payload,false)))
  check(headerSize + raw.length + 29 <= limit)
  const {key,envelope} = await createKeys(phrase,scope)
  const header = new Uint8Array(headerSize)
  header.set(magic)
  header.set(envelope,magic.length)
  const encrypted = await seal(key,raw,await context(header))
  return new Blob([header,encrypted], {type:'application/octet-stream'})
}

export async function decodeInvitation(blob, phrase) {
  check(blob instanceof Blob && blob.size > headerSize + 29 && blob.size <= limit)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  check(magic.every((b,i) => bytes[i] === b))
  const header = bytes.subarray(0,headerSize)
  const key = await unlockKeys(header.subarray(magic.length),phrase,scope)
  const raw = await unseal(key,bytes.subarray(headerSize),await context(header))
  const json = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw)
  const payload = validate(JSON.parse(json),true)
  check(serialize(payload) === json)
  return payload
}
