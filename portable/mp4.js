// ISO BMFF fallback for engines without HTMLMediaElement.audioTracks.
// Offsets never move: replace unselected audio trak types with free and
// enable the selected tkhd in a playback-only copy. No sample data is parsed.
const part=4*1024**2, maxMovie=2*part
const languages={fra:'fr',fre:'fr',eng:'en',deu:'de',ger:'de',spa:'es',ita:'it',por:'pt',
  jpn:'ja',kor:'ko',zho:'zh',chi:'zh',ara:'ar',rus:'ru',hin:'hi',nld:'nl',dut:'nl',
  swe:'sv',pol:'pl',tur:'tr',ukr:'uk',dan:'da',fin:'fi',nor:'no',heb:'he',vie:'vi'}
function check(value){if(!value) throw new Error('MP4 incompatible')}
const code=(data,i)=>String.fromCharCode(...new Uint8Array(data.buffer,data.byteOffset+i,4))
function box(data,start,end){
  check(end-start>=8)
  const type=code(data,start+4)
  let length=data.getUint32(start),header=8
  if(length===1){
    check(end-start>=16)
    length=data.getUint32(start+8)*2**32+data.getUint32(start+12)
    header=16
  }else if(!length) length=end-start
  check(length>=header && length<=end-start)
  return {type,start,body:start+header,end:start+length}
}
function children(data,parent){
  const list=[]
  for(let i=parent.body;i<parent.end;){
    check(list.length<256)
    const item=box(data,i,parent.end)
    list.push(item)
    i=item.end
  }
  return list
}
function one(items,type){
  const found=items.filter(item=>item.type===type)
  check(found.length===1)
  return found[0]
}
function parse(bytes,base){
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const movie=children(data,{body:0,end:data.byteLength})
  check(!movie.some(b=>['mvex','cmov','pssh'].includes(b.type)))
  one(movie,'mvhd')
  const audio=[],ids=new Set()
  for(const track of movie.filter(b=>b.type==='trak')){
    check(ids.size<64)
    const fields=children(data,track)
    const tk=one(fields,'tkhd'),version=data.getUint8(tk.body)
    check(version<=1 && tk.end-tk.body>=(version?96:84))
    const id=data.getUint32(tk.body+(version?20:12))
    check(id && !ids.has(id))
    ids.add(id)
    const media=children(data,one(fields,'mdia'))
    const handler=one(media,'hdlr')
    check(handler.end-handler.body>=24)
    const kind=code(data,handler.body+8)
    if(!['soun','vide'].includes(kind)) continue
    const minf=children(data,one(media,'minf'))
    const ref=one(children(data,one(minf,'dinf')),'dref')
    check(ref.end-ref.body>=20 && data.getUint32(ref.body+4)===1)
    const source=box(data,ref.body+8,ref.end)
    check(source.type==='url ' && source.end===ref.end && source.end-source.body===4 &&
      data.getUint32(source.body)===1)
    const table=children(data,one(minf,'stbl'))
    const desc=one(table,'stsd')
    check(desc.end-desc.body>=16 && data.getUint32(desc.body+4)===1)
    const sample=box(data,desc.body+8,desc.end)
    check(sample.end===desc.end && sample.end-sample.body>=8 && data.getUint16(sample.body+6)===1)
    if(kind==='vide'){
      check(['avc1','avc3','hvc1','hev1','vp09','av01','mp4v'].includes(sample.type))
      continue
    }
    const md=one(media,'mdhd'),v=data.getUint8(md.body)
    check(v<=1 && md.end-md.body>=(v?36:24))
    const scale=data.getUint32(md.body+(v?20:12))
    const ticks=v ? data.getUint32(md.body+24)*2**32+data.getUint32(md.body+28) : data.getUint32(md.body+16)
    check(scale && Number.isSafeInteger(ticks) && ticks>0)
    const packed=data.getUint16(md.body+(v?32:20))
    const iso=String.fromCharCode(...[10,5,0].map(n=>96+((packed>>n)&31)))
    const language=/^[a-z]{3}$/.test(iso) && iso!=='und' ? languages[iso]||iso : ''
    check(['mp4a','alac','ac-3','ec-3','Opus','fLaC'].includes(sample.type))
    const text=bytes.subarray(handler.body+24,Math.min(handler.end,handler.body+152))
    const name=new TextDecoder().decode(text).split('\0')[0].trim()
    const label=name && !/^(?:SoundHandler|AudioHandler)$/i.test(name) && !/[\p{Cc}\p{Cf}]/u.test(name)
      ? name : 'Piste '+(audio.length+1)
    const flags=data.getUint8(tk.body+3)
    audio.push({typeAt:base+track.start+4,flagsAt:base+tk.body+3,flags,
      details:{label,language,enabled:!!(flags&1),duration:ticks/scale}})
  }
  check(audio.length>=2)
  return audio
}

