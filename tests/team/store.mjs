// Isolated laboratory only. The relay never receives decryption keys.
import {DatabaseSync} from 'node:sqlite'
import {createHash,createPublicKey} from 'node:crypto'
import {verifyAcceptance,verifyMessage,verifySnapshot} from './signatures.mjs'

const roles=['reader','commenter','editor','admin']
const channels=['text','comment']
function check(ok,status=400){
  if(!ok) throw Object.assign(Error('Requête documentaire refusée.'),{status})
}
function id(value){
  check(typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value))
  return value
}
// Only protocol fields belong on the wire. Reject accidental cleartext even
// when the signature on the remaining fields would otherwise be valid.
const context=['org','space','doc','device','epoch','generation']
function envelope(body,...extra){
  check(body && typeof body==='object' && !Array.isArray(body))
  const names=[...context,...extra]
  check(Object.keys(body).length===names.length && names.every(name=>Object.hasOwn(body,name)))
}
function scope(body){
  check(body && typeof body==='object')
  return [id(body.org),id(body.space),id(body.doc)]
}
function digest(token){
  check(typeof token==='string' && token.length>=16 && token.length<=512 && token.isWellFormed(),403)
  return createHash('sha256').update(token).digest()
}
function publicPem(value){
  check(typeof value==='string' && value.length<512 && value.startsWith('-----BEGIN PUBLIC KEY-----'))
  let key
  try{ key=createPublicKey(value) }catch{ check(false) }
  check(key.asymmetricKeyType==='ed25519')
  const canonical=key.export({type:'spki',format:'pem'})
  check(canonical.trim()===value.replaceAll('\r\n','\n').trim())
  return canonical
}
function inviteHash(value){
  check(typeof value==='string' && /^[a-f0-9]{64}$/.test(value))
  return digest(value)
}
function subjectHash(value){
  check(typeof value==='string' && value.length<=256 && value.isWellFormed() && value.trim())
  return createHash('sha256').update(value).digest()
}
function verified(fn){
  let valid=false
  try{ valid=fn()===true }catch{ /* Malformed proof. */ }
  check(valid,403)
}
function integer(value,min=1){
  check(Number.isSafeInteger(value) && value>=min)
}

const messageSchema=`CREATE TABLE IF NOT EXISTS messages(
        org TEXT, space TEXT, doc TEXT, generation INTEGER, channel TEXT CHECK(channel IN ('text','comment')),
        seq INTEGER CHECK(seq>0), epoch INTEGER NOT NULL, device TEXT NOT NULL,
        operation TEXT NOT NULL, v INTEGER NOT NULL CHECK(v=1 OR (channel='text' AND ((v IN (2,3,5,7) AND seq=1) OR (v=4 AND seq>1) OR (v=6 AND seq BETWEEN 2 AND 101) OR (v IN (8,9,10,11) AND seq BETWEEN 2 AND 4096)))), cipher TEXT NOT NULL, signature TEXT NOT NULL,
        PRIMARY KEY(org,space,doc,generation,channel,seq),
        UNIQUE(org,space,doc,generation,channel,epoch,device,operation),
        FOREIGN KEY(org,space,doc,device) REFERENCES devices
      ) STRICT`
const snapshotSchema=`CREATE TABLE snapshots(
        org TEXT NOT NULL, space TEXT NOT NULL, doc TEXT NOT NULL, generation INTEGER NOT NULL,
        channel TEXT NOT NULL CHECK(channel='text'), frontier INTEGER NOT NULL CHECK(frontier>0),
        device TEXT NOT NULL, epoch INTEGER NOT NULL, v INTEGER NOT NULL CHECK(v=1),
        cipher TEXT NOT NULL, signature TEXT NOT NULL,
        PRIMARY KEY(org,space,doc,generation,channel),
        FOREIGN KEY(org,space,doc,device) REFERENCES devices,
        FOREIGN KEY(org,space,doc,generation,channel,frontier) REFERENCES messages
      ) STRICT`

