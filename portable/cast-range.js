// A film may exceed 4 GiB. Keep offsets as safe integers throughout.
const PART=4*1024**2
export function createCastReader(session,entry){
  let cached,index=-1,tail=Promise.resolve()
  const clear=()=>{cached?.fill(0);cached=null;index=-1}
  session.signal?.addEventListener('abort',clear,{once:true})
  const readRange=(offset,length,signal)=>{
    const check=()=>{
      signal?.throwIfAborted()
      session.signal?.throwIfAborted()
      if(session.locked || (session.hasEntry && !session.hasEntry(entry.id))){
        clear()
        throw new DOMException('Session fermée','AbortError')
      }
    }
    const result=tail.then(async()=>{
      check()
      if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||
        length>256*1024||!Number.isSafeInteger(entry.size)||offset>entry.size-length) throw new RangeError('Plage invalide')
      const out=new Uint8Array(length)
      for(let pos=0;pos<length;){
        const i=Math.floor((offset+pos)/PART)
        if(index!==i){
          clear()
          for await(const bytes of session.chunks(entry.id,i,{signal,mediaRange:true})){
            check()
            if(bytes.length!==Math.min(PART,entry.size-i*PART)) throw Error('Bloc incomplet')
            cached=bytes
            index=i
            break
          }
          if(!cached) throw Error('Bloc absent')
        }
        check()
        const start=(offset+pos)%PART,n=Math.min(length-pos,cached.length-start)
        out.set(cached.subarray(start,start+n),pos)
        pos+=n
      }
      return out
    })
    tail=result.catch(clear)
    return result
  }
  readRange.clear=()=>{clear();session.signal?.removeEventListener('abort',clear)}
  return readRange
}

// Inspect only the authenticated prefix. The demuxer validates tracks on TV.
export function castContainer(bytes){
  if(bytes.length<12) return null
  const head=String.fromCharCode(...bytes.subarray(0,4096))
  if(head.startsWith('RIFF') && head.slice(8,12)==='AVI ') return 'avi'
  if(head.slice(4,8)==='ftyp') return 'mp4'
  if(head.startsWith('\x1aE\xdf\xa3')){
    if(head.includes('matroska')) return 'mkv'
    if(head.includes('webm')) return 'webm'
  }
  return null
}
