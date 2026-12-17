import {parseReference} from './vault-identity.js'
import { normalize } from './s3.js'

function check(condition) {
  if (!condition) throw new Error('Profil de connexion invalide.')
}

export function profile(value) {
  check(value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === (Object.hasOwn(value,'reference') ? 5 : 4))
  function field(name, max) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name)
    const raw = descriptor?.value
    check(descriptor?.enumerable && typeof raw === 'string' && raw.length <= max &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(raw))
    const result = raw.trim().normalize('NFC')
    check(result.length > 0 && result.length <= max)
    return result
  }
  const label = field('label', 80)
  const origin = field('url', 262)
  check(/^https:\/\/[a-zA-Z0-9.-]+\/?$/i.test(origin))
  // Use the transport's DNS and region rules. No credentials enter or leave this API.
  const {url,region,username} = normalize({
    url: origin, region: field('region', 63).toLowerCase(), username: field('username', 256),
    accessKey: '-', secretKey: '-'
  })
  if(Object.hasOwn(value,'reference')){
    const descriptor=Object.getOwnPropertyDescriptor(value,'reference')
    check(descriptor.enumerable && Object.hasOwn(descriptor,'value'))
    return {label,url,region,username,reference:parseReference(descriptor.value).prefix}
  }
  return {label,url,region,username}
}

export function prefillProfile(value) {
  const clean = profile(value)
  const get = id => document.getElementById(id)
  function set(id, text) {
    const input = get(id)
    if (input) input.value = text
  }
  get('quick')?.reset()
  get('kit-form')?.reset()
  for (const id of ['quick-pass','quick-phrase','quick-confirm','quick-file','password','secretKey','accessKey','recovery-key']) set(id, '')
  for (const id of ['hint-direct','hint-quick','kit-consent','quick-create']) {
    const optIn = get(id)
    if (optIn) optIn.checked = false
  }
  for (const id of ['url','quick-url']) set(id, clean.url)
  for (const id of ['username','quick-user']) set(id, clean.username)
  set('region', clean.region)
  const ref=get('vault-reference')
  if(ref){
    ref.value=clean.reference || ''
    if(clean.reference && get('existing-vault')) get('existing-vault').open=true
    ref.dispatchEvent(new Event('input'))
  }
  const quick = get('quick-pass')
  const target = quick && get('kit-access')?.open && !quick.disabled && !quick.closest('[hidden]') ? quick : get('accessKey')
  target?.focus()
  return clean
}
