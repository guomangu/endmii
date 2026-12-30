// Offline only. The relay receives neither the kit directory nor the private key.
import {createHash,createPublicKey,randomBytes,sign,verify} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {backupAdmin,withTrustLock,readFlow,writeFlow} from './browser-rotate.mjs'
import {capture,install,release,handoffState} from './browser-archive.mjs'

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
  return validateManifest(witness,historical,epoch=>backupAdmin(kits,epoch,historical))
}

function validateManifest(witness,historical,authority){
  const {v,id,doc,epoch,createdAt,digest,signature}=JSON.parse(witness)
  const fields={v,id,doc,epoch,createdAt,digest}
  check(v===1 && [id,doc,digest].every(value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)))
  const now=Date.now()
  check(Number.isSafeInteger(createdAt) && createdAt>0 && createdAt<=now && (historical || now-createdAt<86400000))
  const admin=authority(epoch,doc)
  check(doc===admin.doc && typeof signature==='string' && signature.length===88 &&
    witness.equals(encode({...fields,signature})) && Buffer.from(signature,'base64').toString('base64')===signature &&
    verify(null,signed(fields),admin.publicKey,Buffer.from(signature,'base64')))
  return {...fields,publicKey:admin.publicKey}
}

// Historical copies may be inspected or installed in quarantine even if the
// administrator has rotated keys since. This never authorizes activation.
export function verifyArchive(kits,source){
  directory(kits)
  return verifiedImage(source,witness=>validate(kits,witness,true))
}

export function verifyRescueArchive(archive,publicKey,manifestBase64){
  check(typeof publicKey==='string' && typeof manifestBase64==='string')
  const key=createPublicKey(publicKey)
  check(key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===publicKey)
  const {bytes,doc,epoch}=verifiedImage(archive,witness=>{
    check(witness.toString('base64')===manifestBase64)
    return validateManifest(witness,true,(_,doc)=>({doc,publicKey}))
  })
  return {bytes,doc,epoch,publicKey}
}

function verifiedImage(source,authenticate){
  directory(source)
  const files=readdirSync(source).sort()
  check(files.length===2 && files[0]==='archive.sqlite' && files[1]==='manifest.json')
  const witness=read(join(source,'manifest.json'))
  const {digest:expected,doc,epoch,publicKey}=authenticate(witness)
  check(Number.isSafeInteger(epoch) && epoch>=1 && epoch<=13)
  const bytes=read(join(source,'archive.sqlite'),max)
  check(digest(bytes)===expected)
  return {bytes,doc,epoch,publicKey,manifestBase64:witness.toString('base64')}
}

const freezeReceipt=witness=>encode(['GUUU-team-source-frozen-v1',digest(witness)])

// The journal is private to the trusted workstation. Bind a reservation to
// both the canonical path and the actual SQLite file, not just its contents.
function binding(directoryPath,file){
  directory(directoryPath)
  const stat=lstatSync(join(directoryPath,file),{bigint:true})
  check(stat.isFile() && stat.nlink===1n)
  return digest(encode([directoryPath,String(stat.dev),String(stat.ino)]))
}
const flowPayload=record=>encode(['GUUU-team-handoff-v1',record])
function recordFlow(kits,admin,record){
  const signature=sign(null,flowPayload(record),admin.privateKey).toString('base64')
  writeFlow(kits,{...record,signature})
}
function verifiedFlow(kits){
  const stored=readFlow(kits)
  if(stored===null) return null
  const {signature,...record}=stored
  const admin=backupAdmin(kits,record.epoch,true)
  check(record.doc===admin.doc && typeof signature==='string' &&
    verify(null,flowPayload(record),admin.publicKey,Buffer.from(signature,'base64')))
  return record
}

