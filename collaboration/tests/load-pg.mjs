// Trusted setup only. Nothing supplied by an HTTP caller reaches these queries.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {createHash,generateKeyPairSync,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'

const {PGHOST:root,PGDATA:data,GUUU_CHECK_ID:id}=process.env
const args=['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',root,'-p','5432','-U','guuu','-d','guuu']
const orgs=['load_a','load_b'],docs=['note_a','note_b'],space='common'
const devices=['alpha','beta','gamma','delta','epsilon']
const noteSizes=[1,5,20,1,5,20]
const noteOrgs=noteSizes.map((_,i)=>'single_'+i)
const digest=token=>createHash('sha256').update(token).digest('hex')
let ready=false

function sql(input){
  const result=spawnSync('psql',args,{input,encoding:'utf8',timeout:5000})
  assert.equal(result.status,0,'Échec du contrôle PostgreSQL de charge')
  return result.stdout.trim()
}

export async function fixture(single=false){
  assert.match(root,/^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}$/)
  assert.equal(data,root+'/data')
  for(const path of [root,data]){
    assert.equal(realpathSync(path),path)
    assert.equal(statSync(path).uid,process.getuid())
    assert.equal(statSync(path).mode & 0o777,0o700)
  }
  assert.ok(id && readFileSync(root+'/restart-id','utf8')===id)
  assert.equal(sql(`SELECT current_setting('data_directory'),current_setting('unix_socket_directories'),
    current_setting('listen_addresses'),current_setting('fsync'),current_setting('synchronous_commit'),
    inet_server_addr() IS NULL,current_setting('server_version_num')::int/10000`),data+'|'+root+'||on|on|t|18')
  const statements=['BEGIN;']
  const groups=[]
  for(const [index,org] of (single?noteOrgs:orgs).entries()){
    const roster=single?Array.from({length:noteSizes[index]},(_,i)=>'editor_'+i):devices
    statements.push(`INSERT INTO organizations VALUES ('${org}');
      INSERT INTO spaces(org,space) VALUES ('${org}','${space}');`)
    const people=roster.map(device=>{
      const {publicKey,privateKey}=generateKeyPairSync('ed25519')
      const hex=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('hex')
      statements.push(`INSERT INTO devices(org,device,subject,public_key)
        VALUES ('${org}','${device}','u_${device}',decode('${hex}','hex'));
        INSERT INTO members(org,space,device,role) VALUES ('${org}','${space}','${device}','editor');`)
      return {device,role:'editor',privateKey:privateKey.export({format:'pem',type:'pkcs8'}),
        publicKey:publicKey.export({format:'pem',type:'spki'})}
    })
    const authors=people.map(({device,publicKey})=>[device,publicKey])
    for(const doc of single?['shared_'+index]:docs){
      statements.push(`INSERT INTO documents(org,space,doc) VALUES ('${org}','${space}','${doc}');`)
      const keys=new Map([[1,await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])]])
      groups.push(people.map(person=>{
        const token=randomBytes(32).toString('hex')
        const hash=digest(token)
        statements.push(`INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at)
          VALUES (decode('${hash}','hex'),'${org}','${space}','${doc}','${person.device}',
          'u_${person.device}',clock_timestamp()+interval '5 minutes');`)
        return {...person,org,space,doc,token,keys,authors}
      }))
    }
  }
  statements.push('COMMIT;')
  sql(statements.join('\n'))
  ready=true
  return groups
}

function validateGroups(groups){
  assert.ok(ready)
  assert.deepEqual(groups.map(g=>g.length),noteSizes)
  for(const [i,group] of groups.entries())for(const [j,user] of group.entries()){
    assert.ok(user.org===noteOrgs[i] && user.space===space && user.doc==='shared_'+i && user.device==='editor_'+j)
  }
}

