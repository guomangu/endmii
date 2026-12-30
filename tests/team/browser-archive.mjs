// Offline only. The browser server has no release endpoint.
import {createHash,createPublicKey,randomBytes} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdtempSync,openSync,
  readSync,rmSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {browserState,reserveImage} from './browser-state.mjs'
import {openStore} from './store.mjs'

const max=128*1024*1024
function check(ok){
  if(!ok) throw Error('Archive collaborative refusée.')
}

function readImage(fd,path){
  const stat=fstatSync(fd),current=lstatSync(path)
  check(stat.isFile() && stat.nlink===1 && stat.dev===current.dev && stat.ino===current.ino &&
    stat.size>=512 && stat.size<=max)
  const bytes=Buffer.alloc(stat.size)
  for(let offset=0;offset<bytes.length;){
    const count=readSync(fd,bytes,offset,bytes.length-offset,offset)
    check(count>0)
    offset+=count
  }
  return bytes
}

function locked(directory,staging,run){
  const state=browserState({directory,create:false},staging)
  const path=fileURLToPath(state.path)
  let db,fd,freezeDigest
  const store=openStore(state.path,{...state,prepare(connection){
    state.prepare(connection)
    db=connection
  },changed(){
    // reconcileRestore calls this inside the same transaction as quarantine.
    if(freezeDigest) mark(db,'frozen',freezeDigest)
    state.changed()
  }})
  try{
    state.ready()
    check(state.selective && db.prepare('PRAGMA journal_mode').get().journal_mode==='delete')
    check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get())
    const row=db.prepare(`SELECT org,space,doc,epoch,blocked,publicKey FROM documents JOIN devices
      USING(org,space,doc) WHERE device='admin' AND role='admin' AND revoked=0`).get()
    check(row && row.org==='atelier' && (row.space==='essai' || /^s_[a-f0-9]{32}$/.test(row.space)) && !row.blocked &&
      Number.isSafeInteger(row.epoch) && row.epoch>0)
    const {doc,epoch,publicKey}=row
    const key=createPublicKey(publicKey)
    check(key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===publicKey)
    // Closing another descriptor for this inode can drop POSIX SQLite locks.
    // Keep the descriptor open until after store.close().
    fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW)
    const image=()=>({doc,epoch,publicKey,bytes:readImage(fd,path)})
    const quarantined=()=>!!db.prepare('SELECT 1 FROM quarantine WHERE active=1').get()
    const isolated=()=>check(quarantined() && !db.prepare('SELECT 1 FROM invitations WHERE active=1').get())
    function freeze(digest){
      freezeDigest=digest
      try{store.reconcileRestore()}finally{freezeDigest=undefined}
      isolated()
    }
    return run({db,state,store,image,quarantined,isolated,freeze})
  }finally{
    try{store.close()}finally{if(fd!==undefined) closeSync(fd)}
  }
}

function flushDirectory(path){
  const fd=openSync(path,constants.O_DIRECTORY|constants.O_RDONLY|constants.O_NOFOLLOW)
  try{ fsyncSync(fd) }finally{ closeSync(fd) }
}
function writeImage(bytes,directory,staging){
  const path=fileURLToPath(reserveImage(directory,staging))
  const fd=openSync(path,constants.O_WRONLY|constants.O_NOFOLLOW)
  try{
    check(fstatSync(fd).size===0)
    writeFileSync(fd,bytes)
    fsyncSync(fd)
  }finally{closeSync(fd)}
  flushDirectory(directory)
  flushDirectory(dirname(directory))
}
function staged(bytes,run){
  const root=mkdtempSync(join(tmpdir(),'team-archive-'))
  try{
    const directory=join(root,'stage')
    writeImage(bytes,directory,true)
    return locked(directory,true,run)
  }finally{ rmSync(root,{recursive:true,force:true}) }
}

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
function markerSQL(phase,digest){
  check(['active','frozen'].includes(phase) && typeof digest==='string' && /^[0-9a-f]{64}$/.test(digest))
  return `CREATE TABLE archive_handoff(phase TEXT PRIMARY KEY CHECK(phase='${phase}'),digest TEXT NOT NULL CHECK(digest='${digest}')) STRICT`
}
function mark(db,phase,digest){
  db.exec('DROP TABLE IF EXISTS archive_handoff')
  db.exec(markerSQL(phase,digest))
  db.prepare('INSERT INTO archive_handoff VALUES(?,?)').run(phase,digest)
}

