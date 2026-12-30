// Single-use provisioning process, independent of both HTTP servers.
import {generateKeyPairSync,randomBytes} from 'node:crypto'
import {mkdir,realpath,writeFile} from 'node:fs/promises'
import {dirname,isAbsolute,join,resolve} from 'node:path'

const directory=process.argv[2]
if(process.argv.length!==3 || !isAbsolute(directory) || resolve(directory)!==directory ||
   await realpath(dirname(directory))!==dirname(directory))
  throw Error('Indiquez un nouveau dossier absolu sous un répertoire personnel.')
await mkdir(directory,{mode:0o700})
const save=(name,value)=>writeFile(join(directory,name+'.json'),JSON.stringify(value),{flag:'wx',mode:0o600})
const hex=()=>randomBytes(32).toString('hex')
const scope={org:'atelier',space:'essai',doc:hex()}
const channelKeys=()=>[1,2].map(epoch=>[epoch,randomBytes(32).toString('base64')])
const keys=channelKeys(),commentKeys=channelKeys(),presenceKeys=channelKeys()
const identities=['admin','alice','bob','reader','commenter'].map(device=>({
  ...scope,device,role:['admin','reader','commenter'].includes(device)?device:'editor',token:hex(),
  ...generateKeyPairSync('ed25519',{publicKeyEncoding:{type:'spki',format:'pem'},
    privateKeyEncoding:{type:'pkcs8',format:'pem'}})
}))
const authors=identities.map(({device,publicKey})=>[device,publicKey])
for(const {publicKey,...identity} of identities){
  for(const epoch of identity.device==='bob'?[1]:[1,2]){
    await save(identity.device+'-'+epoch,{...identity,authors,keys:keys.slice(0,epoch),commentKeys:commentKeys.slice(0,epoch),presenceKeys:presenceKeys.slice(0,epoch),epoch})
  }
}
await save('relay',identities.map(({privateKey,...seed})=>seed))
