// A detached, authenticated set of notes in PDF user coordinates. No PDF bytes.
import {createKeys,unlockKeys,seal,unseal} from '../crypto.js'

// Keep the original envelope domain. The authenticated payload carries the schema version.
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
function payload(hash,pages,notes,v){
  check(v===1 || v===2)
  let total=0
  check(Array.isArray(notes) && notes.length<=100)
  const entries=Array.from(notes,note=>{
    check(note && Object.getPrototypeOf(note)===Object.prototype)
    const fields=Object.keys(note).sort().join()
    const {page,type,x,y,x2,y2,text}=note
    check(note.hash===hash && Number.isInteger(page) && page>=1 && page<=pages.length)
    const [left,bottom,right,top]=pages[page-1]
    function inside(a,b){
      check(Number.isFinite(a) && Number.isFinite(b) && a>=left && a<=right && b>=bottom && b<=top)
    }
    if(v===2 && type==='ink'){
      check(fields==='hash,page,points,type' && Array.isArray(note.points) &&
        note.points.length>=2 && note.points.length<=512)
      total+=note.points.length
      check(total<=1200)
      const points=Array.from(note.points,point=>{
        check(Array.isArray(point) && point.length===2)
        const [a,b]=point
        inside(a,b)
        return [a,b]
      })
      check(points.some(([a,b])=>a!==points[0][0] || b!==points[0][1]))
      return {hash,page,type,points}
    }
    inside(x,y)
    if(v===2 && type==='highlight'){
      check(fields==='hash,page,type,x,x2,y,y2')
      inside(x2,y2)
      check(x<x2 && y<y2)
      return {hash,page,type,x,y,x2,y2}
    }
    check(fields==='hash,page,text,x,y')
    check(typeof text==='string' && text.length<=120 && text.trim() &&
      text.isWellFormed() && !/[\x00-\x1f\x7f]/.test(text))
    return {hash,page,x,y,text}
  })
  return {v,hash,pages,notes:entries}
}

function encode({hash,pages,notes}){
  const data=payload(hash,geometry(hash,pages),notes,2)
  const plain=new TextEncoder().encode(JSON.stringify(data))
  if(header+29+plain.length>limit){
    plain.fill(0)
    throw Error('Les annotations chiffrées dépassent 128 Kio.')
  }
  return plain
}

export function validatePdfNotes(input){
  encode(input).fill(0)
}

export async function savePdfNotes(input,password){
  secret(password)
  const plain=encode(input)
  try{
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
    const {v,notes}=JSON.parse(source)
    const data=payload(hash,expected,notes,v)
    check(JSON.stringify(data)===source)
    return data.notes
  }finally{plain.fill(0)}
}
