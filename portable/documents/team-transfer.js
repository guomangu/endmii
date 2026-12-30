import {createKeys,unlockKeys,seal,unseal} from '../crypto.js'
import {decodeText} from './text.js'

const scope='GUUU-personal-to-team-v1'
const limit=512*1024
function check(ok){
  if(!ok) throw Error('Copie TXT ou Markdown invalide. Limite de 64 000 caractères.')
}
function validate(item){
  const {name,format,revision,text}=item
  check(Object.keys(item).sort().join(',')==='format,name,revision,text')
  check(typeof name==='string' && name.length<=300 && name.isWellFormed() &&
    !/[\x00-\x1f/\\]/.test(name) && (format==='txt' || format==='md') &&
    name.toLowerCase().endsWith('.'+format))
  check(typeof revision==='string' && /^[a-f0-9]{64}$/.test(revision))
  check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !/[\0\r]/.test(text))
  return {name,format,revision,text}
}

export async function writeTransfer({docs,wrapped,profileScope,guard},id,revision,password){
  guard()
  check(typeof password==='string' && password.length>=12 && password.length<=4096)
  let distinct=false
  try{ await unlockKeys(wrapped,password,profileScope) }
  catch(error){
    if(error.name!=='OperationError') throw error
    distinct=true
  }
  guard()
  if(!distinct) throw Error('Choisissez un mot de passe différent de celui de votre espace.')
  const history=await docs.history(id)
  guard()
  if(!history.includes(revision)) throw Error('Sélectionnez une version publiée, hors branche.')
  const doc=await docs.read(id,revision)
  guard()
  check(doc.revision===revision && !doc.deleted && (doc.format==='txt' || doc.format==='md'))
  const item=validate({name:doc.name,format:doc.format,revision,text:decodeText(doc.bytes).text})
  const plain=new TextEncoder().encode(JSON.stringify(item))
  try{
    check(plain.length+184+29<=limit)
    const {key,envelope}=await createKeys(password,scope)
    guard()
    const cipher=await seal(key,plain,scope)
    guard()
    const file=new Uint8Array(envelope.length+cipher.length)
    file.set(envelope)
    file.set(cipher,envelope.length)
    return file
  }finally{plain.fill(0)}
}

export async function readTransfer(bytes,password){
  check(bytes instanceof Uint8Array && bytes.length>=213 && bytes.length<=limit)
  check(typeof password==='string' && password.length>=12 && password.length<=4096)
  const file=bytes.slice()
  const key=await unlockKeys(file.subarray(0,184),password,scope)
  const plain=await unseal(key,file.subarray(184),scope)
  try{return validate(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)))}
  finally{plain.fill(0)}
}