// Preserve the expired rows so that replay tests exercise expiry, not a
// missing digest. New sessions copy only the scope of a genuinely expired row.
export function renew(groups,simulate){
  validateGroups(groups)
  const members=groups.flat()
  const tokens=members.map(()=>randomBytes(32).toString('hex'))
  const rows=members.map(({token},i)=>`(decode('${digest(token)}','hex'),decode('${digest(tokens[i])}','hex'))`)
  const count=sql(`BEGIN;
    ${simulate?`UPDATE sessions SET issued_at=now()-interval '6 minutes',expires_at=now()-interval '1 minute'
      WHERE org IN ('${noteOrgs.join("','")}');`:''}
    WITH issued AS (
      INSERT INTO sessions(digest,org,space,doc,device,subject,expires_at)
      SELECT v.fresh,s.org,s.space,s.doc,s.device,s.subject,clock_timestamp()+interval '5 minutes'
      FROM sessions s JOIN (VALUES ${rows.join(',')}) v(old,fresh) ON s.digest=v.old
      WHERE s.org IN ('${noteOrgs.join("','")}') AND s.expires_at<=clock_timestamp()
      RETURNING 1
    ) SELECT count(*) FROM issued;
    COMMIT;`)
  assert.equal(Number(count),members.length)
  members.forEach((member,i)=>{member.token=tokens[i]})
}

function journalRows(names){
  return sql(`SELECT org,space,doc,head,comment_head,count(*),count(DISTINCT op),count(DISTINCT device),
    count(DISTINCT seq),min(seq),max(seq),bool_and(m.generation=1 AND epoch=1 AND channel='text' AND version=1)
    FROM documents d JOIN messages m USING(org,space,doc)
    WHERE org IN ('${names.join("','")}') GROUP BY org,space,doc,head,comment_head ORDER BY org,space,doc`).split('\n')
}

function expected(org,doc,count,writers){
  assert.ok(Number.isSafeInteger(count) && count>=writers)
  return [org,space,doc,count,0,count,count,writers,count,1,count,'t'].join('|')
}

export function verifyJournal(counts){
  assert.ok(ready && counts.length===4)
  assert.deepEqual(journalRows(orgs),orgs.flatMap((org,i)=>docs.map((doc,j)=>
    expected(org,doc,counts[i*docs.length+j],devices.length))))
}

export function verifyNotes(groups,counts){
  validateGroups(groups)
  assert.equal(counts.length,noteSizes.length)
  assert.deepEqual(journalRows(noteOrgs),groups.map(([{org,doc}],i)=>expected(org,doc,counts[i],noteSizes[i])))
}

// SHARE permits reads but blocks the INSERT after the provisional head update.
// Observe the exact blocker rather than guessing when to kill the relay.
export async function holdWrites(){
  assert.ok(ready)
  const child=spawn('psql',args,{stdio:['pipe','pipe','ignore']})
  const closed=once(child,'close')
  const lines=createInterface({input:child.stdout})
  const first=once(lines,'line',{signal:AbortSignal.timeout(5000)})
  child.stdin.write(`BEGIN;
    SET LOCAL lock_timeout='3s';
    SET LOCAL idle_in_transaction_session_timeout='15s';
    LOCK TABLE public.messages IN SHARE MODE;
    SELECT pg_backend_pid();\n`)
  try{
    const [pid]=await Promise.race([first,closed.then(()=>[])])
    assert.match(pid,/^[0-9]+$/)
    return {
      async blocked(){
        const deadline=performance.now()+2500
        do{
          if(sql(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity JOIN pg_locks USING(pid)
            WHERE datname='guuu' AND state='active' AND wait_event_type='Lock'
              AND relation='public.messages'::regclass AND mode='RowExclusiveLock' AND NOT granted
              AND ${pid}=ANY(pg_blocking_pids(pid)))`)==='t')return
          await wait(20)
        }while(performance.now()<deadline)
        assert.fail('Aucune écriture du relais bloquée par le banc')
      },
      async release(){
        child.stdin.end('ROLLBACK;\n')
        assert.equal((await closed)[0],0)
      }
    }
  }catch(error){
    child.kill()
    await closed
    throw error
  }
}
