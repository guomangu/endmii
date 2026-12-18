// GUUU-share-table-1. Position and generation are authenticated independently
// of the object address. The reader never accepts an arbitrary URL or prefix.
import {randomId,seal,unseal,sha256} from './crypto.js'
import {createShareTicket,getShare,putShare} from './direct-s3.js'

const domain='GUUU-share-table-1', width=256, fanout=64, span=width*fanout
export const maxBlocks=2**21
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
const encode=value=>new TextEncoder().encode(JSON.stringify(value))
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const check=ok=>{if(!ok) throw Error('Table de partage absente, expirée ou modifiée.')}
const reference=ref=>ref && Object.keys(ref).length===3 && hex(ref.id) && hex(ref.signature) && hex(ref.digest)
const size=(total,index,stride)=>Math.min(stride,total-index*stride)
const deadline=ticket=>ticket.issued+ticket.ttl*1000
function active(ticket,signal){
  signal?.throwIfAborted()
  check(Date.now()<deadline(ticket))
}
function context(ticket,generation,kind,index){
  return JSON.stringify([domain,ticket.id,generation,deadline(ticket),kind,index])
}
async function read(key,ticket,generation,kind,index,ref,count,signal){
  active(ticket,signal)
  check(reference(ref) && count>0 && ref.id!==ticket.id)
  const {id,signature,digest}=ref
  const sealed=await getShare({...ticket,id,signature},signal)
  check(sealed.length<=32768 && await sha256(sealed)===digest)
  const clear=await unseal(key,sealed,context(ticket,generation,kind,index))
  try{
    const rows=decode(clear)
    check(Array.isArray(rows) && rows.length===count && rows.every(kind==='group'?reference:hex))
    active(ticket,signal)
    return rows
  }finally{clear.fill(0)}
}

export function signatureReader(key,ticket,table,total){
  check(Number.isSafeInteger(total) && total>=1 && total<=maxBlocks && table?.blocks===total &&
    table.format===domain && hex(table.generation) && Array.isArray(table.groups) &&
    table.groups.length===Math.ceil(total/span) && table.groups.every(reference))
  const {groups,generation}=table
  const pages=Math.ceil(total/width)
  let cachedGroup,cachedPage
  return async (ordinal,signal)=>{
    active(ticket,signal)
    check(Number.isSafeInteger(ordinal) && ordinal>=0 && ordinal<total)
    const page=Math.floor(ordinal/width), group=Math.floor(page/fanout)
    if(cachedPage?.index===page) return cachedPage.rows[ordinal%width]
    const refs=cachedGroup?.index===group?cachedGroup.rows:
      await read(key,ticket,generation,'group',group,groups[group],size(pages,group,fanout),signal)
    cachedGroup={index:group,rows:refs}
    const rows=await read(key,ticket,generation,'page',page,refs[page%fanout],size(total,page,width),signal)
    cachedPage={index:page,rows}
    return rows[ordinal%width]
  }
}

async function write(config,key,ticket,generation,kind,index,rows,signal){
  active(ticket,signal)
  const raw=encode(rows)
  let sealed
  try{sealed=await seal(key,raw,context(ticket,generation,kind,index))}
  finally{raw.fill(0)}
  check(sealed.length<=32768)
  const child=await createShareTicket(config,ticket.prefix,randomId(),ticket.issued,ticket.ttl)
  await putShare(config,child,sealed,signal)
  const ref={id:child.id,signature:child.signature,digest:await sha256(sealed)}
  // Verify the exact read capability before it becomes reachable.
  await read(key,ticket,generation,kind,index,ref,rows.length,signal)
  return ref
}

// Only complete groups are checkpointed. At most one unfinished group is
// repeated. A stale cursor cannot move a group to another root or position.
export async function publishTable({config,key,ticket,files,total,sign,signal,onProgress,
  generation=randomId(),groups=[],checkpoint=async()=>{}}){
  check(Number.isSafeInteger(total) && total>0 && total<=maxBlocks && hex(generation) &&
    Array.isArray(groups) && groups.length<=Math.ceil(total/span))
  const table={format:domain,generation,blocks:total,groups:[...groups]}
  const pages=Math.ceil(total/width)
  let done=0,file=0,offset=0
  for(let group=0;group<Math.ceil(pages/fanout);group++){
    active(ticket,signal)
    const n=size(pages,group,fanout)
    const saved=group<groups.length?
      await read(key,ticket,generation,'group',group,groups[group],n,signal):null
    const refs=[]
    for(let i=0;i<n;i++){
      const index=group*fanout+i, count=size(total,index,width)
      const rows=[]
      for(let j=0;j<count;j++){
        while(file<files.length && offset>=Math.ceil(files[file].size/4194304)){file++;offset=0}
        check(file<files.length)
        if(!saved) rows.push(sign(files[file].id,offset))
        done++;offset++
      }
      if(saved) await read(key,ticket,generation,'page',index,saved[i],count,signal)
      else refs.push(await write(config,key,ticket,generation,'page',index,await Promise.all(rows),signal))
      onProgress({done,total})
      active(ticket,signal)
    }
    if(!saved){
      table.groups.push(await write(config,key,ticket,generation,'group',group,refs,signal))
      await checkpoint(table.groups)
    }
  }
  active(ticket,signal)
  return table
}
