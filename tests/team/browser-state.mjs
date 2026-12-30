// Persistent, synthetic browser laboratory only. The relay keeps digests,
// public keys and signed ciphertext. Checksums detect accidental corruption,
// not a malicious database rewrite or a rollback to a complete older image.
import {createHash,createPublicKey} from 'node:crypto'
import {closeSync,constants,lstatSync,mkdirSync,openSync,readdirSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {verifyMessage,verifySnapshot} from './signatures.mjs'

const filename='team.sqlite'
const stagingFile='archive-staging.sqlite'
const validPort=port=>Number.isInteger(port) && port>=1024 && port<=65535
function check(ok){
  if(!ok) throw Object.assign(Error('État local refusé.'),{status:409})
}

function prepareFile(directory,create,name=filename){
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
  const file=join(directory,name)
  if(create) closeSync(openSync(file,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600))
  for(const entry of readdirSync(directory)){
    check(entry===name || entry===name+'-journal')
    const stat=lstatSync(join(directory,entry))
    check(stat.isFile() && stat.uid===uid && stat.nlink===1 && (stat.mode&0o7777)===0o600)
  }
  const stat=lstatSync(file)
  check(create || stat.size>0)
  return pathToFileURL(file).href+'?mode=rw'
}

// A staging image never has the name accepted by the browser server.
export function reserveImage(directory,staging=false){
  return prepareFile(directory,true,staging?stagingFile:filename)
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

function validateMembers(rows,existing=[]){
  check(Array.isArray(rows) && rows.length>=1 && rows.length<=8)
  const ids=new Set(),subjects=new Set(),keys=new Set(existing)
  return Object.freeze(rows.map(row=>{
    check(row && Object.keys(row).sort().join(',')==='device,publicKey,role,subject')
    const {device,role,subject,publicKey}=row
    check(typeof device==='string' && /^g_[a-f0-9]{16}$/.test(device) && !ids.has(device))
    check(typeof subject==='string' && /^[A-Za-z0-9_-]{1,48}$/.test(subject) && !subjects.has(subject))
    check(['editor','reader','commenter'].includes(role))
    check(typeof publicKey==='string' && publicKey.length<512 &&
      publicKey.startsWith('-----BEGIN PUBLIC KEY-----') && !keys.has(publicKey))
    const key=createPublicKey(publicKey)
    check(key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===publicKey)
    ids.add(device)
    subjects.add(subject)
    keys.add(publicKey)
    return Object.freeze({device,role,subject,publicKey})
  }))
}

function registry(db){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='member_registry'").get()) return
  return db.prepare('SELECT device,role,subject,publicKey FROM member_registry ORDER BY rowid LIMIT 9').all()
}

function fingerprint(db,port){
  const hash=createHash('sha256')
  const add=value=>hash.update(JSON.stringify(value))
  add(['team-browser-v1',port])
  if(selectiveMode(db)) add(['selective',1])
  const rows=registry(db)
  if(rows) add(['members',rows])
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

function validate(db,port,members){
  const integrity=db.prepare('PRAGMA integrity_check').all()
  check(integrity.length===1 && integrity[0].integrity_check==='ok')
  check(!db.prepare('PRAGMA foreign_key_check').get())
  const docs=db.prepare('SELECT * FROM documents LIMIT 2').all()
  check(docs.length===1 && docs[0].generation===1 && /^[a-f0-9]{64}$/.test(docs[0].doc))
  check(docs[0].org==='atelier' && (docs[0].space==='essai' ||
    (selectiveMode(db) && /^s_[a-f0-9]{32}$/.test(docs[0].space))))
  const devices=db.prepare('SELECT device,publicKey,role,length(digest) AS len FROM devices ORDER BY device LIMIT 14').all()
  const comments=devices.length>=5
  const roles=new Map([['admin','admin'],['alice','editor'],['bob','editor'],['reader','reader']])
  if(comments) roles.set('commenter','commenter')
  if(!members && devices.length===6) roles.set('guest','commenter')
  if(members) check(comments && selectiveMode(db))
  const keys=new Map(devices.map(row=>[row.device,row.publicKey]))
  const invitations=db.prepare('SELECT * FROM invitations LIMIT 129').all()
  check(invitations.length<=128)
  const accepted=new Set()
  for(const row of invitations){
    const member=members ? members.find(item=>item.device===row.target) :
      {device:'guest',role:'commenter',subject:'Camille-test'}
    check(member && comments && row.author==='admin' && row.target===member.device && row.role===member.role &&
      row.epoch>=1 && row.epoch<=(members?docs[0].epoch:1) && row.generation===1 && row.digest.length===32 &&
      createHash('sha256').update(member.subject).digest().equals(row.subject) &&
      Number.isSafeInteger(row.expires) && row.expires>0)
    if(members) check(member.publicKey===row.publicKey)
    if(keys.has(row.target)) check(!row.active)
    if(row.accepted){
      check(!accepted.has(row.target) && row.publicKey===keys.get(row.target))
      accepted.add(row.target)
      roles.set(row.target,row.role)
    }
  }
  check(!keys.has('guest') || accepted.has('guest'))
  check(devices.length===roles.size && devices.every(({device,role,len})=>len===32 && roles.get(device)===role))
  const cursors=new Map()
  let nextVersion=1,archived=false
  for(const row of db.prepare('SELECT * FROM messages ORDER BY channel,seq').iterate()){
    const role=roles.get(row.device)
    check(row.channel==='text' || comments && row.channel==='comment')
    check(role==='admin' || role==='editor' && row.v<10 || role==='commenter' && (row.channel==='comment' || row.v===9))
    if(row.channel==='text' && row.seq===1){
      check([1,2,3,5,7].includes(row.v))
      nextVersion=row.v>=3?row.v+1:1
      if(nextVersion!==1) check(!cursors.has('comment'))
    }else if(nextVersion===8){
      check(archived ? row.v===11 : [8,9,10].includes(row.v))
      archived=row.v===10
    }else check(row.v===nextVersion)
    if(nextVersion===6 || nextVersion===8){
      check(row.seq<=(nextVersion===6?101:4096) && row.cipher.length<=65536 && /^[a-f0-9]{64}$/.test(row.operation))
      const bytes=Buffer.from(row.cipher,'base64')
      check(bytes.length>=29 && bytes.toString('base64')===row.cipher)
      if(row.seq>1) check(parseInt(row.operation.slice(0,8),16)===row.seq-1)
    }
    check(row.seq===(cursors.get(row.channel)??0)+1 && verifyMessage(row,keys.get(row.device)))
    cursors.set(row.channel,row.seq)
  }
  if(hasSnapshots(db)){
    for(const row of db.prepare('SELECT * FROM snapshots').iterate()){
      check(nextVersion<6 && row.channel==='text' && row.v===1 && row.epoch>=1 && row.epoch<=docs[0].epoch &&
        row.frontier>0 && row.frontier<=cursors.get('text') && row.cipher.length<=900000 &&
        ['admin','editor'].includes(roles.get(row.device)) && verifySnapshot(row,keys.get(row.device)))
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
  // Preserve room for one signed reopening even at the storage ceiling.
  const archived=db.prepare("SELECT v FROM messages WHERE channel='text' ORDER BY seq DESC LIMIT 1").get()?.v===10
  if(count+(archived?1:0)>4096 || size+extra+(archived?65536:0)>32*1024*1024) throw Object.assign(Error('Quota du laboratoire atteint.'),{status:507})
}

// These hooks run inside openStore's exclusive connection. A mutation and its
// integrity receipt commit in the same transaction as the relay's validation.
export function teamFingerprint({org,space,doc,publicKey}){
  const input=JSON.stringify(['team-identity-v1',org,space,doc,publicKey])
  return createHash('sha256').update(input).digest('hex')
}

export function browserState({directory,create,port,selective=false,members},staging=false){
  check(typeof selective==='boolean' && (!selective || create))
  check(typeof create==='boolean' && (create?validPort(port):port===undefined))
  if(members!==undefined){
    check(create && selective)
    members=validateMembers(members)
  }
  const path=prepareFile(directory,create,staging?stagingFile:filename)
  let db,doc,identity,blocked,quarantined,comments=false,initialized=false
  function changed(){
    if(!initialized) return
    quota(db)
    db.prepare('UPDATE browser_state SET checksum=?').run(fingerprint(db,port))
  }
  return {
    path,resume:!create,get port(){return port},get comments(){return comments},get selective(){return initialized && selective},
    get doc(){return initialized?doc:undefined},
    get identity(){return initialized?identity:undefined},
    get blocked(){return initialized?blocked:undefined},
    get quarantined(){return initialized?quarantined:undefined},
    get members(){return initialized?members:undefined},
    prepare(connection){
      db=connection
      db.exec('PRAGMA busy_timeout=150; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE; COMMIT')
    },
    ready(){
      if(create){
        db.exec('BEGIN EXCLUSIVE; CREATE TABLE browser_state(port INTEGER PRIMARY KEY,checksum TEXT NOT NULL) STRICT')
        if(selective) db.exec('CREATE TABLE selective_mode(enabled INTEGER PRIMARY KEY CHECK(enabled=1)) STRICT; INSERT INTO selective_mode VALUES(1)')
        if(members){
          db.exec('CREATE TABLE member_registry(device TEXT PRIMARY KEY,role TEXT NOT NULL,subject TEXT NOT NULL UNIQUE,publicKey TEXT NOT NULL UNIQUE) STRICT')
          const insert=db.prepare('INSERT INTO member_registry VALUES(?,?,?,?)')
          for(const row of members) insert.run(row.device,row.role,row.subject,row.publicKey)
        }
        db.prepare('INSERT INTO browser_state VALUES(?,?)').run(port,fingerprint(db,port))
        db.exec('COMMIT')
      }else{
        port=db.prepare('SELECT port FROM browser_state').get()?.port
      }
      quota(db)
      const rows=registry(db)
      if(rows) members=validateMembers(rows,db.prepare("SELECT publicKey FROM devices WHERE device NOT GLOB 'g_*'").all().map(r=>r.publicKey))
      comments=validate(db,port,members)
      selective=selectiveMode(db)
      const document=db.prepare('SELECT org,space,doc,blocked FROM documents').get()
      const {org,space}=document
      const admin=db.prepare(`SELECT publicKey FROM devices WHERE org=? AND space=? AND doc=?
        AND device='admin' AND role='admin' AND revoked=0`).get(org,space,document.doc)
      check(typeof admin?.publicKey==='string')
      const key=createPublicKey(admin.publicKey)
      check(key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===admin.publicKey)
      doc=document.doc
      identity=Object.freeze({doc,port,fingerprint:teamFingerprint({...document,publicKey:admin.publicKey})})
      blocked=!!document.blocked
      quarantined=!!db.prepare('SELECT 1 FROM quarantine').get()
      initialized=true
    },
    changed
  }
}
