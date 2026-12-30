// Offline recovery of read keys only. No signing key or relay credential.
import {createPublicKey} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createKeys,unlockKeys,seal,unseal,sha256} from '../../portable/crypto.js'
import {verifyArchive,verifyRescueArchive} from './browser-backup.mjs'
import {adminKit,readHistory} from './browser-history.mjs'
import {askPassword} from './browser-password.mjs'

const scope='GUUU-team-rescue-v1'
const limit=32768
function check(ok){
  if(!ok) throw Error('Secours chiffré refusé.')
}
function pathCheck(file,archive){
  check(isAbsolute(file) && resolve(file)===file && file.endsWith('.guuu') && !file.startsWith(archive+sep))
  const dir=dirname(file),stat=lstatSync(dir)
  check(realpathSync(dir)===dir && stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}

function minimal({org,space,doc,epoch,device,role,authors,keys,commentKeys,members},verified){
  check(org==='atelier' && (space==='essai'||(typeof space==='string' && /^s_[a-f0-9]{32}$/.test(space))))
  check(doc===verified.doc && epoch===verified.epoch && Number.isSafeInteger(epoch) && epoch>=1 && epoch<=13)
  check(device==='admin' && role==='admin')
  const result={org,space,doc,epoch,device,role,authors,keys,commentKeys}
  const devices=new Set(['admin','alice','bob','reader','commenter'])
  if(members!==undefined){
    check(Array.isArray(members) && members.length>=1 && members.length<=8)
    result.members=members.map(({device,role})=>{
      check(typeof device==='string' && /^g_[a-f0-9]{16}$/.test(device) && !devices.has(device))
      check(['reader','editor','commenter'].includes(role))
      devices.add(device)
      return {device,role}
    })
  }else devices.add('guest')
  check(Array.isArray(authors) && authors.length===devices.size)
  for(const pair of authors){
    check(Array.isArray(pair) && pair.length===2 && devices.delete(pair[0]) && typeof pair[1]==='string')
    const key=createPublicKey(pair[1])
    check(key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===pair[1])
  }
  check(new Map(authors).get('admin')===verified.publicKey)
  const secrets=new Set()
  for(const ring of [keys,commentKeys]){
    check(Array.isArray(ring) && ring.length===epoch)
    ring.forEach((pair,i)=>{
      check(Array.isArray(pair) && pair.length===2 && pair[0]===i+1 && typeof pair[1]==='string')
      const raw=Buffer.from(pair[1],'base64')
      try{check(raw.length===32 && raw.toString('base64')===pair[1] && !secrets.has(pair[1]))}
      finally{raw.fill(0)}
      secrets.add(pair[1])
    })
  }
  return result
}

export async function saveRescue(kits,archive,output,password){
  pathCheck(output,archive)
  check(!output.startsWith(kits+sep) && !lstatSync(output,{throwIfNoEntry:false}))
  const {digest}=await readHistory(kits,archive)
  const verified=verifyArchive(kits,archive)
  const {bytes,doc,epoch,publicKey,manifestBase64}=verified
  check(typeof manifestBase64==='string' && await sha256(bytes)===digest)
  const admin=minimal(adminKit(kits,epoch),verified)
  const {key,envelope}=await createKeys(password,scope)
  const plain=Buffer.from(JSON.stringify({manifestBase64,digest,admin}))
  let encrypted
  try{encrypted=Buffer.concat([envelope,await seal(key,plain,scope)])}
  finally{plain.fill(0)}
  check(encrypted.length<=limit)
  pathCheck(output,archive)
  const fd=openSync(output,constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW|constants.O_WRONLY,0o600)
  try{writeFileSync(fd,encrypted);fsyncSync(fd)}finally{closeSync(fd)}
  const dir=openSync(dirname(output),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(dir)}finally{closeSync(dir)}
  return {bytes,doc,epoch,publicKey,admin}
}

export async function openRescue(file,archive,password){
  pathCheck(file,archive)
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  let encrypted
  try{
    const stat=fstatSync(fd)
    check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && (stat.mode&0o7777)===0o600 &&
      stat.size>213 && stat.size<=limit)
    encrypted=readFileSync(fd)
  }finally{closeSync(fd)}
  const key=await unlockKeys(encrypted.subarray(0,184),password,scope)
  const plain=await unseal(key,encrypted.subarray(184),scope)
  try{
    const {manifestBase64,digest,admin:input}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))
    const publicKey=new Map(input.authors).get('admin')
    const verified=verifyRescueArchive(archive,publicKey,manifestBase64)
    const {bytes,doc,epoch}=verified
    check(await sha256(bytes)===digest)
    const admin=minimal(input,verified)
    check(JSON.stringify({manifestBase64,digest,admin})===new TextDecoder().decode(plain))
    return {bytes,doc,epoch,publicKey,admin}
  }finally{plain.fill(0)}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.argv.length===5)
    await saveRescue(...process.argv.slice(2),await askPassword(true))
    console.log('Secours chiffré créé. Conservez-le séparément de l’archive.')
  }catch{
    console.error('Création du secours chiffré refusée.')
    process.exitCode=1
  }
}
