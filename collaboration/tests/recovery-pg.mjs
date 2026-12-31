// Offline synthetic PostgreSQL 18 fixture only. No credentials or data in argv.
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {appendFileSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,rmSync} from 'node:fs'

const maximum=64*1024*1024
const order={
  organizations:'org',spaces:'org,space',devices:'org,device',members:'org,space,device',
  oidc_identities:'org,issuer,sub',documents:'org,space,doc',document_logins:'org,space,doc,device',
  drive_spaces:'org,space',drive_documents:'org,space,doc',drive_used_keys:'public_key',
  messages:'org,space,doc,generation,channel,seq',snapshots:'org,space,doc,generation,channel'
}
const names=Object.keys(order)
const locked=[...names,'sessions','invitations']
const inventory='jsonb_build_object('+names.map(name=>
  `'${name}',COALESCE((SELECT jsonb_agg(to_jsonb(t)${name==='spaces'?" - 'rotation_xid'":''}
    ORDER BY ${order[name]}) FROM public.${name} t),'[]'::jsonb)`).join(',')+')'

function requireValid(condition){
  if(!condition)throw new Error('Archive ou environnement PostgreSQL non conforme')
}
function execute(program,args,input=''){
  const result=spawnSync(program,args,{
    input,encoding:'utf8',timeout:90000,maxBuffer:maximum,
    env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,TMPDIR:'/tmp',LC_ALL:'C'}
  })
  if(result.status!==0)throw new Error('Échec de la recette PostgreSQL privée ('+program+')')
  return result.stdout.trim()
}
function sql(host,statement,db='guuu'){
  requireValid(typeof host==='string' && /^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}$/.test(host))
  for(const path of [host,host+'/data',host+'/.s.PGSQL.5432']){
    const info=lstatSync(path)
    requireValid(realpathSync(path)===path && info.uid===process.getuid() && (info.mode&0o777)===0o700
      && (path.endsWith('5432')?info.isSocket():info.isDirectory()))
  }
  return execute('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U','guuu','-d',db],`
    SET search_path=pg_catalog;
    SET bytea_output='hex';
    SET lock_timeout='5s';
    SET statement_timeout='60s';
    DO $$ BEGIN
      IF current_setting('data_directory')<>'${host}/data' OR current_setting('unix_socket_directories')<>'${host}'
        OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL
        OR current_setting('server_version_num')::int/10000<>18
        OR current_setting('fsync')<>'on' OR current_setting('synchronous_commit')<>'on'
      THEN RAISE EXCEPTION 'isolation'; END IF;
    END $$;
    ${statement}`)
}

// Unique positive sequences plus count=max=head exclude both gaps and lost tails.
const continuity=`
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.documents d CROSS JOIN (VALUES ('text'), ('comment')) c(channel)
    LEFT JOIN public.messages m ON (m.org,m.space,m.doc,m.channel)=(d.org,d.space,d.doc,c.channel)
    GROUP BY d.org,d.space,d.doc,c.channel
    HAVING count(m.seq)<>coalesce(max(m.seq),0)
      OR count(m.seq)<>CASE WHEN c.channel='text' THEN d.head ELSE d.comment_head END
      OR bool_or(m.generation<>d.generation)
  ) OR EXISTS (
    SELECT 1 FROM (
      SELECT m.*, s.epoch AS current_epoch,lag(m.epoch) OVER w AS prior_epoch,
        first_value(version) OVER w AS first_version,lag(version) OVER w AS prior_version
      FROM public.messages m JOIN public.spaces s USING(org,space)
      WINDOW w AS (PARTITION BY org,space,doc,generation,channel ORDER BY seq)
    ) j WHERE epoch>current_epoch OR epoch<prior_epoch OR (seq>1 AND NOT (
      (first_version IN (1,2) AND version=1) OR (first_version=3 AND version=4)
      OR (first_version=5 AND version=6)
      OR (first_version=7 AND version>=8 AND (prior_version=10)=(version=11))))
  ) OR EXISTS (
    SELECT 1 FROM public.snapshots a JOIN public.spaces s USING(org,space)
    JOIN public.messages m USING(org,space,doc,generation,channel)
    WHERE a.epoch>s.epoch OR (m.seq=a.frontier AND a.epoch<m.epoch) OR (m.seq=1 AND m.version IN (5,7))
  ) THEN RAISE EXCEPTION 'journal'; END IF;
END $$;`

