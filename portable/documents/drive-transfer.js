import {createKeys,unlockKeys,seal,unseal} from '../crypto.js'
import {decodeText} from './text.js'

const scope='GUUU-drive-to-personal-v1'
const metadataLimit=2048
const overhead=184+29+4
export const driveTransferLimit=2*1024*1024+metadataLimit+overhead

function check(ok){
  if(!ok) throw Error('Transfert Drive invalide.')
}
function credentials(password){
  check(typeof password==='string' && password.length<=4096 && password.isWellFormed() &&
    Array.from(password).length>=12)
}
function metadata({name,format,revision}){
  check(typeof name==='string' && name.length<=300 && name.isWellFormed() &&
    !/[\x00-\x1f\x7f/\\]/.test(name) && (format==='txt' || format==='md') &&
    name.toLowerCase().endsWith('.'+format) && name.slice(0,-format.length-1).trim())
  check(typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision))
  return {name,format,revision}
}

// The authenticated payload is a big-endian header length, canonical JSON
// metadata, then the original UTF-8 bytes including any BOM and separators.
export async function writeDriveTransfer(item,password,guard=()=>{}){
  guard()
  credentials(password)
  check(Object.keys(item).sort().join(',')==='bytes,format,name,revision')
  const header=new TextEncoder().encode(JSON.stringify(metadata(item)))
  const {bytes}=item
  check(header.length<=metadataLimit && bytes instanceof Uint8Array && bytes.length<=2*1024*1024)
  const plain=new Uint8Array(4+header.length+bytes.length)
  try{
    new DataView(plain.buffer).setUint32(0,header.length)
    plain.set(header,4)
    plain.set(bytes,4+header.length)
    decodeText(plain.subarray(4+header.length))
    const {key,envelope}=await createKeys(password,scope)
    guard()
    const cipher=await seal(key,plain,scope)
    guard()
    const result=new Uint8Array(envelope.length+cipher.length)
    result.set(envelope)
    result.set(cipher,envelope.length)
    return result
  }finally{plain.fill(0)}
}

export async function readDriveTransfer(file,password,guard=()=>{}){
  guard()
  credentials(password)
  if(file instanceof Blob){
    check(file.size>overhead && file.size<=driveTransferLimit)
    file=new Uint8Array(await file.arrayBuffer())
    guard()
  }
  check(file instanceof Uint8Array && file.length>overhead && file.length<=driveTransferLimit)
  const copy=new Uint8Array(file)
  const key=await unlockKeys(copy.subarray(0,184),password,scope)
  guard()
  const plain=await unseal(key,copy.subarray(184),scope)
  try{
    guard()
    const size=new DataView(plain.buffer,plain.byteOffset,plain.length).getUint32(0)
    check(size>0 && size<=metadataLimit && size+4<=plain.length)
    const header=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain.subarray(4,4+size))
    const item=metadata(JSON.parse(header))
    check(JSON.stringify(item)===header)
    const bytes=plain.subarray(4+size)
    decodeText(bytes)
    return {...item,bytes:bytes.slice()}
  }finally{plain.fill(0)}
}
