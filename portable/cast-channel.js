// The TV displays this one-time 128-bit secret. It never travels over Cast.
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true})
export function pairingCode(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function channel(id,secret,receiver=false){
  if(!/^[a-f0-9-]{36}$/.test(id) || !/^[a-f0-9]{32}$/.test(secret)) throw Error('Association invalide.')
  const raw=Uint8Array.from(secret.match(/../g),s=>parseInt(s,16))
  const base=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey'])
  raw.fill(0)
  const derive=(direction,mode)=>crypto.subtle.deriveKey({
    name:'HKDF',hash:'SHA-256',salt:encoder.encode(id),info:encoder.encode('GUUU-Cast-v2/'+direction)
  },base,{name:'AES-GCM',length:256},false,[mode])
  let tx=await derive(receiver?'tv':'client','encrypt')
  let rx=await derive(receiver?'client':'tv','decrypt')
  let outgoing=0,incoming=0
  function params(n){
    // Separate keys per direction and session. Never reuse a sequence number.
    if(!Number.isSafeInteger(n) || n<1) throw Error()
    const iv=new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4,BigInt(n))
    return {name:'AES-GCM',iv,additionalData:encoder.encode(id)}
  }
  return {
    close(){tx=rx=null},
    async seal(message){
      const n=++outgoing
      const bytes=message instanceof Uint8Array?message:encoder.encode(JSON.stringify(message))
      if(!bytes.length || bytes.length>24576) throw Error()
      const frame=new Uint8Array(bytes.length+1)
      frame[0]=message instanceof Uint8Array?1:0
      frame.set(bytes,1)
      const encrypted=await crypto.subtle.encrypt(params(n),tx,frame)
      return {id,type:'packet',n,data:btoa(String.fromCharCode(...new Uint8Array(encrypted)))}
    },
    async open(packet){
      if(packet?.id!==id || packet.type!=='packet' || packet.n!==incoming+1 ||
        typeof packet.data!=='string' || packet.data.length>33000) throw Error('Trame inattendue.')
      const encrypted=Uint8Array.from(atob(packet.data),c=>c.charCodeAt(0))
      const frame=new Uint8Array(await crypto.subtle.decrypt(params(++incoming),rx,encrypted))
      if(frame[0]===1) return frame.subarray(1)
      if(frame[0]!==0) throw Error()
      return JSON.parse(decoder.decode(frame.subarray(1)))
    }
  }
}
