// Persistent, synthetic browser laboratory only. The relay keeps digests,
// public keys and signed ciphertext. Checksums detect accidental corruption,
// not a malicious database rewrite or a rollback to a complete older image.
import {createHash} from 'node:crypto'
import {closeSync,constants,lstatSync,mkdirSync,openSync,readdirSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyMessage,verifySnapshot} from './signatures.mjs'

const filename='team.sqlite'
const validPort=port=>Number.isInteger(port) && port>=1024 && port<=65535
function check(ok){
  if(!ok) throw Object.assign(Error('État local refusé.'),{status:409})
}

function prepareFile(directory,create){
  check(isAbsolute(directory) && resolve(directory)===directory && dirname(directory)!==directory)
  const uid=process.getuid(),system=lstatSync('/').uid
  const parent=dirname(directory)
  check(realpathSync(parent)===parent)
  const ancestors=[]
  for(let p=parent;;p=dirname(p)){
    ancestors.unshift(p)
    if(dirname(p)===p) break
  }
  let privateTree=false
  for(const p of ancestors){
    const stat=lstatSync(p)
    check(stat.isDirectory() && [0,system,uid].includes(stat.uid))
    if(!privateTree || p===parent || stat.uid!==uid)
      check(!(stat.mode&0o022) || (p==='/tmp' && (stat.mode&0o1000)))
    if(stat.uid===uid && !(stat.mode&0o077)) privateTree=true
  }
  if(create) mkdirSync(directory,{mode:0o700})
  const dir=lstatSync(directory)
  check(dir.isDirectory() && dir.uid===uid && (dir.mode&0o7777)===0o700)
  const file=join(directory,filename)
  if(create) closeSync(openSync(file,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600))
  for(const name of readdirSync(directory)){
    check(name===filename || name===filename+'-journal')
    const stat=lstatSync(join(directory,name))
    check(stat.isFile() && stat.uid===uid && stat.nlink===1 && (stat.mode&0o7777)===0o600)
  }
  const stat=lstatSync(file)
  check(create || stat.size>0)
  return pathToFileURL(file).href+'?mode=rw'
}

function hasSnapshots(db){
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='snapshots'").get()
}

function selectiveMode(db){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='selective_mode'").get()) return false
  const rows=db.prepare('SELECT enabled FROM selective_mode LIMIT 2').all()
  check(rows.length===1 && rows[0].enabled===1)
  return true
}

function fingerprint(db,port){
  const hash=createHash('sha256')
  const add=value=>hash.update(JSON.stringify(value))
  add(['team-browser-v1',port])
  if(selectiveMode(db)) add(['selective',1])
  for(const sql of [
    'SELECT type,name,sql FROM sqlite_schema ORDER BY name',
    'SELECT * FROM quarantine',
    'SELECT * FROM documents ORDER BY org,space,doc',
    'SELECT * FROM devices ORDER BY device',
    'SELECT * FROM invitations ORDER BY digest',
    'SELECT signature,seq,channel FROM messages ORDER BY channel,seq'
  ]) for(const row of db.prepare(sql).iterate()) add(row)
  if(hasSnapshots(db)){
    for(const row of db.prepare('SELECT signature,frontier FROM snapshots ORDER BY generation,channel').iterate()) add(row)
  }
  return hash.digest('hex')
}

