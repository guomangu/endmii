// The test keeps client keys in memory across a real WAL recovery.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,realpathSync,statSync,unlinkSync} from 'node:fs'

export function restartCluster(){
  const {PGHOST:root,PGDATA:data,GUUU_CHECK_ID:id}=process.env
  assert.match(root,/^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}$/)
  assert.equal(data,root+'/data')
  for(const path of [root,data]){
    assert.equal(realpathSync(path),path)
    assert.equal(statSync(path).uid,process.getuid())
    assert.equal(statSync(path).mode & 0o777,0o700)
  }
  const marker=root+'/restart-id'
  assert.ok(id && readFileSync(marker,'utf8')===id)
  function check(){
    const row=execFileSync('psql',['-X','-w','-At','-h',root,'-p','5432','-U','guuu','-d','guuu','-c',
      "SELECT current_setting('data_directory'),current_setting('unix_socket_directories'),current_setting('listen_addresses'),current_setting('fsync'),current_setting('synchronous_commit'),inet_server_addr() IS NULL,pg_postmaster_start_time()"],{encoding:'utf8'}).trim()
    assert.ok(row.startsWith(data+'|'+root+'||on|on|t|'))
    return row
  }
  const before=check()
  unlinkSync(marker)
  execFileSync('pg_ctl',['-D',data,'-m','immediate','-w','stop'],{stdio:'inherit'})
  execFileSync('pg_ctl',['-D',data,'-l',root+'/server.log','-w','start'],{stdio:'inherit'})
  assert.notEqual(check(),before)
}