export function handoffState(directory,digest){
  return locked(directory,false,({db,image,quarantined,isolated})=>{
    const phase=quarantined()?'frozen':'active'
    const schema=markerSQL(phase,digest)
    const marker=db.prepare("SELECT sql FROM sqlite_schema WHERE name='archive_handoff'").get()
    if(phase==='frozen') isolated()
    if(!marker){
      check(phase==='frozen' && hash(image().bytes)===digest)
      checkStamp(db)
      return 'ready'
    }
    check(marker.sql===schema && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='archive_capture'").get())
    const rows=db.prepare('SELECT phase,digest FROM archive_handoff LIMIT 2').all()
    check(rows.length===1 && rows[0].phase===phase && rows[0].digest===digest)
    return phase
  })
}

function original(directory,run){
  return locked(directory,false,({image,quarantined,freeze})=>{
    check(!quarantined())
    return run(image(),freeze)
  })
}

export function withOriginal(directory,verify){
  return original(directory,source=>verify(source))
}

function checkStamp(db){
  const rows=db.prepare('SELECT stamp FROM archive_capture LIMIT 2').all()
  check(rows.length===1 && rows[0].stamp.length===32)
}

export function capture(directory,freeze=false,beforeFreeze){
  check(typeof freeze==='boolean' && (!freeze || typeof beforeFreeze==='function'))
  return original(directory,(source,freezeSource)=>{
    const sourceDigest=createHash('sha256').update(source.bytes).digest('hex')
    const copy=staged(source.bytes,({db,state,store,image,isolated})=>{
      store.reconcileRestore()
      isolated()
      // Embed the nonce in the constraint as well as the row. The existing
      // integrity receipt includes the complete sqlite_schema SQL.
      const nonce=randomBytes(32)
      db.exec('BEGIN EXCLUSIVE')
      try{
        db.exec('DROP TABLE IF EXISTS archive_handoff')
        db.exec(`CREATE TABLE archive_capture(stamp BLOB PRIMARY KEY CHECK(stamp=X'${nonce.toString('hex')}')) STRICT`)
        db.prepare('INSERT INTO archive_capture VALUES(?)').run(nonce)
        state.changed()
        db.exec('COMMIT')
      }catch(error){
        if(db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
      checkStamp(db)
      const result=image()
      check(result.doc===source.doc && result.epoch===source.epoch && result.publicKey===source.publicKey)
      return {...result,sourceDigest}
    })
    if(freeze){
      const digest=hash(copy.bytes)
      const saved=beforeFreeze(copy)
      check(saved!==false && typeof saved?.then!=='function')
      check(digest===hash(copy.bytes))
      freezeSource(digest)
    }
    return copy
  })
}

export function install(bytes,directory){
  check(bytes instanceof Uint8Array && bytes.length>=512 && bytes.length<=max)
  const copy=Buffer.from(bytes)
  staged(copy,({db,isolated,image})=>{
    checkStamp(db)
    isolated()
    check(copy.equals(image().bytes))
  })
  // No unquarantined image is ever written to the destination.
  writeImage(copy,directory,false)
}

export function release(directory,verify){
  return locked(directory,false,({db,state,image,isolated})=>{
    db.exec('BEGIN EXCLUSIVE')
    try{
      isolated()
      checkStamp(db)
      const input=image()
      check(verify(input)===true && input.bytes.equals(image().bytes))
      db.exec('DROP TABLE archive_capture')
      mark(db,'active',hash(input.bytes))
      check(db.prepare('DELETE FROM quarantine WHERE active=1').run().changes===1)
      state.changed()
      db.exec('COMMIT')
    }catch(error){
      if(db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  })
}
