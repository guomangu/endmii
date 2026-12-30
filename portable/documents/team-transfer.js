import {createKeys,unlockKeys,seal,unseal,randomId} from '../crypto.js'
import {decodeRich,encodeRich} from './rich.js'
import {decodeText} from './text.js'

const scope='GUUU-personal-to-team-v1'
const toTeam='GUUU-personal-rich-to-team-v1'
const fromTeam='GUUU-team-rich-to-personal-v1'
const textFromTeam='GUUU-team-text-to-personal-v1'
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

function richDocument(input){
  const rich=decodeRich(encodeRich(input))
  const {blocks,title,comments}=rich
  if(comments.length || blocks.length<1 || blocks.length>128 || title.includes('\r'))
    throw Error('Document riche incompatible : 1 à 128 blocs, sans commentaires ni retours CR.')
  let remaining=64000
  for(const block of blocks){
    let values
    if(block.type==='paragraph' || block.type==='heading') values=[block.text]
    else if(block.type==='list' && block.items.length===3) values=block.items
    else if(block.type==='table' && block.rows.length===2 && block.rows[0].length===2) values=block.rows.flat()
    else throw Error('Bloc incompatible : titres, paragraphes, listes de trois éléments et tableaux 2 × 2 uniquement.')
    for(const value of values){
      remaining-=value.length
      if(remaining<0 || value.includes('\r')) throw Error('Texte riche incompatible : 64 000 caractères maximum, sans CR.')
    }
  }
  return rich
}
const opaque=id=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id)
function richName(name){
  check(typeof name==='string' && name.length<=300 && name.isWellFormed() &&
    !/[\x00-\x1f/\\]/.test(name) && name.toLowerCase().endsWith('.guuu.json'))
}
function validateRichTransfer({name,format,revision,rich}){
  richName(name)
  check(format==='rich' && opaque(revision))
  return {name,format,revision,rich:richDocument(rich)}
}
function validateReturn({rich,id}){
  check(opaque(id))
  return {rich:richDocument(rich),id}
}

function validateTeamText(item){
  check(Object.keys(item).sort().join(',')==='format,id,text')
  const {format,id,text}=item
  check(opaque(id) && (format==='txt' || format==='md'))
  check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !/[\0\r]/.test(text))
  return {format,id,text}
}

async function distinctPassword({wrapped,profileScope,guard},password){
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
}

export async function writeTransfer(context,id,revision,password){
  const {docs,guard}=context
  await distinctPassword(context,password)
  guard()
  const history=await docs.history(id)
  guard()
  if(!history.includes(revision)) throw Error('Sélectionnez une version publiée, hors branche.')
  const doc=await docs.read(id,revision)
  guard()
  check(doc.revision===revision && !doc.deleted)
  const {name,format}=doc
  if(format==='rich'){
    richName(name)
    const item=validateRichTransfer({name,format,revision,rich:decodeRich(doc.bytes)})
    return encrypt(item,password,toTeam,guard)
  }
  check(format==='txt' || format==='md')
  const item=validate({name,format,revision,text:decodeText(doc.bytes).text})
  return encrypt(item,password,scope,guard)
}

async function encrypt(item,password,scope,guard){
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

async function decrypt(bytes,password,direction,fallback){
  check(bytes instanceof Uint8Array && bytes.length>=213 && bytes.length<=limit)
  check(typeof password==='string' && password.length>=12 && password.length<=4096)
  const file=new Uint8Array(bytes)
  const envelope=file.subarray(0,184)
  let key
  try{ key=await unlockKeys(envelope,password,direction) }
  catch(error){
    // Preserve the original GUK2 framing and TXT/MD domain. Never retry
    // another direction or reinterpret a successfully unlocked payload.
    if(!fallback || error.name!=='OperationError') throw error
    direction=fallback
    key=await unlockKeys(envelope,password,direction)
  }
  const plain=await unseal(key,file.subarray(184),direction)
  try{
    const json=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(plain)
    const item=JSON.parse(json)
    if(direction===scope) return validate(item)
    const result=direction===toTeam?validateRichTransfer(item):
      direction===textFromTeam?validateTeamText(item):validateReturn(item)
    check(JSON.stringify(result)===json)
    return result
  }finally{plain.fill(0)}
}

export const readTransfer=(bytes,password)=>decrypt(bytes,password,scope,toTeam)
export const readTeamRich=(bytes,password)=>decrypt(bytes,password,fromTeam)

export async function readTeamCopy(bytes,password,context){
  await distinctPassword(context,password)
  context.guard()
  const item=await decrypt(bytes,password,fromTeam,textFromTeam)
  context.guard()
  return item
}

export async function writeTeamText(input,password,guard=()=>{}){
  guard()
  check(typeof password==='string' && Array.from(password).length>=12 && password.length<=4096)
  check(Object.keys(input).sort().join(',')==='format,text')
  return encrypt(validateTeamText({...input,id:randomId()}),password,textFromTeam,guard)
}

export async function writeTeamRich(rich,password,guard=()=>{}){
  guard()
  check(typeof password==='string' && password.length>=12 && password.length<=4096)
  const doc={title:'Document',comments:[],...rich}
  return encrypt(validateReturn({rich:doc,id:randomId()}),password,fromTeam,guard)
}

export function teamImport(preview){
  if(Object.hasOwn(preview,'format')){
    const {format,id,text}=validateTeamText(preview)
    // Protect a leading literal U+FEFF from the text codec's BOM handling.
    const bytes=new TextEncoder().encode(text.startsWith('\uFEFF')?'\uFEFF'+text:text)
    return {name:'Copie équipe.'+format,format,revision:id,bytes,origin:'team-text'}
  }
  const {rich,id}=validateReturn(preview)
  return {name:'Copie équipe.guuu.json',format:'rich',revision:id,bytes:encodeRich(rich)}
}
