// Single-use provisioning process, independent of both HTTP servers.
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdir,realpath,writeFile,open} from 'node:fs/promises'
import {dirname,isAbsolute,join,resolve} from 'node:path'

const selective=process.argv[2]==='--selective'
const fresh=selective && process.argv[4]==='--new-space'
const custom=selective && process.argv[4]==='--members'
const directory=process.argv[selective?3:2]
if(process.argv.length!==(custom?6:fresh?5:selective?4:3) || !isAbsolute(directory) || resolve(directory)!==directory ||
   await realpath(dirname(directory))!==dirname(directory))
  throw Error('Indiquez un nouveau dossier absolu sous un répertoire personnel.')
const guests=new Map()
if(custom){
  const file=await open(process.argv[5],'r')
  try{
    const stat=await file.stat()
    if(!stat.isFile() || stat.size>8192) throw Error('Configuration invalide.')
    const rows=JSON.parse(await file.readFile('utf8'))
    if(!Array.isArray(rows) || !rows.length || rows.length>8) throw Error('Liste invalide.')
    const subjects=new Set()
    for(const row of rows){
      if(!row || Object.keys(row).sort().join()!=='role,subject' ||
         typeof row.subject!=='string' || !/^[A-Za-z0-9_-]{1,48}$/.test(row.subject) ||
         subjects.has(row.subject) || !['reader','editor','commenter'].includes(row.role))
        throw Error('Membre invalide ou dupliqué.')
      subjects.add(row.subject)
      guests.set('g_'+randomBytes(8).toString('hex'),row)
    }
    if(guests.size!==rows.length) throw Error('Identité dupliquée.')
  }finally{await file.close()}
}else guests.set('guest',{subject:'Camille-test',role:'commenter'})
await mkdir(directory,{mode:0o700})
const save=(name,value)=>writeFile(join(directory,name+'.json'),JSON.stringify(value),{flag:'wx',mode:0o600})
const hex=()=>randomBytes(32).toString('hex')
const scope={org:'atelier',space:fresh?'s_'+randomBytes(16).toString('hex'):'essai',doc:hex()}
const channelKeys=()=>(selective?[1]:[1,2]).map(epoch=>[epoch,randomBytes(32).toString('base64')])
const keys=channelKeys(),commentKeys=channelKeys(),presenceKeys=channelKeys()
const identities=['admin','alice','bob','reader','commenter',...guests.keys()].map(device=>({
  ...scope,device,role:guests.get(device)?.role ?? (['admin','reader','commenter'].includes(device)?device:'editor'),token:hex(),
  ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
    privateKeyEncoding:{type:'pkcs8',format:'pem'}})
}))
const authors=identities.map(({device,publicKey})=>[device,publicKey])
const members=identities.filter(row=>guests.has(row.device)).map(({device,role,publicKey})=>({
  device,role,subject:guests.get(device).subject,publicKey
}))
const directoryFields=custom?{members}:{}
for(const {publicKey,...identity} of identities){
  if(custom && guests.has(identity.device)) continue
  for(const epoch of selective || ['guest','bob'].includes(identity.device)?[1]:[1,2]){
    await save(identity.device+'-'+epoch,{...identity,...directoryFields,...(selective?{selective:true}:{}),authors,keys:keys.slice(0,epoch),commentKeys:commentKeys.slice(0,epoch),presenceKeys:presenceKeys.slice(0,epoch),epoch})
  }
}
// Public directory membership does not grant relay access. Distribute the
// content kit separately only after acceptance of the test invitation.
for(const {device,role,subject,publicKey} of members){
  const guest=identities.find(row=>row.device===device)
  const card={...scope,device,epoch:1,subject,publicKey,...(custom?{role}:{})}
  await save(device+'-public',card)
  await save(device+'-identity',{...card,token:guest.token,privateKey:guest.privateKey})
}
await save('relay',identities.filter(row=>!guests.has(row.device)).map(({privateKey,...seed})=>
  selective && seed.device==='admin'?{...seed,selective:true,...directoryFields}:seed))
