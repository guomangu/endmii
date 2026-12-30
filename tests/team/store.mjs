// Isolated laboratory only. The relay never receives decryption keys.
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'

const roles=['reader','commenter','editor','admin']
const channels=['text','comment']
function check(ok,status=400){
  if(!ok) throw Object.assign(Error('Requête documentaire refusée.'),{status})
}
function id(value){
  check(typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
  return value
}
function scope(body){
  check(body && typeof body==='object')
  return [id(body.org),id(body.space),id(body.doc)]
}
function digest(token){
  check(typeof token==='string' && token.length>=16 && token.length<=512 && token.isWellFormed(),403)
  return createHash('sha256').update(token).digest()
}
function integer(value,min=1){
  check(Number.isSafeInteger(value) && value>=min)
}

export function openStore(path){
  const db=new DatabaseSync(path)
  try{
    db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS documents(
        org TEXT, space TEXT, doc TEXT,
        epoch INTEGER NOT NULL DEFAULT 1, generation INTEGER NOT NULL DEFAULT 1,
        blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0,1)),
        PRIMARY KEY(org,space,doc)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS devices(
        org TEXT, space TEXT, doc TEXT, device TEXT,
        role TEXT NOT NULL CHECK(role IN ('admin','reader','editor','commenter')),
        digest BLOB NOT NULL UNIQUE, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
        PRIMARY KEY(org,space,doc,device),
        FOREIGN KEY(org,space,doc) REFERENCES documents
      ) STRICT;
      CREATE TABLE IF NOT EXISTS messages(
        org TEXT, space TEXT, doc TEXT, generation INTEGER, channel TEXT CHECK(channel IN ('text','comment')),
        seq INTEGER CHECK(seq>0), epoch INTEGER NOT NULL, device TEXT NOT NULL,
        operation TEXT NOT NULL, v INTEGER NOT NULL CHECK(v=1), cipher TEXT NOT NULL,
        PRIMARY KEY(org,space,doc,generation,channel,seq),
        UNIQUE(org,space,doc,generation,channel,epoch,device,operation),
        FOREIGN KEY(org,space,doc,device) REFERENCES devices
      ) STRICT;
    `)
  }catch(error){ db.close(); throw error }

  function transaction(run){
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=run()
      db.exec('COMMIT')
      return result
    }catch(error){
      if(db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  const where='org=? AND space=? AND doc=?'
  const stream=where+' AND generation=? AND channel=?'

  function seed(body){
    const keys=scope(body)
    const {device,role,token}=body
    id(device)
    check(roles.includes(role))
    const hash=digest(token)
    return transaction(()=>{
      db.prepare('INSERT OR IGNORE INTO documents(org,space,doc) VALUES(?,?,?)').run(...keys)
      db.prepare('INSERT OR IGNORE INTO devices(org,space,doc,device,role,digest) VALUES(?,?,?,?,?,?)')
        .run(...keys,device,role,hash)
      // Never re-enable a revoked device or silently change an existing credential.
      check(db.prepare(`SELECT 1 FROM devices WHERE ${where} AND device=? AND role=? AND digest=? AND revoked=0`)
        .get(...keys,device,role,hash),409)
    })
  }

  function authorized(token,body,run){
    const keys=scope(body)
    const {device,epoch,generation}=body
    id(device)
    integer(epoch)
    integer(generation)
    return transaction(()=>{
      const member=db.prepare(`SELECT role,epoch,generation,blocked FROM devices
        JOIN documents USING(org,space,doc) WHERE ${where} AND device=? AND digest=? AND revoked=0`)
        .get(...keys,device,digest(token))
      check(member,403)
      check(member.epoch===epoch && member.generation===generation,409)
      return run(keys,member)
    })
  }

  function append(token,body){
    return authorized(token,body,(keys,{role,blocked})=>{
      const {device,generation,channel,operation,epoch,v,cipher}=body
      check(typeof operation==='string' && /^[a-f0-9]{64}$/.test(operation))
      check(channels.includes(channel) && v===1)
      check(role==='admin' || role==='editor' || role==='commenter' && channel==='comment',403)
      check(!blocked,409)
      check(typeof cipher==='string' && cipher.length>0 && cipher.length<=900000)
      const bytes=Buffer.from(cipher,'base64')
      check(bytes.length>=29 && bytes.toString('base64')===cipher)
      const group=[...keys,generation,channel]
      const old=db.prepare(`SELECT seq,cipher FROM messages WHERE ${stream} AND epoch=? AND device=? AND operation=?`)
        .get(...group,epoch,device,operation)
      if(old){
        check(old.cipher===cipher,409)
        return {seq:old.seq}
      }
      const {seq}=db.prepare(`SELECT COALESCE(MAX(seq),0)+1 AS seq FROM messages WHERE ${stream}`).get(...group)
      db.prepare('INSERT INTO messages(org,space,doc,generation,channel,seq,epoch,device,operation,v,cipher) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(...group,seq,epoch,device,operation,v,cipher)
      return {seq}
    })
  }

  function pull(token,body){
    return authorized(token,body,keys=>{
      const {generation,channel,after}=body
      check(channels.includes(channel))
      integer(after,0)
      const rows=db.prepare(`SELECT * FROM messages WHERE ${stream} AND seq>? ORDER BY seq LIMIT 128`)
        .all(...keys,generation,channel,after)
      return {messages:rows.map(row=>({...row}))}
    })
  }

  function revoke(token,body){
    return authorized(token,body,(keys,{role,epoch})=>{
      check(role==='admin',403)
      check(id(body.target)!==body.device,409)
      const result=db.prepare(`UPDATE devices SET revoked=1 WHERE ${where} AND device=? AND revoked=0`)
        .run(...keys,body.target)
      check(result.changes===1,409)
      db.prepare(`UPDATE documents SET blocked=1 WHERE ${where}`).run(...keys)
      return {epoch,blocked:true}
    })
  }

  function rotate(token,body){
    return authorized(token,body,(keys,{role,blocked,epoch})=>{
      check(role==='admin',403)
      check(blocked,409)
      db.prepare(`UPDATE documents SET epoch=epoch+1,blocked=0 WHERE ${where}`).run(...keys)
      return {epoch:epoch+1,blocked:false}
    })
  }
  return {close:()=>db.close(),seed,append,pull,revoke,rotate}
}
