// Same signed bytes as signatures.mjs. The relay checks these independently.
const encoder = new TextEncoder()
function payload(domain,fields) {
  if (!fields.every(value => (typeof value === 'string' && value.length > 0) ||
      (Number.isSafeInteger(value) && value > 0))) throw new TypeError('Champ signé invalide')
  return encoder.encode(JSON.stringify([domain,...fields]))
}

function message({org,space,doc,device,epoch,generation,operation,channel,v,cipher}) {
  return payload('GUUU-team-message-v1',[org,space,doc,device,epoch,generation,operation,channel,v,cipher])
}

function snapshot({org,space,doc,device,epoch,generation,frontier,channel,v,cipher}) {
  return payload('GUUU-team-snapshot-v1',[org,space,doc,device,epoch,generation,frontier,channel,v,cipher])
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

async function sign(data,privateKey) {
  const key = await importKey(privateKey,'sign')
  return base64(new Uint8Array(await crypto.subtle.sign('Ed25519',key,data)))
}

async function verify(encode,body,publicKey,keys) {
  try {
    if (typeof body?.signature!=='string' || body.signature.length!==88) return false
    const bytes = decode64(body.signature)
    if (bytes.length!==64) return false
    const data = encode(body)
    let pending=keys?.get(publicKey)
    if (!pending) {
      pending=importKey(publicKey,'verify')
      if (keys && typeof publicKey==='string' && publicKey.length<=1024) {
        keys.set(publicKey,pending)
        pending.catch(()=>{if(keys.get(publicKey)===pending)keys.delete(publicKey)})
      }
    }
    const key=await pending
    return await crypto.subtle.verify('Ed25519',key,bytes,data)
  } catch { return false }
}

// One directory per client. Only imports are shared, never verification results.
export function directoryVerifier() {
  const keys=new Map()
  return {
    verifyMessage:(body,pem)=>verify(message,body,pem,keys),
    verifySnapshot:(body,pem)=>verify(snapshot,body,pem,keys),
    clear:()=>keys.clear()
  }
}

export const signMessage = async (body,key) => sign(message(body),key)
export const verifyMessage = (body,key) => verify(message,body,key)
export const signSnapshot = async (body,key) => sign(snapshot(body),key)
export const verifySnapshot = (body,key) => verify(snapshot,body,key)

export async function signAcceptance({org,space,doc,device,epoch,generation,subject,inviteId},token,privateKey) {
  return sign(payload('GUUU-team-acceptance-v1',
    [org,space,doc,device,epoch,generation,subject,inviteId,token]),privateKey)
}

export function signLogin({org,space,doc,device},issuer,challenge,privateKey) {
  return sign(payload('GUUU-login-v1',[issuer,org,space,doc,device,challenge]),privateKey)
}