function validate(db,port){
  const integrity=db.prepare('PRAGMA integrity_check').all()
  check(integrity.length===1 && integrity[0].integrity_check==='ok')
  check(!db.prepare('PRAGMA foreign_key_check').get())
  const docs=db.prepare('SELECT * FROM documents LIMIT 2').all()
  check(docs.length===1 && docs[0].generation===1 && /^[a-f0-9]{64}$/.test(docs[0].doc))
  const devices=db.prepare('SELECT device,publicKey,role,length(digest) AS len FROM devices ORDER BY device LIMIT 7').all()
  const comments=devices.length>=5
  const roles=new Map([['admin','admin'],['alice','editor'],['bob','editor'],['reader','reader']])
  if(comments) roles.set('commenter','commenter')
  if(devices.length===6) roles.set('guest','commenter')
  check(devices.length===roles.size && devices.every(({device,role,len})=>len===32 && roles.get(device)===role))
  const keys=new Map(devices.map(row=>[row.device,row.publicKey]))
  const subject=createHash('sha256').update('Camille-test').digest()
  const invitations=db.prepare('SELECT * FROM invitations LIMIT 129').all()
  check(invitations.length<=128)
  let accepted=false
  for(const row of invitations){
    check(comments && row.author==='admin' && row.target==='guest' && row.role==='commenter' &&
      row.epoch===1 && row.generation===1 && row.digest.length===32 && subject.equals(row.subject) &&
      Number.isSafeInteger(row.expires) && row.expires>0)
    if(keys.has('guest')) check(!row.active)
    if(row.accepted){
      check(!accepted && row.publicKey===keys.get('guest'))
      accepted=true
    }
  }
  check(!keys.has('guest') || accepted)
  const cursors=new Map()
  for(const row of db.prepare('SELECT * FROM messages ORDER BY channel,seq').iterate()){
    const role=roles.get(row.device)
    check(row.channel==='text' || comments && row.channel==='comment')
    check(role==='admin' || role==='editor' || role==='commenter' && row.channel==='comment')
    check(row.v===1 || row.v===2 && row.channel==='text' && row.seq===1)
    check(row.seq===(cursors.get(row.channel)??0)+1 && verifyMessage(row,keys.get(row.device)))
    cursors.set(row.channel,row.seq)
  }
  if(hasSnapshots(db)){
    for(const row of db.prepare('SELECT * FROM snapshots').iterate()){
      check(row.channel==='text' && row.v===1 && row.epoch>=1 && row.epoch<=docs[0].epoch &&
        row.frontier>0 && row.frontier<=cursors.get('text') && row.cipher.length<=900000 &&
        ['admin','alice','bob'].includes(row.device) && verifySnapshot(row,keys.get(row.device)))
    }
  }
  const metadata=db.prepare('SELECT * FROM browser_state LIMIT 2').all()
  check(metadata.length===1 && validPort(port) && metadata[0].port===port &&
    metadata[0].checksum===fingerprint(db,port))
  return comments
}

function quota(db){
  const {count,size}=db.prepare('SELECT count(*) AS count,coalesce(sum(length(cipher)),0) AS size FROM messages').get()
  const extra=hasSnapshots(db)?db.prepare('SELECT coalesce(sum(length(cipher)),0) AS n FROM snapshots').get().n:0
  if(count>4096 || size+extra>32*1024*1024) throw Object.assign(Error('Quota du laboratoire atteint.'),{status:507})
}

// These hooks run inside openStore's exclusive connection. A mutation and its
// integrity receipt commit in the same transaction as the relay's validation.
export function browserState({directory,create,port,selective=false}){
  check(typeof selective==='boolean' && (!selective || create))
  check(typeof create==='boolean' && (create?validPort(port):port===undefined))
  const path=prepareFile(directory,create)
  let db,comments=false,initialized=false
  function changed(){
    if(!initialized) return
    quota(db)
    db.prepare('UPDATE browser_state SET checksum=?').run(fingerprint(db,port))
  }
  return {
    path,resume:!create,get port(){return port},get comments(){return comments},get selective(){return initialized && selective},
    prepare(connection){
      db=connection
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; COMMIT')
    },
    ready(){
      if(create){
        db.exec('BEGIN EXCLUSIVE; CREATE TABLE browser_state(port INTEGER PRIMARY KEY,checksum TEXT NOT NULL) STRICT')
        if(selective) db.exec('CREATE TABLE selective_mode(enabled INTEGER PRIMARY KEY CHECK(enabled=1)) STRICT; INSERT INTO selective_mode VALUES(1)')
        db.prepare('INSERT INTO browser_state VALUES(?,?)').run(port,fingerprint(db,port))
        db.exec('COMMIT')
      }else{
        port=db.prepare('SELECT port FROM browser_state').get()?.port
      }
      quota(db)
      comments=validate(db,port)
      selective=selectiveMode(db)
      initialized=true
    },
    changed
  }
}
