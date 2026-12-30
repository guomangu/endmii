// One exclusive SQLite connection per offline trust directory. SQLite keeps
// the OS lock between commits in exclusive mode, even after a durable write.
import {DatabaseSync} from 'node:sqlite'
import {closeSync,constants,fsyncSync,lstatSync,openSync,readSync,readdirSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const file='.backup-guard.sqlite'
const journal=file+'-journal'
export const guardFiles=Object.freeze([file,journal])
const active=new Map()
const limit=1024*1024
const schema='CREATE TABLE flow(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL) STRICT'
function check(ok){
  if(!ok) throw Error('État de transfert invalide ou non protégé.')
}
function busy(){
  throw Object.assign(Error('Dossier de confiance verrouillé.'),{code:'EEXIST'})
}
function privateFile(path){
  const stat=lstatSync(path)
  check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() && (stat.mode&0o7777)===0o600)
  return stat
}

function prepare(kits){
  check(isAbsolute(kits) && resolve(kits)===kits && realpathSync(kits)===kits && kits!==dirname(kits))
  const uid=process.getuid(),system=lstatSync('/').uid
  for(let path=kits;;path=dirname(path)){
    const stat=lstatSync(path)
    check(stat.isDirectory() && [0,uid,system].includes(stat.uid))
    if(path===kits) check(stat.uid===uid && (stat.mode&0o7777)===0o700)
    else check(!(stat.mode&0o022) || path==='/tmp' && (stat.mode&0o1000))
    if(path===dirname(path)) break
  }
  const files=readdirSync(kits)
  if(files.includes('.backup-lock')) busy()
  const path=join(kits,file)
  const fresh=!files.includes(file)
  if(files.includes(journal)){
    const side=join(kits,journal)
    check(!fresh)
    const stat=privateFile(side)
    if(stat.size){
      const fd=openSync(side,constants.O_RDONLY|constants.O_NOFOLLOW)
      try{
        const prefix=Buffer.alloc(8)
        check(readSync(fd,prefix)===8 && ['0000000000000000','d9d505f920a163d7'].includes(prefix.toString('hex')))
      }finally{closeSync(fd)}
    }
  }
  if(fresh) closeSync(openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600))
  const stat=privateFile(path)
  check(fresh || stat.size>0)
  return {path,fresh}
}

function transaction(db,fn){
  db.exec('BEGIN EXCLUSIVE')
  try{
    fn()
    db.exec('COMMIT')
  }catch(error){
    if(db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function withTrustLock(kits,run){
  if(active.has(kits)) busy()
  const {path,fresh}=prepare(kits)
  const db=new DatabaseSync(pathToFileURL(path).href+'?mode=rw')
  try{
    try{
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL')
      transaction(db,()=>{
        check(db.prepare('PRAGMA journal_mode').get().journal_mode==='delete')
        if(fresh) db.exec(schema)
        const entries=db.prepare('SELECT sql FROM sqlite_schema LIMIT 2').all()
        check(entries.length===1 && entries[0].sql===schema)
        check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok')
      })
    }catch(error){
      if([5,6].includes(error.errcode)) busy()
      throw error
    }
    if(fresh){
      const fd=openSync(kits,constants.O_DIRECTORY|constants.O_RDONLY|constants.O_NOFOLLOW)
      try{fsyncSync(fd)}finally{closeSync(fd)}
    }
    active.set(kits,db)
    return run()
  }finally{
    active.delete(kits)
    db.close()
  }
}

function object(value){
  check(value && typeof value==='object' && !Array.isArray(value))
  return value
}
export function readFlow(kits){
  const db=active.get(kits)
  check(db)
  const row=db.prepare('SELECT value FROM flow WHERE id=1').get()
  if(!row) return null
  check(Buffer.byteLength(row.value)<=limit)
  return object(JSON.parse(row.value))
}

export function writeFlow(kits,value){
  const db=active.get(kits)
  check(db)
  const json=JSON.stringify(object(value))
  check(Buffer.byteLength(json)<=limit)
  object(JSON.parse(json))
  transaction(db,()=>db.prepare('INSERT OR REPLACE INTO flow(id,value) VALUES(1,?)').run(json))
}
