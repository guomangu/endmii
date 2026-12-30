// Local raster images only. Never pass a URL or an unchecked image to a decoder.
const inputLimit=2*1024*1024, outputLimit=1024*1024
const signature=[137,80,78,71,13,10,26,10]
function check(ok){
  if(!ok) throw new TypeError('Image PNG ou JPEG invalide ou trop volumineuse.')
}
function dimensions(width,height){
  check(Number.isInteger(width) && Number.isInteger(height) && width>0 && height>0 &&
    width<=2048 && height<=2048 && width*height<=2000000)
  return {width,height}
}

const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0)
  return n
})
function crc(bytes,start,end){
  let value=0xffffffff
  for(let i=start;i<end;i++) value=(value>>>8)^table[(value^bytes[i])&255]
  return (~value)>>>0
}

// Source PNGs may use palettes and transparency. Canvas output is always
// truecolour. Keep only IHDR, contiguous IDAT chunks and IEND on disk.
function png(bytes,mode){
  check(signature.every((v,i)=>bytes[i]===v))
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const parts=[bytes.subarray(0,8)]
  let size,colour,depth,palette=false,ended=false,total=0,count=0
  const header=[]
  for(let pos=8;pos<bytes.length;){
    check(++count<=4096 && pos+12<=bytes.length)
    const length=view.getUint32(pos), start=pos+8,end=start+length
    check(end+4<=bytes.length && view.getUint32(end)===crc(bytes,pos+4,end))
    const type=String.fromCharCode(...bytes.subarray(pos+4,start))
    check(/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type))
    if(type==='IHDR'){
      check(pos===8 && length===13)
      size=dimensions(view.getUint32(start),view.getUint32(start+4))
      depth=bytes[start+8]
      colour=bytes[start+9]
      const depths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]}
      check(depths[colour]?.includes(depth) && !bytes[start+10] && !bytes[start+11] && bytes[start+12]<=1)
      if(mode!=='source') check(depth===8 && [2,6].includes(colour) && !bytes[start+12])
    }else if(type==='IDAT'){
      check(size && !ended && (colour!==3 || palette))
      for(let i=start;i<end && header.length<2;i++) header.push(bytes[i])
      total+=length
    }else if(type==='IEND'){
      check(length===0 && end+4===bytes.length && total>=8)
      const [cmf,flags]=header
      check((cmf&15)===8 && cmf<=120 && !(flags&32) && (256*cmf+flags)%31===0)
      parts.push(bytes.subarray(pos))
      return {size,parts}
    }else{
      check(size && mode!=='internal' && !['acTL','fcTL','fdAT'].includes(type))
      if(type==='PLTE'){
        check(mode==='source' && !palette && !total && ![0,4].includes(colour) &&
          length>=3 && length%3===0 && length<=768 && (colour!==3 || length<=3*2**depth))
        palette=true
      }else check(type[0]===type[0].toLowerCase())
      if(total) ended=true
      pos=end+4
      continue
    }
    parts.push(bytes.subarray(pos,end+4))
    pos=end+4
  }
  check(false)
}

// Walk the entire JPEG, including stuffed bytes and restart markers in scans.
// Reject additional frames, deferred heights, concatenated files and MPF.
function jpeg(bytes){
  check(bytes[0]===255 && bytes[1]===216)
  const view=new DataView(bytes.buffer)
  let pos=2,size,scan=false,scans=0,count=0
  while(pos<bytes.length){
    if(scan) while(pos<bytes.length && bytes[pos]!==255) pos++
    check(bytes[pos++]===255)
    while(bytes[pos]===255) pos++
    const marker=bytes[pos++]
    if(scan && (marker===0 || (marker>=208 && marker<=215))) continue
    scan=false
    if(marker===217){
      check(size && scans && pos===bytes.length)
      return size
    }
    check(++count<=4096 && pos+2<=bytes.length)
    const length=view.getUint16(pos)
    check(length>=2 && pos+length<=bytes.length)
    if([192,193,194].includes(marker)){
      check(!size && length>=11 && bytes[pos+2]===8 && length===8+3*bytes[pos+7])
      size=dimensions(view.getUint16(pos+5),view.getUint16(pos+3))
    }else if(marker===218){
      check(size && ++scans<=128 && length>=8 && length===6+2*bytes[pos+2])
      scan=true
    }else{
      check([196,219,221,254].includes(marker) || (marker>=224 && marker<=239))
      if(marker===226) check(![77,80,70,0].every((v,i)=>bytes[pos+2+i]===v))
    }
    pos+=length
  }
  check(false)
}

function base64(bytes){
  let raw=''
  for(let i=0;i<bytes.length;i+=16384) raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(raw)
}

export function validateImage({data,width,height}){
  dimensions(width,height)
  check(typeof data==='string' && data.length<=4*Math.ceil(outputLimit/3) && data.length%4===0)
  const raw=atob(data)
  check(raw.length<=outputLimit && btoa(raw)===data)
  const {size}=png(Uint8Array.from(raw,c=>c.charCodeAt(0)),'internal')
  check(width===size.width && height===size.height)
}

export async function prepareImage(file,guard=()=>{}){
  guard()
  check(file instanceof Blob && ['image/png','image/jpeg'].includes(file.type) &&
    file.size>0 && file.size<=inputLimit)
  const bytes=new Uint8Array(await file.arrayBuffer())
  guard()
  check(bytes.length===file.size)
  const {width,height}=file.type==='image/png'?png(bytes,'source').size:jpeg(bytes)
  let bitmap,canvas
  try{
    bitmap=await createImageBitmap(new Blob([bytes],{type:file.type}),{imageOrientation:'none'})
    guard()
    check(bitmap.width===width && bitmap.height===height)
    canvas=document.createElement('canvas')
    canvas.width=width
    canvas.height=height
    const ctx=canvas.getContext('2d')
    check(ctx)
    ctx.drawImage(bitmap,0,0)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    guard()
    check(blob && blob.type==='image/png' && blob.size<=outputLimit+65536)
    const output=new Uint8Array(await blob.arrayBuffer())
    guard()
    const {parts,size}=png(output,'canvas')
    check(size.width===width && size.height===height)
    const clean=new Blob(parts)
    check(clean.size<=outputLimit)
    const pixels=new Uint8Array(await clean.arrayBuffer())
    guard()
    return {width,height,data:base64(pixels)}
  }finally{
    bitmap?.close()
    if(canvas) canvas.width=canvas.height=0
  }
}
