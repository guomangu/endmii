// Le journal ne conserve que trois mesures, jamais une URL ou une balise libre.
export function validMedia(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) return false
  const {duration,width,height}=value
  return Number.isFinite(duration) && duration>0 && duration<=604800 &&
    [width,height].every(n=>Number.isInteger(n) && n>=0 && n<=16384) &&
    (width===0)===(height===0)
}

// Une extension ou un MIME déclaratif ne suffit pas pour autoriser le décodage.
// Refuser notamment les listes de lecture et les documents texte déguisés.
function container(header) {
  const tag=(i,n=4)=>String.fromCharCode(...header.subarray(i,i+n))
  if (tag(4)==='ftyp') return ['video/mp4','audio/mp4','audio/x-m4a','video/x-m4v']
  if (tag(0)==='\x1a\x45\xdf\xa3') return ['video/webm','audio/webm','video/x-matroska']
  if (tag(0)==='RIFF' && tag(8)==='WAVE') return ['audio/wav','audio/x-wav','audio/wave']
  if (tag(0)==='OggS') return ['audio/ogg','video/ogg','audio/opus']
  if (tag(0)==='fLaC') return ['audio/flac']
  if (tag(0,3)==='ID3' || (header[0]===255 && (header[1]&230)===226)) return ['audio/mpeg']
  return []
}

export async function mediaMetadata(file) {
  if (!(file instanceof Blob) || !/^(audio|video)\//.test(file.type) ||
      file.size<12 || file.size>2*1024**4 || typeof document==='undefined') return null
  let node,url,timer
  try {
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500)})
    const bytes=await Promise.race([file.slice(0,32).arrayBuffer(),timeout])
    if (!bytes || !container(new Uint8Array(bytes)).includes(file.type)) return null
    const video=file.type.startsWith('video/')
    node=document.createElement(video?'video':'audio')
    node.preload='metadata'
    node.muted=true
    url=URL.createObjectURL(file)
    const loaded=new Promise(resolve=>{
      node.onerror=()=>resolve(null)
      node.onloadedmetadata=()=>{
        const value={duration:node.duration,width:video?node.videoWidth:0,height:video?node.videoHeight:0}
        resolve(validMedia(value) ? value : null)
      }
      node.src=url
    })
    return await Promise.race([loaded,timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    if (url) try { URL.revokeObjectURL(url) } catch {}
    if (node) {
      node.onerror=node.onloadedmetadata=null
      try {
        node.removeAttribute('src')
        node.load()
      } catch { /* A stopped decoder cannot invalidate an imported file. */ }
    }
  }
}
