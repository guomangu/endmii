// Offline authority only: never copy this directory to the relay or archive.
import {createCipheriv,createDecipheriv,createHash,createPrivateKey,createPublicKey,
  generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,
  readFileSync,readdirSync,realpathSync,renameSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'

const limit=64*1024*1024
const header=Buffer.from('GUUU-PG-AES256GCM-v1\n')
const tables=['organizations','spaces','devices','members','oidc_identities','documents',
  'document_logins','drive_spaces','drive_documents','drive_used_keys','messages','snapshots']
const digest=data=>createHash('sha256').update(data).digest('hex')
const bytes=value=>Buffer.from(JSON.stringify(value))
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const present=file=>lstatSync(file,{throwIfNoEntry:false})
function check(ok){
  if(!ok)throw Error('Archive ou autorité de secours invalide')
}
function protect(fn){
  try{return fn()}catch{throw Error('Contrôle de secours refusé')}
}
function folder(path){
  check(realpathSync(path)===resolve(path))
  const st=lstatSync(path)
  check(st.isDirectory() && st.uid===process.getuid() && (st.mode&0o7777)===0o700)
}
function sync(dir){
  const fd=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function read(file,max=limit){
  folder(dirname(file))
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const st=fstatSync(fd)
    check(st.isFile() && st.nlink===1 && st.uid===process.getuid() && (st.mode&0o7777)===0o600 &&
      st.size>0 && st.size<=max)
    const data=readFileSync(fd)
    check(data.length===st.size)
    return data
  }finally{closeSync(fd)}
}
function publish(file,data,replace=false){
  const dir=dirname(file)
  folder(dir)
  check(data.length>0 && data.length<=limit)
  const tmp=dir+'/.preparing-'+randomBytes(24).toString('hex')
  writeFileSync(tmp,data,{mode:0o600,flag:'wx',flush:true})
  if(replace)renameSync(tmp,file)
  else try{linkSync(tmp,file)}finally{unlinkSync(tmp)}
  sync(dir)
}
function parse(data){
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
  check(bytes(value).equals(data))
  return value
}
function shape(row,names){
  check(row && Object.getPrototypeOf(row)===Object.prototype &&
    Object.keys(row).sort().join(',')===[...names].sort().join(','))
}
function bytea(value,size){
  check(typeof value==='string' && value.startsWith('\\x') &&
    value.length===2+size*2 && /^[0-9a-f]+$/.test(value.slice(2)))
  return [...Buffer.from(value.slice(2),'hex')]
}
function inventory(dump,objects){
  shape(dump,['tables','rights'])
  check(hex(dump.rights))
  shape(dump.tables,tables)
  const counts={}
  for(const name of tables){
    const rows=dump.tables[name]
    check(Array.isArray(rows) && rows.length<=200000 && rows.every(row=>
      row && Object.getPrototypeOf(row)===Object.prototype && Object.keys(row).length>0))
    counts[name]=rows.length
  }
  const expected=new Map()
  for(const row of dump.tables.snapshots){
    if(row.object_sha256===null){check(row.payload!=null);continue}
    check(row.payload===null && row.channel==='text')
    const hash=bytea(row.object_sha256,32)
    const context=['GUUU-object-snapshot-v1',row.org,row.space,row.doc,Number(row.generation),
      'text',Number(row.epoch),Number(row.frontier),row.device,bytea(row.signature,64),hash]
    const key='snapshots/'+digest(bytes(context))+'.bin'
    check(!expected.has(key))
    expected.set(key,row.object_sha256.slice(2))
  }
  check(Array.isArray(objects) && objects.length===expected.size)
  const items=objects.map(item=>{
    shape(item,['key','body'])
    const {key,body}=item
    check(expected.has(key) && typeof body==='string' && body.length<=900000)
    const raw=Buffer.from(body,'base64')
    check(raw.length>=29 && raw.length<=675000 && raw.toString('base64')===body &&
      digest(raw)===expected.get(key))
    expected.delete(key)
    return [key,raw.length,digest(raw)]
  })
  return {counts,items,dump:digest(bytes(dump))}
}

export function createVault(dir){
  return protect(()=>{
    folder(dirname(dir))
    mkdirSync(dir,{mode:0o700})
    const {privateKey,publicKey}=generateKeyPairSync('ed25519')
    publish(dir+'/backup.key',randomBytes(32))
    publish(dir+'/signer.key',privateKey.export({type:'pkcs8',format:'der'}))
    publish(dir+'/verify.pub',publicKey.export({type:'spki',format:'der'}))
    mkdirSync(dir+'/receipts',{mode:0o700})
    sync(dir)
    sync(dirname(dir))
  })
}
function backupKey(dir){
  const key=read(dir+'/backup.key',32)
  check(key.length===32)
  return key
}
export function archive(dir,file,dump,objects){
  return protect(()=>{
    check(resolve(dirname(file))!==resolve(dir))
    const manifest=inventory(dump,objects)
    const plain=bytes({manifest,dump,objects})
    check(plain.length<=limit-header.length-28)
    const key=backupKey(dir)
    try{
      const nonce=randomBytes(12)
      const cipher=createCipheriv('aes-256-gcm',key,nonce)
      cipher.setAAD(header)
      const body=Buffer.concat([cipher.update(plain),cipher.final()])
      publish(file,Buffer.concat([header,nonce,cipher.getAuthTag(),body]))
    }finally{key.fill(0);plain.fill(0)}
  })
}

// A private, append-only receipt pins the latest signed witness. Losing or
// rolling back the entire authority directory cannot be detected locally.
function authority(dir){
  const publicKey=createPublicKey({key:read(dir+'/verify.pub',128),type:'spki',format:'der'})
  check(publicKey.asymmetricKeyType==='ed25519')
  const ledger=dir+'/receipts'
  folder(ledger)
  const count=readdirSync(ledger).length
  const path=dir+'/current.json'
  if(!count){check(!present(path));return {publicKey,path,ledger,count}}
  const raw=read(path)
  check(read(ledger+'/'+count,64).toString()===digest(raw))
  const {statement,signature}=parse(raw)
  check(statement.domain==='GUUU-PG-witness-v1' && statement.serial===count &&
    Number.isSafeInteger(statement.issued) && statement.issued<=Date.now() &&
    verify(null,bytes(statement),publicKey,Buffer.from(signature,'base64')))
  return {publicKey,path,ledger,count,statement}
}
function positions(dump){
  const values={}
  for(const row of dump.tables.spaces)values[JSON.stringify([row.org,row.space])]=[Number(row.epoch)]
  for(const row of dump.tables.members){
    check(typeof row.revoked==='boolean')
    if(row.revoked)values[JSON.stringify(['revoked',row.org,row.space,row.device])]=[1]
  }
  for(const row of dump.tables.drive_documents)values[JSON.stringify(['catalogue',row.org,row.space,row.doc])]=[row.revision]
  for(const row of dump.tables.documents)values[JSON.stringify([row.org,row.space,row.doc])]=
    [Number(row.generation),Number(row.head),Number(row.comment_head)]
  check(Object.values(values).every(list=>list.every(n=>Number.isSafeInteger(n) && n>=0)))
  return values
}
export function witness(dir,dump,{frozen=false}={}){
  return protect(()=>{
    folder(dir)
    shape(dump,['tables','rights'])
    shape(dump.tables,tables)
    check(hex(dump.rights))
    const lock=dir+'/.writing'
    mkdirSync(lock,{mode:0o700})
    try{
      const {publicKey,path,ledger,count,statement:old}=authority(dir)
      const current=positions(dump)
      for(const [scope,marks] of Object.entries(old?.positions??{})){
        check(marks.every((n,i)=>current[scope]?.[i]>=n))
      }
      const statement={domain:'GUUU-PG-witness-v1',frozen,serial:count+1,issued:Date.now(),
        rights:dump.rights,dump:digest(bytes(dump)),positions:current}
      const signer=createPrivateKey({key:read(dir+'/signer.key',128),type:'pkcs8',format:'der'})
      const signature=sign(null,bytes(statement),signer)
      check(verify(null,bytes(statement),publicKey,signature))
      const raw=bytes({statement,signature:signature.toString('base64')})
      check(raw.length<=limit)
      // Interruption between these writes fails closed rather than accepting
      // a stale grant. Do not silently reinitialize the authority.
      publish(ledger+'/'+statement.serial,Buffer.from(digest(raw)))
      publish(path,raw,true)
    }finally{rmdirSync(lock)}
  })
}
function inspect(dir,file,locked){
  return protect(()=>{
    const data=read(file),n=header.length
    check(data.length>n+28 && data.subarray(0,n).equals(header))
    const key=backupKey(dir)
    try{
      const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(n,n+12))
      decipher.setAAD(header)
      decipher.setAuthTag(data.subarray(n+12,n+28))
      const plain=Buffer.concat([decipher.update(data.subarray(n+28)),decipher.final()])
      const value=parse(plain)
      shape(value,['manifest','dump','objects'])
      const {manifest,dump,objects}=value
      check(bytes(inventory(dump,objects)).equals(bytes(manifest)))
      const {statement}=authority(dir)
      check(statement && (locked?statement.frozen===true:!present(dir+'/.writing')) && Date.now()-statement.issued<=86400000 &&
        statement.rights===dump.rights && statement.dump===manifest.dump)
      return {dump,objects}
    }finally{key.fill(0)}
  })
}

export function readArchive(dir,file){
  return inspect(dir,file,false)
}

// Share the exclusive authority lock with witness publication. Quarantine
// persists on process death. Never break or replace a pre-existing lock.
export async function withFrozenArchive(dir,file,run){
  folder(dir)
  const lock=dir+'/.writing'
  mkdirSync(lock,{mode:0o700})
  try{
    const data=inspect(dir,file,true)
    const marker=dir+'/activated-'+authority(dir).count
    check(!present(marker))
    const verify=()=>{
      const {statement}=authority(dir)
      check(statement.frozen===true && Date.now()-statement.issued<=86400000 &&
        statement.dump===digest(bytes(data.dump)))
    }
    const consume=()=>{
      verify()
      publish(marker,Buffer.from(digest(bytes(data.dump))))
    }
    return await run(data,verify,consume)
  }finally{rmdirSync(lock)}
}
