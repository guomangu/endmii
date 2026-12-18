// Parse one authenticated buffer. Never fetch artwork URLs or follow
// nested arbitrary tags. Missing metadata is a normal result.
const MiB=1024**2
const ascii=(b,i,n)=>String.fromCharCode(...b.subarray(i,i+n))
const u16=(b,i)=>b[i]*256+b[i+1]
const u24=(b,i)=>u16(b,i)*256+b[i+2]
const u32=(b,i)=>u24(b,i)*256+b[i+3]
const le=(b,i)=>b[i]+256*(b[i+1]+256*(b[i+2]+256*b[i+3]))
const sync=(b,i)=>b.subarray(i,i+4).some(v=>v>127)?NaN:
  ((b[i]*128+b[i+1])*128+b[i+2])*128+b[i+3]

function dimensions(b){
  if(ascii(b,0,8)==='\x89PNG\r\n\x1a\n' && u32(b,8)===13 && ascii(b,12,4)==='IHDR'){
    let data=false
    for(let i=8,n=0;i+12<=b.length && n++<512;){
      const size=u32(b,i),type=ascii(b,i+4,4)
      if(i+12+size>b.length || type==='acTL' || (i!==8 && type==='IHDR')) return
      if(type==='IDAT' && size) data=true
      if(type==='IEND' && !size && data && i+12===b.length) return ['png',u32(b,16),u32(b,20)]
      i+=12+size
    }
  }
  if(u16(b,0)===0xffd8 && u16(b,b.length-2)===0xffd9){
    for(let i=2,n=0;i+9<b.length && b[i]===255 && n++<256;){
      const marker=b[i+1],size=u16(b,i+2)
      if(size<2 || i+2+size>b.length || marker===218) return
      if([192,193,194].includes(marker) && size>=11) return ['jpeg',u16(b,i+7),u16(b,i+5)]
      i+=size+2
    }
  }
  if(ascii(b,0,4)==='RIFF' && le(b,4)+8===b.length && ascii(b,8,4)==='WEBP'){
    const type=ascii(b,12,4),size=le(b,16)
    if(size+(size%2)+20!==b.length) return
    if(type==='VP8 ' && size>=10 && u24(b,23)===0x9d012a)
      return ['webp',(b[26]+256*b[27])&16383,(b[28]+256*b[29])&16383]
    if(type==='VP8L' && size>=5 && b[20]===47){
      const bits=le(b,21)
      return ['webp',1+(bits&16383),1+((bits>>>14)&16383)]
    }
  }
}

// Header admission only. The caller still needs to decode and resize the image.
export function safeCover(bytes){
  if(!(bytes instanceof Uint8Array) || bytes.length>2*MiB || bytes.length<24) return
  const [type,w,h]=dimensions(bytes) || []
  if(w>0 && h>0 && w<=4096 && h<=4096 && w*h<=4*MiB)
    return new Blob([bytes],{type:'image/'+type})
}

