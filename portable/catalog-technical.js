// Display only dimensions and track tags read from the media. A filename,
// editorial language or the presence of a sidecar does not attest a track.
const names=Intl.DisplayNames&&new Intl.DisplayNames(['fr'],{type:'language',fallback:'none'})
const aliases={fre:'fr',ger:'de',dut:'nl',chi:'zh',gre:'el',rum:'ro',cze:'cs'}
function language(code){
  if(typeof code!=='string'||!/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(code)) return
  const base=code.toLowerCase().split('-')[0]
  if(['und','mul','zxx','mis'].includes(base)) return
  try{return names?names.of(aliases[base]||base):base}catch{return}
}
export function technicalLabels(row,file=row){
  const info=row.technical
  const width=info?.width||file?.media?.width||row.media?.width
  const quality=Number.isInteger(width)&&width>0&&width<=16384?
    width>=3840?'4K':width>=1920?'1080p':width>=1280?'720p':'SD':undefined
  const languages=new Set()
  for(const [key,prefix] of [['audio','Audio'],['subtitles','Sous-titres']]){
    if(!Array.isArray(info?.[key])) continue
    for(const code of info[key].slice(0,32)){
      const name=language(code)
      if(name) languages.add(prefix+' · '+name)
    }
  }
  return {quality,languages:[...languages]}
}

// A Drive block is authenticated as a whole. Read only the first one and,
// for a trailing MP4 moov atom, at most two additional blocks.
const blockSize=4*1024**2
const tag=(b,i)=>String.fromCharCode(...b.subarray(i,i+4))
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength)
const check=ok=>{if(!ok) throw Object.assign(Error('En-tête incomplet'),{code:'HEADER'})}
function add(info,type,code){
  const values=info[type]
  if(values&&values.length<32&&language(code)&&!values.includes(code)) values.push(code)
}
function dimensions(info,w,h){
  if(w>0&&h>0&&w<=16384&&h<=16384&&!info.width) Object.assign(info,{width:w,height:h})
}
function matroska(b,info){
  let remaining=4096
  function vint(i,id){
    let mask=128,n=1
    while(mask&&!(b[i]&mask)){mask>>=1;n++}
    check(mask&&i+n<=b.length&&(!id||n<=4))
    let value=id?b[i]:b[i]&(mask-1)
    for(let j=1;j<n;j++) value=value*256+b[i+j]
    return [value,i+n]
  }
  function walk(start,end,level,track){
    for(let i=start;i<end;){
      check(--remaining>0)
      const [id,next]=vint(i,true),[length,p]=vint(next,false)
      if(level===0&&id===0x18538067) return walk(p,Math.min(end,p+length),1)
      if(level===1&&id===0x1f43b675) return
      i=p+length
      check(i<=end)
      if(level===1&&id===0x1654ae6b) return walk(p,i,2)
      if(level===2&&id===0xae){
        const t={}
        walk(p,i,3,t)
        if(t.type===1) dimensions(info,t.width,t.height)
        if(t.type===2||t.type===17) add(info,t.type===2?'audio':'subtitles',t.ietf||t.lang)
      }else if(level===3&&id===0xe0) walk(p,i,4,track)
      else if(level===3&&(id===0x22b59c||id===0x22b59d)&&length<=35)
        track[id===0x22b59c?'lang':'ietf']=new TextDecoder().decode(b.subarray(p,i))
      else if((level===3&&id===0x83||level===4&&(id===0xb0||id===0xba))&&length<=4){
        let number=0
        for(let j=p;j<i;j++) number=number*256+b[j]
        track[id===0x83?'type':id===0xb0?'width':'height']=number
      }
    }
  }
  walk(0,b.length,0)
}
function avi(b,info){
  const d=view(b)
  for(let i=12,n=0;i+12<=b.length&&n++<64;){
    const len=d.getUint32(i+4,true)
    if(tag(b,i)==='LIST'&&tag(b,i+8)==='hdrl'&&len>=52&&i+60<=b.length&&
       tag(b,i+12)==='avih'&&d.getUint32(i+16,true)>=40){
      dimensions(info,d.getUint32(i+52,true),d.getUint32(i+56,true))
      return
    }
    i+=8+len+(len%2)
  }
}
function atom(b,start,end){
  const d=view(b)
  let length=d.getUint32(start),header=8
  if(length===1){length=d.getUint32(start+8)*2**32+d.getUint32(start+12);header=16}
  else if(!length) length=end-start
  check(length>=header&&start+length<=end)
  return {type:tag(b,start+4),start:start+header,end:start+length}
}
function movie(b,info){
  const d=view(b)
  let remaining=2048
  function* children({start,end}){
    for(let i=start;i<end;){
      check(--remaining>0)
      const child=atom(b,i,end)
      yield child
      i=child.end
    }
  }
  for(const track of children({start:0,end:b.length})){
    if(track.type!=='trak') continue
    const parts=[...children(track)]
    const media=parts.find(x=>x.type==='mdia')
    if(!media) continue
    const fields=[...children(media)]
    const handler=fields.find(x=>x.type==='hdlr')
    if(!handler||handler.start+12>handler.end) continue
    const kind=tag(b,handler.start+8)
    if(kind==='vide'){
      const tk=parts.find(x=>x.type==='tkhd')
      if(tk&&tk.end-tk.start>=84) dimensions(info,d.getUint16(tk.end-8),d.getUint16(tk.end-4))
    }else if(['soun','subt','sbtl','text','clcp'].includes(kind)){
      const md=fields.find(x=>x.type==='mdhd')
      if(!md||b[md.start]>1) continue
      const offset=md.start+(b[md.start]===1?32:20)
      if(offset+2>md.end) continue
      const code=d.getUint16(offset)
      add(info,kind==='soun'?'audio':'subtitles',String.fromCharCode(...[10,5,0].map(n=>96+((code>>n)&31))))
    }
  }
}
export async function inspectVideo(session,row,signal){
  const blocks=new Map(),info={version:1,audio:[],subtitles:[]}
  async function block(n){
    signal.throwIfAborted()
    if(blocks.has(n)) return blocks.get(n)
    check(blocks.size<3&&n*blockSize<row.size&&!session.locked)
    for await(const b of session.chunks(row.id,n,{signal,mediaRange:true})){
      blocks.set(n,b)
      signal.throwIfAborted()
      check(b.length===Math.min(blockSize,row.size-n*blockSize))
      return b
    }
    throw Error('Bloc absent')
  }
  async function read(start,length){
    check(length>0&&length<=blockSize&&start+length<=row.size)
    const n=Math.floor(start/blockSize),b=await block(n),i=start%blockSize
    if(i+length<=b.length) return b.subarray(i,i+length)
    const result=new Uint8Array(length)
    result.set(b.subarray(i))
    result.set((await block(n+1)).subarray(0,length-b.length+i),b.length-i)
    return result
  }
  try{
    const b=await block(0)
    if(tag(b,4)==='ftyp'){
      for(let pos=0,n=0;pos+8<=row.size&&n++<128;){
        const head=await read(pos,Math.min(16,row.size-pos))
        const a=atom(head,0,row.size-pos)
        if(a.type==='moov'){
          movie(await read(pos+a.start,a.end-a.start),info)
          break
        }
        pos+=a.end
      }
    }else if(tag(b,0)==='RIFF'&&tag(b,8)==='AVI ') avi(b,info)
    else if(b.length>=4&&view(b).getUint32(0)===0x1a45dfa3) matroska(b,info)
    return info
  }finally{for(const bytes of blocks.values()) bytes.fill(0)}
}
