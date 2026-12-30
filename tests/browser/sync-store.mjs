// Local synthetic fixtures only. The checksums detect corruption and missing
// records, not a malicious rewrite of the whole database or a snapshot rollback.
import {createHash,randomBytes} from 'node:crypto'
import {closeSync,constants,lstatSync,mkdirSync,openSync,readdirSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {pathToFileURL} from 'node:url'

const filename='sync.sqlite'
const random=()=>randomBytes(32).toString('hex')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const validPort=value=>Number.isInteger(value) && value>=1024 && value<=65534
function check(ok){
  if(!ok) throw Error('Stockage de synchronisation invalide ou non protégé.')
}

function prepare(directory,create){
  check(typeof directory==='string' && isAbsolute(directory) && resolve(directory)===directory)
  const parent=dirname(directory)
  check(parent!==directory && realpathSync(parent)===parent)
  const uid=process.getuid(), systemOwner=lstatSync("/").uid
  const ancestors=[]
  for(let current=parent;;current=dirname(current)){
    ancestors.unshift(current)
    if(dirname(current)===current) break
  }
  let privateTree=false
  for(const path of ancestors){
    const stat=lstatSync(path)
    const sticky=path==='/tmp' && (stat.mode&0o1000)!==0
    check(stat.isDirectory() && [uid,0,systemOwner].includes(stat.uid))
    // A private home may contain group-writable development directories.
    if(!privateTree || path===parent || stat.uid!==uid) check(!(stat.mode&0o022) || sticky)
    if(stat.uid===uid && !(stat.mode&0o077)) privateTree=true
  }
  if(create) mkdirSync(directory,{mode:0o700})
  const dir=lstatSync(directory)
  check(dir.isDirectory() && dir.uid===uid && (dir.mode&0o7777)===0o700)
  const file=join(directory,filename)
  if(create){
    const flags=constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW
    closeSync(openSync(file,flags,0o600))
  }
  // Accept a private rollback journal after an interrupted write, never links.
  for(const name of readdirSync(directory)){
    check(name===filename || name===filename+'-journal')
    const stat=lstatSync(join(directory,name))
    check(stat.isFile() && stat.uid===uid && stat.nlink===1 && (stat.mode&0o7777)===0o600)
  }
  const dbFile=lstatSync(file)
  check(create || dbFile.size>0)
  return pathToFileURL(file).href+'?mode=rw'
}

export function openSyncStore({directory,create,port}){
  check(typeof create==='boolean' && (validPort(port) || !create && port===undefined))
  const db=new DatabaseSync(prepare(directory,create))
  function transaction(fn){
    db.exec('BEGIN EXCLUSIVE')
    try{
      const value=fn()
      db.exec('COMMIT')
      return value
    }catch(error){
      if(db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }

  try{
    db.exec('PRAGMA busy_timeout=150; PRAGMA trusted_schema=OFF; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL')
    const meta=transaction(()=>{
      if(create){
        db.exec(`
          CREATE TABLE manifest(
            id INTEGER PRIMARY KEY CHECK(id=1), port INTEGER NOT NULL,
            space TEXT NOT NULL, prefix TEXT NOT NULL, envelope BLOB,
            checksum TEXT NOT NULL
          ) STRICT;
          CREATE TABLE objects(path TEXT PRIMARY KEY,bytes BLOB NOT NULL,etag TEXT NOT NULL) STRICT;
          PRAGMA user_version=1;
        `)
        db.prepare("INSERT INTO manifest VALUES(1,?,?,?,NULL,'')").run(port,random(),'guuu/v2/'+random()+'/')
      }
      check([1,2].includes(db.prepare('PRAGMA user_version').get().user_version))
      const integrity=db.prepare('PRAGMA integrity_check').all()
      check(integrity.length===1 && integrity[0].integrity_check==='ok')
      const rows=db.prepare('SELECT * FROM manifest').all()
      check(rows.length===1 && rows[0].id===1)
      const {port:saved,space,prefix,envelope,checksum}=rows[0]
      check(validPort(saved) && (port===undefined || port===saved))
      check(/^[a-f0-9]{64}$/.test(space) && /^guuu\/v2\/[a-f0-9]{64}\/$/.test(prefix))
      check(envelope===null || envelope instanceof Uint8Array && envelope.length===184 && Buffer.from(envelope).subarray(0,4).equals(Buffer.from("GUK2")))
      const root=prefix+'documents/v1/'+space+'/'
      const validatePath=path=>{
        check(typeof path==='string' && path.startsWith(root))
        check(/^[a-f0-9]{64}\/(head|revisions\/[a-f0-9]{64}|blocks\/[a-f0-9]{64}\/(?:[0-9]|1[0-5]))$/.test(path.slice(root.length)))
      }
      const validateObject=(path,bytes,etag)=>{
        validatePath(path)
        const max=path.endsWith('/head')?1024:path.includes('/blocks/')?4194304+29:65536+29
        check(bytes instanceof Uint8Array && bytes.length>=29 && bytes.length<=max && etag==='"'+digest(bytes)+'"')
      }
      const inventory=()=>{
        const value=db.prepare('SELECT envelope FROM manifest WHERE id=1').get().envelope
        const hash=createHash('sha256').update(JSON.stringify([1,saved,space,prefix,value?digest(value):null]))
        for(const {path,etag} of db.prepare('SELECT path,etag FROM objects ORDER BY path').iterate())
          hash.update(JSON.stringify([path,etag]))
        return hash.digest('hex')
      }
      for(const row of db.prepare('SELECT * FROM objects').iterate()){
        check(envelope!==null)
        validateObject(row.path,row.bytes,row.etag)
      }
      const refresh=()=>db.prepare('UPDATE manifest SET checksum=? WHERE id=1').run(inventory())
      if(create) refresh()
      else check(checksum===inventory())
      return {port:saved,space,prefix,validatePath,validateObject,refresh}
    })
    // This optional receipt is independent of the personal inventory. Opening
    // a personal store never enrolls a team or repairs a missing association.
    function teamReceipt(identity,allowNew){
      check(identity && Object.keys(identity).sort().join() === 'doc,fingerprint,port')
      const {doc,port:teamPort,fingerprint}=identity
      check([doc,fingerprint].every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)))
      check(Number.isInteger(teamPort) && teamPort>=1024 && teamPort<=65535)
      const personal=[meta.port,meta.space,meta.prefix]
      const checksum=digest(JSON.stringify(['team-binding-v2',...personal,doc,teamPort,fingerprint]))
      return transaction(()=>{
        const version=db.prepare('PRAGMA user_version').get().user_version
        const receipt=db.prepare("SELECT type FROM sqlite_schema WHERE name='team_binding'").get()
        if(!receipt){
          // Commit the marker together with the receipt. Losing just the
          // receipt must not turn a previously bound store into a blank one.
          check(allowNew && version===1)
          db.exec(`CREATE TABLE team_binding(
            id INTEGER PRIMARY KEY CHECK(id=1), doc TEXT NOT NULL, port INTEGER NOT NULL,
            fingerprint TEXT NOT NULL, checksum TEXT NOT NULL
          ) STRICT; PRAGMA user_version=2`)
          db.prepare('INSERT INTO team_binding VALUES(1,?,?,?,?)').run(doc,teamPort,fingerprint,checksum)
        }else check(receipt.type==='table')
        const rows=db.prepare('SELECT * FROM team_binding LIMIT 2').all()
        const row=rows[0]
        check(rows.length===1 && row.id===1 && row.doc===doc)
        if(receipt && version===1){
          check(Object.keys(row).join()==='id,doc,checksum' && teamPort===meta.port)
          check(row.checksum===digest(JSON.stringify(['team-binding-v1',...personal,doc])))
        }else{
          check(Object.keys(row).join()==='id,doc,port,fingerprint,checksum')
          check(row.port===teamPort && row.fingerprint===fingerprint && row.checksum===checksum)
        }
        return true
      })
    }
    function bindTeam(identity,enroll){
      check(typeof enroll==='boolean' && (!enroll || create))
      return teamReceipt(identity,enroll)
    }
    function attachTeam(identity){
      check(!create)
      return teamReceipt(identity,true)
    }
    function getEnvelope(){
      const {envelope}=db.prepare('SELECT envelope FROM manifest WHERE id=1').get()
      return envelope===null ? null : Buffer.from(envelope)
    }
    function createEnvelope(bytes){
      check(bytes instanceof Uint8Array && bytes.length===184 && Buffer.from(bytes).subarray(0,4).equals(Buffer.from("GUK2")))
      return transaction(()=>{
        if(getEnvelope()) return false
        db.prepare('UPDATE manifest SET envelope=? WHERE id=1').run(bytes)
        meta.refresh()
        return true
      })
    }
    const objects={
      get(path){
        meta.validatePath(path)
        const row=db.prepare('SELECT bytes,etag FROM objects WHERE path=?').get(path)
        if(row) return {bytes:Buffer.from(row.bytes),etag:row.etag}
      },
      keys(){
        return db.prepare('SELECT path FROM objects ORDER BY path').all().map(row=>row.path)
      },
      set(path,{bytes,etag}){
        meta.validateObject(path,bytes,etag)
        transaction(()=>{
          check(getEnvelope())
          if(path.endsWith('/head')){
            db.prepare('INSERT OR REPLACE INTO objects VALUES(?,?,?)').run(path,bytes,etag)
          }else{
            db.prepare('INSERT INTO objects VALUES(?,?,?)').run(path,bytes,etag)
          }
          meta.refresh()
        })
      }
    }
    return {port:meta.port,space:meta.space,prefix:meta.prefix,bindTeam,attachTeam,getEnvelope,createEnvelope,objects,close:()=>db.close()}
  }catch(error){
    db.close()
    throw error
  }
}
