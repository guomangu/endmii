// Same signed bytes as signatures.mjs. The relay checks these independently.
const encoder = new TextEncoder()
function message({org,space,doc,device,epoch,generation,operation,channel,v,cipher}) {
  const fields = [org,space,doc,device,epoch,generation,operation,channel,v,cipher]
  if (!fields.every(value => (typeof value === 'string' && value.length > 0) ||
      (Number.isSafeInteger(value) && value > 0))) throw new TypeError('Champ signé invalide')
  return encoder.encode(JSON.stringify(['GUUU-team-message-v1',...fields]))
}

export function base64(bytes) {
  let raw = ''
  for (let i=0;i<bytes.length;i+=16384) raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(raw)
}

export function decode64(text) {
  const raw = atob(text)
  if (btoa(raw)!==text) throw new TypeError('Base64 non canonique')
  const bytes = new Uint8Array(raw.length)
  for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i)
  return bytes
}

async function importKey(pem,usage) {
  const signing = usage==='sign'
  const label = signing?'PRIVATE KEY':'PUBLIC KEY'
  const begin = '-----BEGIN '+label+'-----\n'
  const end = '\n-----END '+label+'-----'
  if (typeof pem!=='string' || pem.length>1024) throw new TypeError('Clé Ed25519 invalide')
  const input = pem.replaceAll('\r\n','\n').trimEnd()
  if (!input.startsWith(begin) || !input.endsWith(end)) throw new TypeError('Format PEM invalide')
  const bytes = decode64(input.slice(begin.length,-end.length).replaceAll('\n',''))
  try {
    return await crypto.subtle.importKey(signing?'pkcs8':'spki',bytes,'Ed25519',false,[usage])
  } finally { bytes.fill(0) }
}

export async function signMessage(body,privateKey) {
  const data = message(body)
  const key = await importKey(privateKey,'sign')
  return base64(new Uint8Array(await crypto.subtle.sign('Ed25519',key,data)))
}

export async function verifyMessage(body,publicKey) {
  try {
    if (typeof body?.signature!=='string' || body.signature.length!==88) return false
    const bytes = decode64(body.signature)
    if (bytes.length!==64) return false
    const data = message(body)
    const key = await importKey(publicKey,'verify')
    return await crypto.subtle.verify('Ed25519',key,bytes,data)
  } catch { return false }
}
