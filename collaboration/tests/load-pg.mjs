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
let ready=false

function sql(input){
  const result=spawnSync('psql',args,{input,encoding:'utf8',timeout:5000})
  assert.equal(result.status,0,'Échec du contrôle PostgreSQL de charge')
  return result.stdout.trim()
}

export async function fixture(){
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
  for(const org of orgs){
    statements.push(`INSERT INTO organizations VALUES ('${org}');
      INSERT INTO spaces(org,space) VALUES ('${org}','${space}');`)
    const people=devices.map(device=>{
      const {publicKey,privateKey}=generateKeyPairSync('ed25519')
      const hex=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('hex')
      statements.push(`INSERT INTO devices(org,device,subject,public_key)
        VALUES ('${org}','${device}','u_${device}',decode('${hex}','hex'));
        INSERT INTO members(org,space,device,role) VALUES ('${org}','${space}','${device}','editor');`)
      return {device,role:'editor',privateKey:privateKey.export({format:'pem',type:'pkcs8'}),
        publicKey:publicKey.export({format:'pem',type:'spki'})}
    })
    const authors=people.map(({device,publicKey})=>[device,publicKey])
    for(const doc of docs){
      statements.push(`INSERT INTO documents(org,space,doc) VALUES ('${org}','${space}','${doc}');`)
      const keys=new Map([[1,await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])]])
      groups.push(people.map(person=>{
        const token=randomBytes(32).toString('hex')
        const hash=createHash('sha256').update(token).digest('hex')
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

export function verifyJournal(counts){
  assert.ok(ready && counts.length===4 && counts.every(n=>Number.isSafeInteger(n) && n>=devices.length))
  const rows=sql(`SELECT org,space,doc,head,comment_head,count(*),count(DISTINCT op),count(DISTINCT device),
    count(DISTINCT seq),min(seq),max(seq),bool_and(m.generation=1 AND epoch=1 AND channel='text' AND version=1)
    FROM documents d JOIN messages m USING(org,space,doc)
    WHERE org IN ('load_a','load_b') GROUP BY org,space,doc,head,comment_head ORDER BY org,space,doc`)
  assert.deepEqual(rows.split('\n'),orgs.flatMap((org,i)=>docs.map((doc,j)=>{
    const count=counts[i*docs.length+j]
    return [org,space,doc,count,0,count,count,devices.length,count,1,count,'t'].join('|')
  })))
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
