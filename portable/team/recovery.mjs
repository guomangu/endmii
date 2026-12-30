// Framing only. Integrity, confidentiality and signer verification belong to
// the normal team message envelope. The historical author is an attribution.
const marker=Uint8Array.of(0,0,71,85,85,85,1)
const encoder=new TextEncoder()
function check(ok){
  if(!ok) throw Error('Provenance de reconstruction invalide ou incomplète.')
}
function header({digest,revision,author}){
  check(typeof digest==='string' && /^[a-f0-9]{64}$/.test(digest))
  check(Number.isSafeInteger(revision) && revision>=1 && revision<=4096)
  check(typeof author==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(author))
  return encoder.encode(JSON.stringify([digest,revision,author]))
}
export function wrapRecovery(bytes,meta){
  check(bytes instanceof Uint8Array && bytes.length>0 && bytes.length<=675000 &&
    !marker.every((b,i)=>bytes[i]===b))
  check(meta && Object.keys(meta).sort().join()==='author,digest,revision')
  const info=header(meta)
  const result=new Uint8Array(marker.length+1+info.length+bytes.length)
  result.set(marker)
  result[marker.length]=info.length
  result.set(info,marker.length+1)
  result.set(bytes,marker.length+1+info.length)
  return result
}

export function unwrapRecovery(bytes,message){
  if(!marker.every((b,i)=>bytes[i]===b)) return null
  check(message.device==='admin' && message.epoch===1 && message.generation===1 &&
    message.channel==='text' && message.v>=3 && message.v<=11)
  const start=marker.length+1,end=start+bytes[marker.length]
  check(end<bytes.length)
  const raw=bytes.subarray(start,end)
  const [digest,revision,author]=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(raw))
  const expected=header({digest,revision,author})
  check(raw.length===expected.length && raw.every((b,i)=>b===expected[i]))
  check(Number.isSafeInteger(message.seq) && message.seq>=1 && message.seq<=revision)
  const payload=bytes.subarray(end)
  check(!marker.every((b,i)=>payload[i]===b))
  return {digest,revision,author,payload}
}

// A recovered prefix starts at sequence one and ends at exactly revision.
// Later ordinary edits never inherit the attribution of archived devices.
export function recordRecovery(prefix,entry){
  if(!entry){
    check(!prefix || prefix.authors.length===prefix.revision)
    return prefix
  }
  const {digest,revision,author}=entry
  if(!prefix) prefix={digest,revision,authors:[]}
  check(prefix.digest===digest && prefix.revision===revision)
  prefix.authors.push(author)
  return prefix
}
