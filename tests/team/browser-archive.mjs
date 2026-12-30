// Offline only. The browser server has no release endpoint.
import {createPublicKey} from 'node:crypto'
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
  let db,fd
  const store=openStore(state.path,{...state,prepare(connection){
    state.prepare(connection)
    db=connection
  }})
  try{
    state.ready()
    check(state.selective && db.prepare('PRAGMA journal_mode').get().journal_mode==='delete')
    check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get())
    const row=db.prepare(`SELECT org,space,doc,epoch,blocked,publicKey FROM documents JOIN devices
      USING(org,space,doc) WHERE device='admin' AND role='admin' AND revoked=0`).get()
    check(row && row.org==='atelier' && row.space==='essai' && !row.blocked &&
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
    return run({db,state,store,image,quarantined,isolated})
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

export function capture(directory){
  return locked(directory,false,({image,quarantined})=>{
    check(!quarantined())
    const source=image()
    return staged(source.bytes,({store,image,isolated})=>{
      store.reconcileRestore()
      isolated()
      const copy=image()
      check(copy.doc===source.doc && copy.epoch===source.epoch && copy.publicKey===source.publicKey)
      return copy
    })
  })
}

export function install(bytes,directory){
  check(bytes instanceof Uint8Array && bytes.length>=512 && bytes.length<=max)
  const copy=Buffer.from(bytes)
  staged(copy,({isolated,image})=>{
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
      const input=image()
      check(verify(input)===true && input.bytes.equals(image().bytes))
      check(db.prepare('DELETE FROM quarantine WHERE active=1').run().changes===1)
      state.changed()
      db.exec('COMMIT')
    }catch(error){
      if(db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  })
}
