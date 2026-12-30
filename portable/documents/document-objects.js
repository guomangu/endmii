// Pilot: one in-memory revision, immutable 4 MiB blocks followed by its manifest.
import {seal,unseal,sha256} from '../crypto.js'

const blockSize=4*1024*1024
const maxSize=64*1024*1024
const manifestLimit=64*1024
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
const validId=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const text=(value,max)=>typeof value==='string' && value.length<=max

function check(ok){
  if(!ok) throw Error('Révision documentaire invalide ou incomplète.')
}
function metadata({id,revision,parent,name,folder,format,deleted}){
  check(validId(id) && validId(revision) && (parent===null || validId(parent) && parent!==revision))
  check(text(name,1024) && name.trim() && text(folder,4096) && text(format,256) && format.trim())
  check(typeof deleted==='boolean')
  return {id,revision,parent,name,folder,format,deleted}
}

export function documentObjects({key,space,store,guard}){
  check(typeof space==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(space))
  const root='documents/v1/'+space+'/'
  const manifestPath=(id,revision)=>root+id+'/revisions/'+revision
  const blockPath=(id,revision,i)=>root+id+'/blocks/'+revision+'/'+i
  const context=path=>'GUUU-document-object-v1|'+path

  async function fetchPlain(path,limit,putError){
    guard()
    const object=await store.get(path)
    guard()
    if(!object && putError) throw putError
    check(object?.bytes instanceof Uint8Array && object.bytes.length<=limit+29)
    const plain=await unseal(key,object.bytes,context(path))
    try{ guard(); return plain }
    catch(error){ plain.fill(0); throw error }
  }

  async function create(path,plain){
    guard()
    const cipher=await seal(key,plain,context(path))
    guard()
    try{
      await store.put(path,cipher,{create:true})
    }catch(error){
      guard()
      // A lost acknowledgement or a previous attempt may have left this object.
      // A retry uses a fresh IV, so compare authenticated plaintext at this path.
      const persisted=await fetchPlain(path,plain.length,error)
      try{
        guard()
        if(persisted.length!==plain.length || !persisted.every((v,i)=>v===plain[i])) throw error
      }finally{ persisted.fill(0) }
    }
    guard()
  }

  async function write(input){
    guard()
    const meta=metadata(input)
    const {id,revision}=meta
    check(input.bytes instanceof Uint8Array && input.bytes.length<=maxSize)
    // Snapshot before the first await, including when the caller supplies a Buffer.
    const bytes=new Uint8Array(input.bytes)
    const blocks=[]
    try{
      for(let offset=0;offset<bytes.length;offset+=blockSize){
        const block=bytes.subarray(offset,offset+blockSize)
        const hash=await sha256(block)
        guard()
        await create(blockPath(id,revision,blocks.length),block)
        guard()
        blocks.push(hash)
      }
      // Array position determines the block path. No remote path is trusted.
      const manifest=encoder.encode(JSON.stringify({v:1,...meta,size:bytes.length,blocks}))
      try{
        check(manifest.length<=manifestLimit)
        await create(manifestPath(id,revision),manifest)
        guard()
      }finally{ manifest.fill(0) }
    }finally{ bytes.fill(0) }
  }

  async function read(id,revision){
    guard()
    check(validId(id) && validId(revision))
    const raw=await fetchPlain(manifestPath(id,revision),manifestLimit)
    let manifest
    try{
      guard()
      manifest=JSON.parse(decoder.decode(raw))
    }finally{ raw.fill(0) }
    check(manifest?.v===1 && manifest.id===id && manifest.revision===revision)
    const meta=metadata(manifest)
    const {size,blocks}=manifest
    check(Number.isSafeInteger(size) && size>=0 && size<=maxSize)
    check(Array.isArray(blocks) && blocks.length===Math.ceil(size/blockSize) && blocks.every(validId))
    const bytes=new Uint8Array(size)
    try{
      for(let i=0;i<blocks.length;i++){
        const length=Math.min(blockSize,size-i*blockSize)
        const block=await fetchPlain(blockPath(id,revision,i),length)
        try{
          guard()
          check(block.length===length)
          const hash=await sha256(block)
          guard()
          check(hash===blocks[i])
          bytes.set(block,i*blockSize)
        }finally{ block.fill(0) }
      }
      return {...meta,bytes}
    }catch(error){ bytes.fill(0); throw error }
  }
  return {write,read}
}
