// Single-use provisioning process, independent of both HTTP servers.
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdir,realpath,writeFile} from 'node:fs/promises'
import {dirname,isAbsolute,join,resolve} from 'node:path'

const selective=process.argv[2]==='--selective'
const directory=process.argv[selective?3:2]
if(process.argv.length!==(selective?4:3) || !isAbsolute(directory) || resolve(directory)!==directory ||
   await realpath(dirname(directory))!==dirname(directory))
  throw Error('Indiquez un nouveau dossier absolu sous un répertoire personnel.')
await mkdir(directory,{mode:0o700})
const save=(name,value)=>writeFile(join(directory,name+'.json'),JSON.stringify(value),{flag:'wx',mode:0o600})
const hex=()=>randomBytes(32).toString('hex')
const scope={org:'atelier',space:'essai',doc:hex()}
const channelKeys=()=>(selective?[1]:[1,2]).map(epoch=>[epoch,randomBytes(32).toString('base64')])
const keys=channelKeys(),commentKeys=channelKeys(),presenceKeys=channelKeys()
const identities=['admin','alice','bob','reader','commenter','guest'].map(device=>({
  ...scope,device,role:device==='guest'?'commenter':['admin','reader','commenter'].includes(device)?device:'editor',token:hex(),
  ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
    privateKeyEncoding:{type:'pkcs8',format:'pem'}})
}))
const authors=identities.map(({device,publicKey})=>[device,publicKey])
for(const {publicKey,...identity} of identities){
  for(const epoch of selective || ['guest','bob'].includes(identity.device)?[1]:[1,2]){
    await save(identity.device+'-'+epoch,{...identity,...(selective?{selective:true}:{}),authors,keys:keys.slice(0,epoch),commentKeys:commentKeys.slice(0,epoch),presenceKeys:presenceKeys.slice(0,epoch),epoch})
  }
}
// Public directory membership does not grant relay access. Distribute the
// content kit separately only after acceptance of the test invitation.
const guest=identities.find(row=>row.device==='guest')
const card={...scope,device:guest.device,epoch:1,subject:'Camille-test',publicKey:guest.publicKey}
await save('guest-public',card)
await save('guest-identity',{...card,token:guest.token,privateKey:guest.privateKey})
await save('relay',identities.filter(row=>row.device!=='guest').map(({privateKey,...seed})=>selective && seed.device==='admin'?{...seed,selective:true}:seed))
