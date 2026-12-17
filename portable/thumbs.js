// Ne pas lancer le décodeur sur un SVG, un format inconnu ou une image géante.
export const MAX_THUMB = 128 * 1024
function dimensions(bytes) {
  const view = new DataView(bytes.buffer)
  const word = i => view.getUint16(i)
  const little = i => view.getUint16(i,true)
  const tag = i => String.fromCharCode(...bytes.subarray(i,i+4))
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && tag(12)==='IHDR')
    return ['png',view.getUint32(16),view.getUint32(20)]
  if (tag(0)==='GIF8') return ['gif',little(6),little(8)]
  if (tag(0)==='RIFF' && tag(8)==='WEBP') {
    if (tag(12)==='VP8 ') return ['webp',little(26)&16383,little(28)&16383]
    if (tag(12)==='VP8L') {
      const flags = view.getUint32(21,true)
      return ['webp',1+(flags&16383),1+((flags>>>14)&16383)]
    }
    if (tag(12)==='VP8X') return ['webp',1+little(24)+65536*bytes[26],1+little(27)+65536*bytes[29]]
  }
  if (word(0) === 0xffd8) {
    for(let i=2;i+8<bytes.length && bytes[i]===255;) {
      const marker=bytes[i+1]
      if ([192,193,194].includes(marker)) return ['jpeg',word(i+7),word(i+5)]
      if (marker===218 || word(i+2)<2) break
      i+=2+word(i+2)
    }
  }
  return []
}

export async function thumbnailBytes(file) {
  if (file.size>16*1024**2 || !/^image\/(jpeg|png|gif|webp)$/.test(file.type)) return null
  let image,canvas
  try {
    const [format,w,h]=dimensions(new Uint8Array(await file.slice(0,262144).arrayBuffer()))
    if ('image/'+format!==file.type || !w || !h || Math.max(w,h)>8192 || w*h>16000000) return null
    image=await createImageBitmap(file)
    const scale=Math.min(1,256/Math.max(image.width,image.height))
    canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(image.width*scale))
    canvas.height=Math.max(1,Math.round(image.height*scale))
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.78))
    if (blob?.type==='image/jpeg' && blob.size && blob.size<=MAX_THUMB)
      return new Uint8Array(await blob.arrayBuffer())
  } catch {
    // Une vignette facultative ne doit pas bloquer l'import de l'original.
  } finally {
    image?.close()
    if (canvas) canvas.width=canvas.height=0
  }
  return null
}

// Share authenticated JPEGs only within one unlocked session.
export function thumbnailQueue(session,limit=4){
  const cache=new Map(), pending=new Map(), queue=[]
  let running=0, bytes=0
  function pump(){
    while(running<limit && queue.length){
      const job=queue.shift()
      if(session.locked || !job.visible.some(test=>test())){
        pending.delete(job.id)
        job.resolve(null)
        continue
      }
      running++
      void Promise.resolve().then(()=>session.locked?null:session.thumbnail(job.id)).then(blob=>{
        if(!blob || session.locked) return null
        cache.set(job.id,blob)
        bytes+=blob.size
        while(bytes>4*1024**2 || cache.size>128){
          const oldest=cache.keys().next().value
          bytes-=cache.get(oldest).size
          cache.delete(oldest)
        }
        return blob
      }).catch(()=>null).then(job.resolve).finally(()=>{
        running--
        pending.delete(job.id)
        pump()
      })
    }
  }
  function cancelQueued(){
    for(const job of queue.splice(0)){
      pending.delete(job.id)
      job.resolve(null)
    }
  }
  session.signal?.addEventListener('abort',()=>{
    cache.clear()
    bytes=0
    cancelQueued()
    pending.clear()
  },{once:true})
  function load(id,visible){
    if(session.locked) return Promise.resolve(null)
    const hit=cache.get(id)
    if(hit){
      cache.delete(id)
      cache.set(id,hit)
      return Promise.resolve(hit)
    }
    let job=pending.get(id)
    if(job){
      job.visible.push(visible)
      return job.promise
    }
    job={id,visible:[visible]}
    job.promise=new Promise(resolve=>{job.resolve=resolve})
    pending.set(id,job)
    queue.push(job)
    pump()
    return job.promise
  }
  load.cancelQueued=cancelQueued
  return load
}