export function openStore(path,persistence){
  const db=new DatabaseSync(path)
  try{
    persistence?.prepare(db)
    // Unsigned fixtures cannot be upgraded by assigning keys retroactively.
    const version=db.prepare('PRAGMA user_version').get().user_version
    check(version===2 || version===0 && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get(),409)
    if(persistence?.resume) check(version===2,409)
    else db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS quarantine(active INTEGER PRIMARY KEY CHECK(active=1)) STRICT;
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
        publicKey TEXT NOT NULL, UNIQUE(org,space,doc,publicKey),
        PRIMARY KEY(org,space,doc,device),
        FOREIGN KEY(org,space,doc) REFERENCES documents
      ) STRICT;
      CREATE TABLE IF NOT EXISTS invitations(
        digest BLOB PRIMARY KEY, org TEXT NOT NULL, space TEXT NOT NULL, doc TEXT NOT NULL,
        epoch INTEGER NOT NULL, generation INTEGER NOT NULL, author TEXT NOT NULL,
        target TEXT NOT NULL, subject BLOB NOT NULL, role TEXT NOT NULL, publicKey TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
        FOREIGN KEY(org,space,doc,author) REFERENCES devices
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS pending_target ON invitations(org,space,doc,target) WHERE active=1;
      CREATE UNIQUE INDEX IF NOT EXISTS pending_key ON invitations(org,space,doc,publicKey) WHERE active=1;
      ${messageSchema};
      PRAGMA user_version=2;
      COMMIT;
    `)
  }catch(error){ db.close(); throw error }

  function transaction(run){
    db.exec('BEGIN IMMEDIATE')
    try{
      check(!db.prepare('SELECT 1 FROM quarantine').get(),409)
      const before=persistence && db.prepare("SELECT total_changes() AS n").get().n
      const result=run()
      if(persistence && before!==db.prepare("SELECT total_changes() AS n").get().n) persistence.changed(db)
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
    const pem=publicPem(body.publicKey)
    return transaction(()=>{
      db.prepare('INSERT OR IGNORE INTO documents(org,space,doc) VALUES(?,?,?)').run(...keys)
      db.prepare('INSERT OR IGNORE INTO devices(org,space,doc,device,role,digest,publicKey) VALUES(?,?,?,?,?,?,?)')
        .run(...keys,device,role,hash,pem)
      // Never re-enable a revoked device or silently change an existing credential.
      check(db.prepare(`SELECT 1 FROM devices WHERE ${where} AND device=? AND role=? AND digest=? AND publicKey=? AND revoked=0`)
        .get(...keys,device,role,hash,pem),409)
    })
  }

  function authorized(token,body,run){
    return transaction(()=>withMember(token,body,run))
  }
  function withMember(token,body,run){
    const keys=scope(body)
    const {device,epoch,generation}=body
    id(device)
    integer(epoch)
    integer(generation)
    const member=db.prepare(`SELECT role,epoch,generation,blocked,publicKey FROM devices
      JOIN documents USING(org,space,doc) WHERE ${where} AND device=? AND digest=? AND revoked=0`)
      .get(...keys,device,digest(token))
    check(member,403)
    check(member.epoch===epoch && member.generation===generation,409)
    return run(keys,member)
  }

  // The original schema accepts only signed v1 updates. Upgrade it lazily
  // inside the first transaction requiring a new version, preserving other streams.
  function allowVersion(v){
    const {sql}=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='messages'").get()
    if(sql.includes(v>=9?'v IN (8,9,10,11)':'v IN (2,3,5,7)')) return
    const snapshots=hasSnapshots()
    db.exec('ALTER TABLE messages RENAME TO prior_messages')
    db.exec(messageSchema)
    db.exec('INSERT INTO messages SELECT * FROM prior_messages')
    if(snapshots){
      db.exec('ALTER TABLE snapshots RENAME TO prior_snapshots')
      db.exec(snapshotSchema)
      db.exec('INSERT INTO snapshots SELECT * FROM prior_snapshots; DROP TABLE prior_snapshots')
    }
    db.exec('DROP TABLE prior_messages')
    check(!db.prepare('PRAGMA foreign_key_check').get(),409)
  }

  function mode(keys,generation){
    return db.prepare(`SELECT v FROM messages WHERE ${stream} AND seq=1`).get(...keys,generation,'text')?.v
  }

  function append(token,body){ return write(token,body,false) }
  function initialize(token,body){ return write(token,body,true) }

  function write(token,body,initial){
    envelope(body,'channel','operation','v','cipher','signature')
    return authorized(token,body,(keys,{role,blocked,publicKey})=>{
      const {device,generation,channel,operation,epoch,v,cipher}=body
      check(typeof operation==='string' && /^[a-f0-9]{64}$/.test(operation))
      check(initial ? channel==='text' && [2,3,5,7].includes(v) :
        (channels.includes(channel) && v===1 || channel==='text' && [4,6,8,9,10,11].includes(v)))
      check(role==='admin' || role==='editor' && v<10 || role==='commenter' && (channel==='comment' || v===9),403)
      check(!blocked,409)
      check(typeof cipher==='string' && cipher.length>0 && cipher.length<=(v>=5?65536:900000))
      const bytes=Buffer.from(cipher,'base64')
      check(bytes.length>=29 && bytes.toString('base64')===cipher)
      const group=[...keys,generation,channel]
      const old=db.prepare(`SELECT seq,cipher,v,signature FROM messages WHERE ${stream} AND epoch=? AND device=? AND operation=?`)
        .get(...group,epoch,device,operation)
      if(old) check(old.cipher===cipher && old.v===v,409)
      verified(()=>verifyMessage(body,publicKey))
      if(old){
        check(old.signature===body.signature && (!initial || old.seq===1),409)
        return {seq:old.seq}
      }
      if(initial){
        check(!db.prepare(`SELECT 1 FROM messages WHERE ${where} AND generation=? LIMIT 1`).get(...keys,generation),409)
        allowVersion(v)
      }else{
        const first=mode(keys,generation)
        if(first===7){
          check(v>=8,409)
          // The archive operation remains the last entry until an admin
          // explicitly reopens the project. Never infer state from a client flag.
          const last=db.prepare(`SELECT v FROM messages WHERE ${stream} ORDER BY seq DESC LIMIT 1`).get(...group)
          check((last.v===10)===(v===11),409)
        }else check(v===([3,5].includes(first)?first+1:1),409)
      }
      const {seq}=db.prepare(`SELECT COALESCE(MAX(seq),0)+1 AS seq FROM messages WHERE ${stream}`).get(...group)
      // The signed operation prefix binds a PDF or project change to the observed log.
      // Exact retries have already returned above, even after a later change.
      if(v===6 || v>=8){
        check(parseInt(operation.slice(0,8),16)===seq-1,409)
        check(seq<=(v===6?101:4096),507)
        if(v===10) check(seq<4096,507)
        if(v>=9) allowVersion(v)
      }
      db.prepare('INSERT INTO messages(org,space,doc,generation,channel,seq,epoch,device,operation,v,cipher,signature) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(...group,seq,epoch,device,operation,v,cipher,body.signature)
      return {seq}
    })
  }

  function pull(token,body){
    envelope(body,'channel','after')
    return authorized(token,body,keys=>{
      const {generation,channel,after}=body
      check(channels.includes(channel))
      integer(after,0)
      const rows=db.prepare(`SELECT org,space,doc,device,epoch,generation,channel,operation,v,cipher,signature,seq FROM messages WHERE ${stream} AND seq>? ORDER BY seq LIMIT 128`)
        .all(...keys,generation,channel,after)
      return {messages:rows.map(row=>({...row}))}
    })
  }

  function hasSnapshots(){
    return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='snapshots'").get()
  }

  function snapshot(token,body){
    envelope(body,'channel','frontier','v','cipher','signature')
    return authorized(token,body,(keys,{role,blocked,publicKey})=>{
      const {device,epoch,generation,channel,frontier,v,cipher,signature}=body
      check(role==='admin' || role==='editor',403)
      check(!blocked,409)
      check(![5,7].includes(mode(keys,generation)),409)
      integer(frontier)
      check(channel==='text' && v===1 && typeof cipher==='string' && cipher.length<=900000)
      const bytes=Buffer.from(cipher,'base64')
      check(bytes.length>=29 && bytes.toString('base64')===cipher)
      verified(()=>verifySnapshot(body,publicKey))
      const group=[...keys,generation,channel]
      const {total,head}=db.prepare(`SELECT count(*) AS total,max(seq) AS head FROM messages WHERE ${stream}`).get(...group)
      check(frontier===head && total===head,409)
      // Keep the original v2 schema intact until the first authorized write.
      // A failed insert or quota check also rolls back this schema change.
      if(!hasSnapshots()) db.exec(snapshotSchema)
      const previous=db.prepare(`SELECT frontier,epoch,signature FROM snapshots WHERE ${stream}`).get(...group)
      if(previous){
        check(previous.frontier<=frontier && previous.epoch<=epoch,409)
        if(previous.frontier===frontier && previous.epoch===epoch){
          check(previous.signature===signature,409)
          return {frontier}
        }
      }
      db.prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(...group,frontier,device,epoch,v,cipher,signature)
      return {frontier}
    })
  }

  function latest(token,body){
    envelope(body,'channel')
    return authorized(token,body,keys=>{
      const {generation,channel,epoch}=body
      check(channel==='text')
      if(!hasSnapshots() || [5,7].includes(mode(keys,generation))) return {snapshot:null}
      const row=db.prepare(`SELECT s.* FROM snapshots s JOIN devices d USING(org,space,doc,device)
        WHERE ${stream} AND epoch=? AND d.revoked=0 AND d.role IN ('admin','editor')`)
        .get(...keys,generation,channel,epoch)
      return {snapshot:row??null}
    })
  }

  // Presence never enters the journal. Keep signed departures until expiry
  // so an older in-flight heartbeat cannot silently revive an absent peer.
  const peers=new Map()
  function forget(key){
    clearTimeout(peers.get(key)?.timer)
    peers.delete(key)
  }
  function clearPeers(group){
    for(const [key,peer] of peers) if(!group || peer.group===group) forget(key)
  }
  function presence(token,body){
    envelope(body,'channel','operation','v','cipher','signature')
    check(!db.prepare('SELECT 1 FROM quarantine').get(),409)
    return withMember(token,body,(keys,{blocked,publicKey})=>{
      check(!blocked,409)
      const {device,epoch,generation,channel,v,operation,cipher}=body
      check(channel==='presence' && v===1 && typeof operation==='string' && /^[0-9]{13}$/.test(operation))
      if(cipher!=='leave'){
        check(typeof cipher==='string' && cipher.length<=512)
        const bytes=Buffer.from(cipher,'base64')
        check(bytes.length>=29 && bytes.toString('base64')===cipher)
      }
      verified(()=>verifyMessage(body,publicKey))
      const now=Date.now(),sent=Number(operation),expires=sent+6000
      // Old packets are invalid, not a change of rights (409 stops editing).
      check(sent<=now && now<expires,400)
      const group=JSON.stringify(keys),key=JSON.stringify([...keys,device])
      const messages=[]
      for(const [id,peer] of peers){
        if(peer.expires<=now){ forget(id); continue }
        const entry=peer.body
        if(peer.group===group && entry.epoch===epoch && entry.generation===generation &&
          entry.device!==device && entry.cipher!=='leave') messages.push({...entry})
      }
      const old=peers.get(key)
      check(!old || old.body.operation<operation,400)
      check(old || peers.size<128,507)
      forget(key)
      const timer=setTimeout(()=>forget(key),expires-now).unref()
      peers.set(key,{group,expires,timer,body:{...body}})
      return {messages}
    })
  }

  // The durable marker also protects an accidentally reopened raw relay.
  function selectiveMode(){
    return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='selective_mode'").get()
  }

  function roster(token,body){
    envelope(body)
    return authorized(token,body,(keys,{role,blocked,epoch})=>{
      check(persistence?.selective && role==='admin' && body.device==='admin',403)
      const devices=db.prepare(`SELECT device,role,publicKey FROM devices WHERE ${where} AND revoked=0 ORDER BY device`).all(...keys)
      return {blocked:!!blocked,epoch,devices}
    })
  }

  function revoke(token,body){
    envelope(body,'target')
    return authorized(token,body,(keys,{role,epoch,blocked})=>{
      check(role==='admin',403)
      if(selectiveMode()) check(!blocked,409)
      check(id(body.target)!==body.device,409)
      const result=db.prepare(`UPDATE devices SET revoked=1 WHERE ${where} AND device=? AND revoked=0`)
        .run(...keys,body.target)
      check(result.changes===1,409)
      db.prepare(`UPDATE documents SET blocked=1 WHERE ${where}`).run(...keys)
      db.prepare(`UPDATE invitations SET active=0 WHERE ${where} AND author=?`).run(...keys,body.target)
      clearPeers(JSON.stringify(keys))
      return {epoch,blocked:true}
    })
  }

  function rotate(token,body){ return advanceEpoch(token,body,false) }
  function rotateLocal(token,body){ return advanceEpoch(token,body,true) }

  function advanceEpoch(token,body,local){
    envelope(body)
    return authorized(token,body,(keys,{role,blocked,epoch})=>{
      check(role==='admin',403)
      check(local ? persistence?.selective && body.device==='admin' : !selectiveMode(),403)
      check(blocked,409)
      db.prepare(`UPDATE documents SET epoch=epoch+1,blocked=0 WHERE ${where}`).run(...keys)
      db.prepare(`UPDATE invitations SET active=0 WHERE ${where}`).run(...keys)
      clearPeers(JSON.stringify(keys))
      return {epoch:epoch+1,blocked:false}
    })
  }
  function checkRegistry(device,role,subject,publicKey){
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='member_registry'").get()) return
    const entry=db.prepare('SELECT * FROM member_registry WHERE device=?').get(device)
    check(entry && entry.role===role && entry.subject===subject && entry.publicKey===publicKey,403)
  }

  function invite(token,body){
    envelope(body,'target','subject','role','publicKey','inviteId')
    return authorized(token,body,(keys,admin)=>{
      check(admin.role==='admin',403)
      check(!admin.blocked,409)
      const {device,epoch,generation,role,target}=body
      id(target)
      check(roles.includes(role))
      check(role!=='admin',403)
      checkRegistry(target,role,body.subject,body.publicKey)
      const issued=db.prepare(`SELECT count(*) AS n FROM invitations WHERE ${where} AND generation=?`)
        .get(...keys,generation)
      check(issued.n<128,507)
      // Add this only on first issuance, after opening and validating old state.
      if(!db.prepare("SELECT 1 FROM pragma_table_info('invitations') WHERE name='expires'").get())
        db.exec('ALTER TABLE invitations ADD COLUMN expires INTEGER NOT NULL DEFAULT 0')
      if(!db.prepare("SELECT 1 FROM pragma_table_info('invitations') WHERE name='accepted'").get())
        db.exec('ALTER TABLE invitations ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted IN (0,1))')
      const now=Date.now()
      db.prepare(`UPDATE invitations SET active=0 WHERE ${where} AND active=1 AND expires<=?`).run(...keys,now)
      const pem=publicPem(body.publicKey)
      check(!db.prepare(`SELECT 1 FROM devices WHERE ${where} AND (device=? OR publicKey=?)`)
        .get(...keys,target,pem),409)
      const added=db.prepare(`INSERT OR IGNORE INTO invitations
        (digest,org,space,doc,epoch,generation,author,target,subject,role,publicKey,expires)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(inviteHash(body.inviteId),...keys,epoch,generation,device,target,subjectHash(body.subject),role,pem,now+15*60*1000)
      check(added.changes===1,409)
      return {ok:true}
    })
  }

  function cancel(token,body){
    envelope(body,'inviteId')
    return authorized(token,body,(keys,admin)=>{
      check(admin.role==='admin',403)
      const result=db.prepare(`UPDATE invitations SET active=0 WHERE ${where} AND digest=? AND active=1`)
        .run(...keys,inviteHash(body.inviteId))
      check(result.changes===1,409)
      return {ok:true}
    })
  }

  function accept(token,body){
    envelope(body,'subject','inviteId','proof')
    const keys=scope(body)
    const {device,epoch,generation}=body
    id(device)
    integer(epoch)
    integer(generation)
    const hash=inviteHash(body.inviteId)
    return transaction(()=>{
      const invitation=db.prepare(`SELECT i.* FROM invitations i
        JOIN documents d USING(org,space,doc,epoch,generation)
        JOIN devices a USING(org,space,doc)
        WHERE ${where} AND i.digest=? AND i.active=1 AND i.target=? AND i.subject=?
          AND i.epoch=? AND i.generation=? AND d.blocked=0
          AND a.device=i.author AND a.revoked=0 AND a.role='admin'`)
        .get(...keys,hash,device,subjectHash(body.subject),epoch,generation)
      check(invitation && invitation.role!=='admin' && invitation.expires>Date.now(),403)
      checkRegistry(device,invitation.role,body.subject,invitation.publicKey)
      const tokenHash=digest(token)
      verified(()=>verifyAcceptance(body,token,invitation.publicKey))
      const result=db.prepare(`INSERT OR IGNORE INTO devices
        (org,space,doc,device,role,digest,publicKey) VALUES(?,?,?,?,?,?,?)`)
        .run(...keys,device,invitation.role,tokenHash,invitation.publicKey)
      check(result.changes===1,409)
      db.prepare('UPDATE invitations SET active=0,accepted=1 WHERE digest=?').run(hash)
      return {ok:true}
    })
  }

  // The restored database cannot establish that its own permissions are current.
  // No network route can lift this quarantine, including an old administrator.
  function reconcileRestore(){
    return transaction(()=>{
      db.exec('UPDATE invitations SET active=0; INSERT INTO quarantine VALUES(1)')
      clearPeers()
      return {blocked:true}
    })
  }
  return {close(){ clearPeers(); db.close() },seed,presence,append,initialize,pull,snapshot,latest,roster,revoke,rotate,rotateLocal,invite,cancel,accept,reconcileRestore}
}
