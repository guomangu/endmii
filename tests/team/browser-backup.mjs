// Offline only. The relay receives neither the kit directory nor the private key.
import {createHash,randomBytes,sign,verify} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {backupAdmin,withTrustLock} from './browser-rotate.mjs'
import {capture,install,release} from './browser-archive.mjs'

const max=128*1024*1024
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const encode=value=>Buffer.from(JSON.stringify(value))
const signed=fields=>encode(['GUUU-team-backup-v1',fields])
function check(ok){
  if(!ok) throw Error('Sauvegarde locale refusée.')
}

function directory(path,create=false){
  check(isAbsolute(path) && resolve(path)===path && path!==dirname(path))
  check(realpathSync(dirname(path))===dirname(path))
  const parent=lstatSync(dirname(path))
  check([0,process.getuid(),lstatSync('/').uid].includes(parent.uid) &&
    (!(parent.mode&0o022) || (dirname(path)==='/tmp' && parent.mode&0o1000)))
  if(create) mkdirSync(path,{mode:0o700})
  const stat=lstatSync(path)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}

function read(path,limit=4096){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=fstatSync(fd)
    check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() &&
      (stat.mode&0o7777)===0o600 && stat.size>0 && stat.size<=limit)
    return readFileSync(fd)
  }finally{closeSync(fd)}
}

function write(path,bytes){
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
  try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}
}

function sync(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}

function validate(kits,witness,historical=false){
  const {v,id,doc,epoch,createdAt,digest,signature}=JSON.parse(witness)
  const fields={v,id,doc,epoch,createdAt,digest}
  check(v===1 && [id,doc,digest].every(value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)))
  const now=Date.now()
  check(Number.isSafeInteger(createdAt) && createdAt>0 && createdAt<=now && (historical || now-createdAt<86400000))
  const admin=backupAdmin(kits,epoch,historical)
  check(doc===admin.doc && typeof signature==='string' && signature.length===88 &&
    witness.equals(encode({...fields,signature})) && Buffer.from(signature,'base64').toString('base64')===signature &&
    verify(null,signed(fields),admin.publicKey,Buffer.from(signature,'base64')))
  return {...fields,publicKey:admin.publicKey}
}

// Historical copies may be inspected or installed in quarantine even if the
// administrator has rotated keys since. This never authorizes activation.
export function verifyArchive(kits,source){
  directory(kits)
  directory(source)
  const files=readdirSync(source).sort()
  check(files.length===2 && files[0]==='archive.sqlite' && files[1]==='manifest.json')
  const {digest:expected,doc,epoch,publicKey}=validate(kits,read(join(source,'manifest.json')),true)
  const bytes=read(join(source,'archive.sqlite'),max)
  check(digest(bytes)===expected)
  return {bytes,doc,epoch,publicKey}
}

const freezeReceipt=witness=>encode(['GUUU-team-source-frozen-v1',digest(witness)])

export function backup(mode,kits,source,destination){
  check(['save','transfer','restore','activate'].includes(mode))
  check(mode==='activate' ? destination===undefined : typeof destination==='string')
  // Never create an archive, destination or lock inside another input.
  const paths=mode==='activate'?[kits,source]:[kits,source,destination]
  for(const [index,path] of paths.entries()){
    check(isAbsolute(path) && resolve(path)===path)
    check(paths.every((other,i)=>index===i || path!==other && !path.startsWith(other+sep)))
  }
  directory(kits)
  const current=join(kits,'.backup-current.json')
  const origin=join(kits,'.backup-origin.json')
  return withTrustLock(kits,()=>{
    if(mode==='save' || mode==='transfer'){
      // The ordinary manifest authorizes inspection only. The independent
      // transfer receipt is signed strictly AFTER the source is frozen.
      check(!readdirSync(kits).includes('.backup-origin.json'))
      if(readdirSync(kits).includes('.backup-current.json')) read(current)
      let admin,witness
      function persist({bytes,doc,epoch,publicKey}){
        admin=backupAdmin(kits,epoch)
        check(Buffer.isBuffer(bytes) && bytes.length>0 && bytes.length<=max &&
          admin.doc===doc && admin.publicKey===publicKey)
        const fields={v:1,id:randomBytes(32).toString('hex'),doc,epoch,createdAt:Date.now(),digest:digest(bytes)}
        witness=encode({...fields,signature:sign(null,signed(fields),admin.privateKey).toString('base64')})
        directory(destination,true)
        write(join(destination,'archive.sqlite'),bytes)
        write(join(destination,'manifest.json'),witness)
        sync(destination)
        sync(dirname(destination))
        const stage=join(kits,'.backup-'+fields.id+'.tmp')
        write(stage,witness)
        renameSync(stage,current)
        sync(kits)
        return true
      }
      if(mode==='save') persist(capture(source))
      else{
        capture(source,true,persist)
        write(origin,sign(null,freezeReceipt(witness),admin.privateKey))
        sync(kits)
      }
      return
    }
    if(mode==='restore'){
      install(verifyArchive(kits,source).bytes,destination)
      return
    }
    const witness=read(current)
    const manifest=validate(kits,witness)
    check(verify(null,freezeReceipt(witness),manifest.publicKey,read(origin,64)))
    release(source,({bytes,doc,epoch,publicKey})=>{
      const expected=validate(kits,read(current))
      return expected.id===manifest.id && expected.doc===doc && expected.epoch===epoch &&
        expected.publicKey===publicKey && digest(bytes)===expected.digest
    })
    // Consume only after the durable release. A crash leaves the lock in
    // place so another destination cannot be automatically activated.
    unlinkSync(origin)
    unlinkSync(current)
    sync(kits)
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.argv.length===(process.argv[2]==='activate'?5:6))
    backup(...process.argv.slice(2))
    console.log(process.argv[2]==='transfer'?'Transfert préparé. Source gelée en quarantaine.':'Opération locale validée.')
  }catch{
    console.error('Opération refusée. Vérifiez les dossiers privés, le témoin courant et l’arrêt du relais.')
    process.exitCode=1
  }
}