export function backup(mode,kits,source,destination,checkpoint=()=>{}){
  check(['save','transfer','restore','activate','resume-transfer','resume-activate'].includes(mode))
  const opening=mode==='activate' || mode==='resume-activate'
  check(opening ? destination===undefined : typeof destination==='string')
  // Never create an archive, destination or lock inside another input.
  const paths=opening?[kits,source]:[kits,source,destination]
  for(const [index,path] of paths.entries()){
    check(isAbsolute(path) && resolve(path)===path)
    check(paths.every((other,i)=>index===i || path!==other && !path.startsWith(other+sep)))
  }
  directory(kits)
  const current=join(kits,'.backup-current.json')
  const origin=join(kits,'.backup-origin.json')
  return withTrustLock(kits,()=>{
    if(mode==='restore'){
      install(verifyArchive(kits,source).bytes,destination)
      return
    }
    let flow=verifiedFlow(kits)
    if(mode==='save' || mode==='transfer'){
      check(!flow || flow.phase==='done' && flow.target===binding(source,'team.sqlite'))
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
        if(mode==='transfer'){
          flow={phase:'freezing',doc,epoch,witness:digest(witness),image:fields.digest,
            source:binding(source,'team.sqlite'),archive:binding(destination,'archive.sqlite')}
          recordFlow(kits,admin,flow)
        }
        return true
      }
      if(mode==='save') return persist(capture(source))
      capture(source,true,persist)
      checkpoint('frozen')
    }
    check(flow)
    if(mode==='transfer' || mode==='resume-transfer'){
      check(['freezing','frozen'].includes(flow.phase))
      check(flow.source===binding(source,'team.sqlite') && flow.archive===binding(destination,'archive.sqlite'))
      const witness=read(current)
      const manifest=validate(kits,witness)
      check(flow.witness===digest(witness) && manifest.digest===flow.image &&
        read(join(destination,'manifest.json')).equals(witness) &&
        digest(verifyArchive(kits,destination).bytes)===flow.image &&
        handoffState(source,flow.image)==='frozen')
      const admin=backupAdmin(kits,flow.epoch)
      const signature=sign(null,freezeReceipt(witness),admin.privateKey)
      if(readdirSync(kits).includes('.backup-origin.json')) check(read(origin,64).equals(signature))
      else{
        check(flow.phase==='freezing')
        write(origin,signature)
        sync(kits)
      }
      recordFlow(kits,admin,{...flow,phase:'frozen'})
      return
    }

    const target=binding(source,'team.sqlite')
    if(mode==='resume-activate'){
      check(flow.target===target && ['activating','consuming','done'].includes(flow.phase))
    }else check(flow.phase==='frozen')
    const admin=backupAdmin(kits,flow.epoch)
    const state=handoffState(source,flow.image)
    if(flow.phase==='done'){
      check(state==='active')
      return
    }
    if(flow.phase!=='consuming'){
      const witness=read(current)
      const manifest=validate(kits,witness)
      check(digest(witness)===flow.witness && manifest.digest===flow.image &&
        verify(null,freezeReceipt(witness),manifest.publicKey,read(origin,64)))
      if(state==='ready'){
        // Reserve before changing the destination. Once reserved, the same
        // transfer cannot be presented to another restored database.
        if(flow.phase==='frozen'){
          flow={...flow,phase:'activating',target}
          recordFlow(kits,admin,flow)
        }
        release(source,({bytes,doc,epoch,publicKey})=>{
          check(read(current).equals(witness) && binding(source,'team.sqlite')===target)
          return manifest.doc===doc && manifest.epoch===epoch &&
            manifest.publicKey===publicKey && digest(bytes)===manifest.digest
        })
        checkpoint('active')
      }else check(state==='active' && flow.phase==='activating')
      flow={...flow,phase:'consuming'}
      recordFlow(kits,admin,flow)
    }
    check(handoffState(source,flow.image)==='active')
    const names=readdirSync(kits)
    if(names.includes('.backup-origin.json')){
      const witness=read(current)
      check(digest(witness)===flow.witness && verify(null,freezeReceipt(witness),admin.publicKey,read(origin,64)))
      unlinkSync(origin)
      sync(kits)
    }
    if(names.includes('.backup-current.json')){
      check(digest(read(current))===flow.witness)
      unlinkSync(current)
      sync(kits)
    }
    recordFlow(kits,admin,{...flow,phase:'done'})
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.argv.length===(['activate','resume-activate'].includes(process.argv[2])?5:6))
    backup(...process.argv.slice(2))
    console.log(process.argv[2]==='transfer'?'Transfert préparé. Source gelée en quarantaine.':'Opération locale validée.')
  }catch{
    console.error('Opération refusée. Vérifiez les dossiers privés, le témoin courant et l’arrêt du relais.')
    process.exitCode=1
  }
}
