// Trusted workstation only. Emit public coordinates, never the kit itself.
import {createPublicKey} from 'node:crypto'
import {open,realpath} from 'node:fs/promises'
import {constants} from 'node:fs'
import {teamFingerprint} from './browser-state.mjs'

try{
  const path=process.argv[2]
  if(process.argv.length!==3 || await realpath(path)!==path) throw Error()
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await fd.stat()
    if(!stat.isFile() || stat.nlink!==1 || stat.size>16384 ||
       stat.uid!==process.getuid() || (stat.mode&0o7777)!==0o600) throw Error()
    const kit=JSON.parse(await fd.readFile('utf8'))
    const {org,space,doc,device,role}=kit
    if(org!=='atelier' || typeof space!=='string' || !/^(essai|s_[a-f0-9]{32})$/.test(space) ||
       typeof doc!=='string' || !/^[a-f0-9]{64}$/.test(doc) || role!=='admin' || device!=='admin') throw Error()
    const publicKey=new Map(kit.authors).get(device)
    const key=createPublicKey(publicKey)
    if(key.asymmetricKeyType!=='ed25519' || key.export({type:'spki',format:'pem'})!==publicKey ||
       createPublicKey(kit.privateKey).export({type:'spki',format:'pem'})!==publicKey) throw Error()
    console.log(doc+':'+teamFingerprint({org,space,doc,publicKey}))
  }finally{await fd.close()}
}catch{
  console.error('Kit administrateur illisible ou invalide.')
  process.exitCode=1
}