export function audioTags(input){ return parse(input,false) }
function parse(input,movie){
  if(!(input instanceof Uint8Array)) return {}
  const b=input.subarray(0,4*MiB),result={}
  const deadline=performance.now()+60
  let budget=2048,front=false,pictures=0
  function step(){
    if(--budget<0 || performance.now()>deadline) throw Error()
  }
  function text(field,bytes,encoding='utf-8'){
    if(!field || result[field] || bytes.length>4096) return
    let value=new TextDecoder(encoding).decode(bytes).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').trim()
    if(field==='year') value=/^\d{4}\b/.exec(value)?.[0]
    if(value) result[field]=Array.from(value).slice(0,160).join('')
  }
  function image(kind,bytes){
    if(front || (result.cover && kind!==3) || ++pictures>8) return
    const cover=safeCover(bytes)
    if(cover){ result.cover=cover;front=kind===3 }
  }
  function picture(block){
    const kind=u32(block,0)
    let p=8+u32(block,4)
    p+=4+u32(block,p)+16
    if(p+4+u32(block,p)===block.length) image(kind,block.subarray(p+4))
  }
  function comments(data){
    let p=4+le(data,0)
    const count=le(data,p)
    p+=4
    for(let i=0;i<count;i++){
      step()
      const size=le(data,p)
      p+=4
      if(!(p+size<=data.length)) return
      const value=data.subarray(p,p+size)
      p+=size
      const equal=value.subarray(0,32).indexOf(61)
      if(equal<1) continue
      const key=ascii(value,0,equal).toUpperCase(),raw=value.subarray(equal+1)
      if(key==='METADATA_BLOCK_PICTURE' && !front && raw.length<=2800000){
        if(++pictures>8) return
        try{
          const decoded=atob(new TextDecoder().decode(raw))
          const bytes=new Uint8Array(decoded.length)
          for(let j=0;j<bytes.length;j++){
            if(j%65536===0) step()
            bytes[j]=decoded.charCodeAt(j)
          }
          picture(bytes)
        }catch{ /* Ignore malformed optional pictures. */ }
      }else text(({TITLE:'title',ARTIST:'artist',ALBUM:'album',DATE:'year',YEAR:'year'})[key],raw)
    }
  }
  function id3(){
    const version=b[3]
    if(![3,4].includes(version) || b[5]!==0) return
    const end=Math.min(b.length,10+sync(b,6))
    for(let p=10;p+10<=end;){
      step()
      const key=ascii(b,p,4),size=(version===4?sync:u32)(b,p+4),flags=b[p+9]
      p+=10
      if(!(size>0 && p+size<=end)) return
      const data=b.subarray(p,p+size)
      p+=size
      if(flags || data[0]>3) continue
      if(key==='APIC'){
        let i=data.subarray(1,128).indexOf(0)+2
        if(i<2) continue
        const kind=data[i++],width=[1,2].includes(data[0])?2:1
        for(const stop=Math.min(data.length,i+4096);i<stop;i+=width){
          if(!data[i] && (width===1 || !data[i+1])){
            image(kind,data.subarray(i+width))
            break
          }
        }
      }else{
        const encoding=['windows-1252',u16(data,1)===0xfeff?'utf-16be':'utf-16le','utf-16be','utf-8'][data[0]]
        text(({TIT2:'title',TPE1:'artist',TALB:'album',TYER:'year',TDRC:'year'})[key],data.subarray(1),encoding)
      }
    }
  }
  function mp4(start,end,depth=0,parent=''){
    if(depth>6) return
    for(let p=start;p+8<=end;){
      step()
      const size=u32(b,p),key=ascii(b,p+4,4)
      if(size<8) return
      const limit=Math.min(end,p+size)
      if(key==='data' && size>=16 && limit===p+size){
        const raw=b.subarray(p+16,limit)
        if(parent==='covr') image(3,raw)
        else text(({'©nam':'title','©ART':'artist','©alb':'album','©day':'year'})[parent],raw)
      }else if(['moov','udta','meta','ilst','covr','©nam','©ART','©alb','©day'].includes(key)){
        mp4(p+(key==='meta'?12:8),limit,depth+1,key)
      }
      p+=size
    }
  }
  function ogg(){
    const serial=le(b,14)
    let length=0,parts=[]
    for(let p=0;p+27<=b.length && ascii(b,p,4)==='OggS';){
      step()
      if(b[p+4]!==0 || le(b,p+14)!==serial || !!(b[p+5]&1)!==!!length) return
      const count=b[p+26],table=p+27
      p=table+count
      if(p>b.length) return
      for(let j=0;j<count;j++){
        const n=b[table+j]
        if(p+n>b.length) return
        parts.push(b.subarray(p,p+n))
        p+=n;length+=n
        if(n===255) continue
        step()
        const packet=new Uint8Array(length)
        let offset=0
        for(const part of parts){packet.set(part,offset);offset+=part.length}
        if(ascii(packet,0,8)==='OpusTags') return comments(packet.subarray(8))
        if(ascii(packet,0,7)==='\x03vorbis') return comments(packet.subarray(7))
        parts=[];length=0
      }
    }
  }
  try{
    if(movie) mp4(0,b.length,1,'moov')
    else if(ascii(b,0,3)==='ID3') id3()
    else if(ascii(b,0,4)==='fLaC'){
      for(let p=4;p+4<=b.length;){
        step()
        const type=b[p]&127,last=b[p]&128,end=p+4+u24(b,p+1)
        if(end>b.length) break
        const block=b.subarray(p+4,end)
        if(type===6) picture(block)
        if(type===4) comments(block)
        if(last) break
        p=end
      }
    }else if(ascii(b,4,4)==='ftyp') mp4(0,b.length)
    else if(ascii(b,0,4)==='OggS') ogg()
    step()
    return result
  }catch{return {}}
}

// A range reader returns authenticated bytes at an absolute offset. Follow only
// the declared top-level box chain. An mdat payload can contain arbitrary "moov".
export async function readAudioTags(size,read){
  if(!Number.isSafeInteger(size) || size<8) return {}
  let offset=0
  for(let i=0;i<64 && offset+8<=size;i++){
    const header=await read(offset,8)
    if(header.length<8) return {}
    const type=ascii(header,4,4)
    if(i===0 && type!=='ftyp') return audioTags(await read(0,Math.min(size,4*MiB)))
    let length=u32(header,0),width=8
    if(length===1){
      width=16
      if(offset+16>size) return {}
      const extended=await read(offset+8,8)
      length=u32(extended,0)*2**32+u32(extended,4)
    }else if(!length) length=size-offset
    if(!Number.isSafeInteger(length) || length<width || length>size-offset) return {}
    if(type==='moov'){
      const count=length-width
      if(!count || count>4*MiB) return {}
      const body=await read(offset+width,count)
      return body.length===count?parse(body,true):{}
    }
    offset+=length
  }
  return {}
}
