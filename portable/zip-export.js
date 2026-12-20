// ZIP32, method 0 (stored), UTF-8 filenames, no links and no extra fields.
// Only used when the user cannot choose a writable directory.
import {plan,ExportError} from './export-files.js'

const MAX = 128 * 1024 ** 2
const encoder = new TextEncoder()
const crcTable = Uint32Array.from({length:256},(_,value)=>{
  for (let bit=0;bit<8;bit++) value=(value>>>1)^((value&1)?0xedb88320:0)
  return value
})

function check(valid,code='invalid') {
  if (!valid) throw new ExportError(code)
}

// Every member carries its full path. A directory split across archives
// remains extractable even if its explicit directory entry is in part 1.
export function planZip(session,selection) {
  const {tree}=plan(session.view().entries,selection)
  const parts=[]
  let length=22,total=0
  let files=[]
  function flush() {
    check(files.length)
    parts.push({files,length,total,count:files.length,index:parts.length})
    files=[]
    length=22
    total=0
  }
  function add(nodes,prefix) {
    for (const {item,nested} of nodes) {
      const path=prefix+item.name+(nested?'/':'')
      check(!/\p{Cs}/u.test(path))
      const name=encoder.encode(path)
      check(name.length<=65535)
      const size=nested?0:item.size
      const cost=size+30+46+2*name.length
      check(cost+22<=MAX,'limit')
      if(length+cost>MAX || files.length===10000) flush()
      length+=cost
      total+=size
      files.push({item,name,size,path,id:item.id})
      if (nested) add(nested,path)
    }
  }
  add(tree,'')
  flush()
  return parts
}

export async function exportZip(session,selection,control={},part) {
  // Recheck the live tree before allocating or reading a queued part.
  const parts=planZip(session,selection)
  if(!part) check(parts.length===1,'limit')
  const current=parts[part?.index??0]
  if(part) check(current && current.count===part.count && current.files.every((file,i)=>{
    const original=part.files[i]
    return file.id===original.id && file.path===original.path && file.size===original.size
  }),'exists')
  const {files,length,total}=current
  const wait=async()=>{
    control.signal?.throwIfAborted()
    session.signal?.throwIfAborted()
    await control.wait?.()
    control.signal?.throwIfAborted()
    session.signal?.throwIfAborted()
    check(!session.locked,'io')
  }
  await wait()
  const bytes=new Uint8Array(length)
  const view=new DataView(bytes.buffer)
  let cursor=0,done=0
  const u16=n=>{view.setUint16(cursor,n,true);cursor+=2}
  const u32=n=>{view.setUint32(cursor,n,true);cursor+=4}
  function header(file,central) {
    u32(central?0x02014b50:0x04034b50)
    if (central) u16(20)
    u16(20)
    u16(0x800)
    u16(0)
    u16(0)
    u16(33) // 1980-01-01. No metadata about the source device.
    u32(file.crc??0)
    u32(file.size)
    u32(file.size)
    u16(file.name.length)
    u16(0)
    if (central) {
      u16(0)
      u16(0)
      u16(0)
      u32(file.item.folder?16:0)
      u32(file.offset)
    }
    bytes.set(file.name,cursor)
    cursor+=file.name.length
  }
  try {
    control.progress?.(0,total)
    for (const file of files) {
      await wait()
      file.offset=cursor
      header(file,false)
      let crc=0xffffffff, remaining=file.size
      if (!file.item.folder) {
        for await (const chunk of session.chunks(file.item.id,0,control)) {
          await wait()
          check(chunk instanceof Uint8Array && chunk.length>0 && chunk.length<=remaining)
          bytes.set(chunk,cursor)
          for (let i=0;i<chunk.length;i++) crc=(crc>>>8)^crcTable[(crc^chunk[i])&255]
          cursor+=chunk.length
          remaining-=chunk.length
          done+=chunk.length
          control.progress?.(done,total)
          await wait()
        }
      }
      check(remaining===0)
      file.crc=crc^0xffffffff
      view.setUint32(file.offset+14,file.crc,true)
    }
    const start=cursor
    for (const file of files) header(file,true)
    const size=cursor-start
    u32(0x06054b50)
    u16(0)
    u16(0)
    u16(files.length)
    u16(files.length)
    u32(size)
    u32(start)
    u16(0)
    check(cursor===length && total===done)
    await wait()
    return new Blob([bytes],{type:'application/zip'})
  } finally {bytes.fill(0)}
}