export async function inspectMp4(session,entry,file,signal,prefix=new Map()){
  const {size,id}=entry
  if(!Number.isSafeInteger(size) || size<32 || size>2*1024**4 || !/\.(mp4|m4a|m4v)$/i.test(entry.name)) return null
  let cached,index=-1,reads=0
  const stop=signal||new AbortController().signal
  function active(){stop.throwIfAborted();check(!session.locked)}
  function drop(){cached=null}
  async function read(offset,length){
    active()
    check(length>=0 && length<=maxMovie && offset+length<=size)
    if(file){
      check(file.size===size)
      const bytes=new Uint8Array(await file.slice(offset,offset+length).arrayBuffer())
      active()
      return bytes
    }
    const result=new Uint8Array(length)
    for(let n=0;n<length;){
      const pos=offset+n,i=Math.floor(pos/part)
      if(i!==index){
        drop()
        check(++reads<=6)
        index=i
        cached=prefix.get(i)
        if(!cached){
          for await(const block of session.chunks(id,i,{signal:stop})){
            cached=block
            break
          }
        }
        active()
        check(cached instanceof Uint8Array && cached.length===Math.min(part,size-i*part))
      }
      const start=pos%part,take=Math.min(length-n,cached.length-start)
      result.set(cached.subarray(start,start+take),n)
      n+=take
    }
    return result
  }
  try{
    let movie,mdat=false,count=0
    for(let offset=0;offset<size;){
      check(++count<=64)
      const head=await read(offset,Math.min(16,size-offset))
      const item=box(new DataView(head.buffer),0,size-offset)
      if(!offset) check(item.type==='ftyp')
      check(!['moof','mfra','pssh','sidx'].includes(item.type))
      if(item.type==='moov'){
        check(!movie && item.end<=maxMovie)
        movie={start:offset+item.body,length:item.end-item.body}
      }
      if(item.type==='mdat') mdat=true
      offset+=item.end
    }
    check(movie && mdat)
    const bytes=await read(movie.start,movie.length)
    const tracks=parse(bytes,movie.start)
    function changes(index){
      active()
      check(Number.isInteger(index)&&index>=0&&index<tracks.length)
      return tracks.map((track,i)=>i===index
        ? [track.flagsAt,Uint8Array.of(track.flags|3)]
        : [track.typeAt,Uint8Array.of(102,114,101,101)])
    }
    return {
      audio:tracks.map(t=>t.details),
      blob(index){
        check(file)
        const parts=[]
        let start=0
        for(const [offset,value] of changes(index)){
          parts.push(file.slice(start,offset),value)
          start=offset+value.length
        }
        return new Blob([...parts,file.slice(start)],{type:/\.m4a$/i.test(entry.name)?'audio/mp4':'video/mp4'})
      },
      patch(index,bytes,offset){
        check(bytes instanceof Uint8Array && Number.isSafeInteger(offset) && offset>=0 && offset+bytes.length<=size)
        let result=bytes
        for(const [at,value] of changes(index)){
          const from=Math.max(offset,at),to=Math.min(offset+bytes.length,at+value.length)
          if(to<=from) continue
          if(result===bytes) result=new Uint8Array(bytes)
          result.set(value.subarray(from-at,to-at),from-offset)
        }
        return result
      }
    }
  }catch(error){stop.throwIfAborted();return null}
  finally{drop()}
}