function rights(tables){
  requireValid(tables && Object.keys(tables).length===names.length && names.every(k=>Array.isArray(tables[k])))
  const hash=createHash('sha256')
  for(const name of names){
    if(name==='messages'||name==='snapshots')continue
    hash.update(name)
    for(const row of tables[name]){
      const fields=Object.keys(row).filter(k=>!['head','comment_head','label'].includes(k)).sort()
      hash.update(JSON.stringify(row,fields))
    }
  }
  return hash.digest('hex')
}

export function dump(host,{freeze=false}={}){
  // The single remaining connection takes the final inventory. A restart
  // alone cannot reopen this disposable source after a planned handoff.
  const fence=freeze?`
\\! psql -X -w -q -h ${host} -p 5432 -U guuu -d postgres -c 'ALTER DATABASE guuu ALLOW_CONNECTIONS false'
    DO $$ BEGIN
      IF (SELECT datallowconn FROM pg_database WHERE datname=current_database())
        OR EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid())
      THEN RAISE EXCEPTION 'other database session'; END IF;
    END $$;`:''

  const tables=JSON.parse(sql(host,`
    ${fence}
    BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    ${continuity}
    SELECT ${inventory};
    COMMIT;`),(_,value)=>{
    if(typeof value==='number')requireValid(Number.isSafeInteger(value))
    return value
  })
  return {tables,rights:rights(tables)}
}

export function restore(host,archive){
  const data=Buffer.from(JSON.stringify(archive.tables))
  requireValid(data.length<=maximum)
  const tables=JSON.parse(data.toString())
  requireValid(rights(tables)===archive.rights)
  // Only base64 enters COPY, never interpolate individual fields as SQL.
  // Migration 011 registers current keys via triggers before the older tombstones.
  const inserts=names.map(name=>`
    INSERT INTO public.${name}
    SELECT r.* FROM pg_temp.backup b,
      jsonb_populate_recordset(NULL::public.${name},b.tables->'${name}') AS r
    ${name==='drive_used_keys'?'ON CONFLICT DO NOTHING':''};`).join('\n')
  sql(host,`
    BEGIN;
    LOCK TABLE ${locked.map(t=>'public.'+t).join(',')} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF ${locked.map(t=>'EXISTS(SELECT FROM public.'+t+')').join(' OR ')}
      THEN RAISE EXCEPTION 'destination'; END IF;
    END $$;
    CREATE TEMP TABLE encoded(line text) ON COMMIT DROP;
    COPY pg_temp.encoded FROM STDIN;
${data.toString('base64')}
\\.
    CREATE TEMP TABLE backup ON COMMIT DROP AS
      SELECT convert_from(decode(line,'base64'),'UTF8')::jsonb AS tables FROM pg_temp.encoded;
    ${inserts}
    ${continuity}
    DO $$ BEGIN
      IF (SELECT tables FROM pg_temp.backup) IS DISTINCT FROM ${inventory}
      THEN RAISE EXCEPTION 'round trip'; END IF;
    END $$;
    COMMIT;`)
}

export async function withTarget(run){
  const host='/tmp/guuu-pg-'+randomBytes(5).toString('hex').slice(0,9)
  const data=host+'/data'
  mkdirSync(host,{mode:0o700})
  try{
    execute('initdb',['-D',data,'-U','guuu','--encoding=UTF8','--no-locale','--auth-local=trust','--auth-host=reject'])
    appendFileSync(data+'/postgresql.conf',`
listen_addresses=''
unix_socket_directories='${host}'
unix_socket_permissions=0700
port=5432
fsync=on
synchronous_commit=on
`)
    execute('pg_ctl',['-D',data,'-l',host+'/server.log','-w','start'])
    sql(host,'CREATE DATABASE guuu;','postgres')
    for(let i=1;i<=11;i++){
      const migration=new URL('../migrations/'+String(i).padStart(3,'0')+'.sql',import.meta.url)
      sql(host,'RESET search_path;\n'+readFileSync(migration,'utf8'))
    }
    return await run(host)
  }finally{
    if(existsSync(data+'/postmaster.pid'))execute('pg_ctl',['-D',data,'-m','fast','-w','stop'])
    rmSync(host,{recursive:true})
  }
}
