// A detached, authenticated set of notes in PDF user coordinates. No PDF bytes.
import {createKeys,unlockKeys,seal,unseal} from '../crypto.js'

const scope='GUUU-pdf-annotations-v1'
const limit=128*1024
const header=184
function check(ok){
  if(!ok) throw Error('Annotations invalides ou incompatibles avec ce PDF.')
}
function secret(password){
  check(typeof password==='string' && password.length<=4096 &&
    password.isWellFormed() && Array.from(password).length>=12)
}
function geometry(hash,pages){
  check(typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash))
  check(Array.isArray(pages) && pages.length>=1 && pages.length<=20)
  return Array.from(pages,view=>{
    check(Array.isArray(view) && view.length===4)
    const [left,bottom,right,top]=view
    check([left,bottom,right,top].every(Number.isFinite) &&
      left<right && bottom<top && Number.isFinite(right-left) && Number.isFinite(top-bottom))
    return [left,bottom,right,top]
  })
}
function payload(hash,pages,notes){
  check(Array.isArray(notes) && notes.length<=100)
  const entries=Array.from(notes,note=>{
    check(note && Object.keys(note).sort().join() === 'hash,page,text,x,y')
    const {page,x,y,text}=note
    check(note.hash===hash && Number.isInteger(page) && page>=1 && page<=pages.length)
    const [left,bottom,right,top]=pages[page-1]
    check(Number.isFinite(x) && Number.isFinite(y) && x>=left && x<=right && y>=bottom && y<=top)
    check(typeof text==='string' && text.length<=120 && text.trim() &&
      text.isWellFormed() && !/[\x00-\x1f\x7f]/.test(text))
    return {hash,page,x,y,text}
  })
  return {v:1,hash,pages,notes:entries}
}

export async function savePdfNotes({hash,pages,notes},password){
  secret(password)
  const data=payload(hash,geometry(hash,pages),notes)
  const plain=new TextEncoder().encode(JSON.stringify(data))
  try{
    check(header+29+plain.length<=limit)
    const {key,envelope}=await createKeys(password,scope)
    const cipher=await seal(key,plain,scope)
    const file=new Uint8Array(header+cipher.length)
    file.set(envelope)
    file.set(cipher,header)
    return file
  }finally{plain.fill(0)}
}

export async function openPdfNotes(bytes,password,{hash,pages}){
  secret(password)
  check(bytes instanceof Uint8Array && bytes.length>=header+29 && bytes.length<=limit)
  const expected=geometry(hash,pages)
  const file=new Uint8Array(bytes)
  const key=await unlockKeys(file.subarray(0,header),password,scope)
  const plain=await unseal(key,file.subarray(header),scope)
  try{
    const source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain)
    // Rebuild against the caller's PDF, including every page box. Exact
    // comparison rejects unknown versions, extra fields and duplicate keys.
    const data=payload(hash,expected,JSON.parse(source).notes)
    check(JSON.stringify(data)===source)
    return data.notes
  }finally{plain.fill(0)}
}
