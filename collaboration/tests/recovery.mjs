// Operator-side recovery drill, exclusively for the disposable loopback lab.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createPublicKey,randomBytes} from 'node:crypto'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {dump,restore,withTarget} from './recovery-pg.mjs'
import {archive,createVault,readArchive,witness,withFrozenArchive} from './recovery-vault.mjs'
import {captureObjects,restoreObjects} from './recovery-objects.mjs'
import {objects} from './objects.mjs'

import {verifyMessage} from '../../portable/team/web-signatures.mjs'

async function signatures({tables}){
  const bytes=value=>Buffer.from(value.slice(2),'hex')
  for(const row of tables.messages){
    const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:bytes(row.public_key).toString('base64url')}})
    const valid=await verifyMessage({...row,operation:row.op,v:row.version,
      cipher:bytes(row.payload).toString('base64'),signature:bytes(row.signature).toString('base64')},
      key.export({type:'spki',format:'pem'}))
    assert(valid,'Signature de contribution invalide')
  }
}

// Quiesce writers before taking a final checkpoint. The witness is issued
// independently, never from the archive provided to the replacement server.
export async function checkpoint(host,s3,authority,file){
  const state=await dump(host)
  await signatures(state)
  const blobs=await captureObjects(s3,state)
  await archive(authority,file,state,blobs)
  return {rows:state.tables.messages.length,blobs:blobs.length}
}
async function restoreState(target,s3,{dump:state,objects:blobs},verify){
  await signatures(state)
  await restoreObjects(s3,state,blobs)
  verify()
  await restore(target,state)
  const fresh=await dump(target)
  assert(JSON.stringify(fresh)===JSON.stringify(state),'Relecture PostgreSQL divergente')
  const result=spawnSync('psql',['-X','-w','-At','-h',target,'-p','5432','-U','guuu','-d','guuu','-c',
    'SELECT (SELECT count(*) FROM sessions),(SELECT count(*) FROM invitations)'],
    {encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH}})
  assert(result.status===0 && result.stdout.trim()==='0|0','Accès transitoires restaurés')
  const copied=await captureObjects(s3,fresh)
  assert(JSON.stringify(copied)===JSON.stringify(blobs),'Relecture objets divergente')
}
export function recover(target,s3,authority,file,open){
  return withFrozenArchive(authority,file,async(data,verify,consume)=>{
    await restoreState(target,s3,data,verify)
    consume()
    return open()
  })
}
export async function freezeSource(host,s3,authority){
  const last=await dump(host,{freeze:true})
  assert.throws(()=>dump(host))
  const stopped=spawnSync('pg_ctl',['-D',host+'/data','-m','fast','-w','stop'],{stdio:'ignore',timeout:30000})
  assert(stopped.status===0 && !existsSync(host+'/data/postmaster.pid'))
  await s3.close()
  await witness(authority,last,{frozen:true})
  return last
}

export async function exerciseRecovery({host,s3,sql,privateValues,confidential,replay}){
  const dir=mkdtempSync('/tmp/guuu-trust-')
  const authority=dir+'/authority',file=dir+'/current.guuu',old=dir+'/before.guuu'
  try{
    await createVault(authority)
    sql("INSERT INTO invitations(org,space,device,subject,public_key,epoch,role,digest) SELECT org,'shared',device,subject,public_key,1,'commenter',decode('"+randomBytes(32).toString('hex')+"','hex') FROM devices WHERE org='httpteam' AND device='guest'")
    assert.equal(sql('SELECT count(*) FROM invitations'),'1')
    assert(Number(sql('SELECT count(*) FROM sessions'))>0)
    await checkpoint(host,s3,authority,old)
    await witness(authority,await dump(host))
    const previous=await readArchive(authority,old)
    await assert.rejects(withFrozenArchive(authority,old,async()=>{}))
    sql("UPDATE members SET revoked=true WHERE org='httpteam' AND device='beta'")
    const start=performance.now()
    const counts=await checkpoint(host,s3,authority,file)
    assert(counts.rows>0 && counts.blobs===2)
    assert.equal(counts.rows,Number(sql('SELECT count(*) FROM messages')))
    const last=await freezeSource(host,s3,authority)
    const since=performance.now()
    await assert.rejects(async()=>readArchive(authority,old))
    await assert.rejects(async()=>witness(authority,previous.dump))
    await assert.rejects(async()=>archive(authority,file,last,[]))
    const damaged=readFileSync(file)
    confidential(damaged)
    damaged[Math.floor(damaged.length/2)]^=1
    writeFileSync(dir+'/broken.guuu',damaged,{flag:'wx',mode:0o600})
    await assert.rejects(async()=>readArchive(authority,dir+'/broken.guuu'))
    await withTarget(async target=>{
      assert.notEqual(target,host)
      const replacement=await objects(privateValues,confidential)
      try{
        const {dump:state,objects:blobs}=await readArchive(authority,file)
        await assert.rejects(async()=>restoreObjects(replacement,state,blobs.slice(1)))
        await recover(target,replacement,authority,file,async()=>{
          assert.throws(()=>witness(authority,last))
          assert.throws(()=>restore(target,state))
          const result=spawnSync('psql',['-X','-w','-At','-h',target,'-p','5432','-U','guuu','-d','guuu','-c',
            "SELECT (SELECT count(*) FROM sessions),(SELECT count(*) FROM invitations),revoked FROM members WHERE org='httpteam' AND device='beta'"],
            {encoding:'utf8',timeout:10000})
          assert(result.status===0 && result.stdout.trim()==='0|0|t')
          await replay(target,replacement)
        })
        await assert.rejects(withFrozenArchive(authority,file,async()=>{}))
        console.log('Secours PG et S3 · messages vérifiés '+counts.rows+', objets '+counts.blobs+
          ', sauvegarde et arrêt '+Math.round(since-start)+' ms, contrôles et reprise '+Math.round(performance.now()-since)+' ms')
      }finally{await replacement.close()}
    })
  }finally{rmSync(dir,{recursive:true,force:true})}
}
