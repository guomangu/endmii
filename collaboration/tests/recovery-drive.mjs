// Offline handover. The private station never supplies kits to the relay.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {lstatSync,readdirSync,realpathSync} from 'node:fs'
import {resolve} from 'node:path'
import {objects} from './objects.mjs'
import {withTarget} from './recovery-pg.mjs'
import {checkpoint,freezeSource,recover} from './recovery.mjs'
import {createVault,readArchive} from './recovery-vault.mjs'

export async function moveDrive(host,s3,dir,restoreStation,run,{privateValues=[],confidential=()=>{}}={}){
  const info=lstatSync(dir)
  assert(info.isDirectory() && realpathSync(dir)===resolve(dir) && info.uid===process.getuid() &&
    (info.mode&0o7777)===0o700 && readdirSync(dir).length===0,'Dossier de transfert privé vide requis')
  assert(typeof restoreStation==='function' && typeof run==='function')
  const authority=dir+'/authority',file=dir+'/current.guuu'
  await createVault(authority)
  await checkpoint(host,s3,authority,file)
  const last=await freezeSource(host,s3,authority)
  // readArchive checks the checkpoint against the independent, frozen witness.
  await readArchive(authority,file)
  await restoreStation(createHash('sha256').update(JSON.stringify(last)).digest('hex'))
  return withTarget(async target=>{
    assert.notEqual(target,host)
    const replacement=await objects(privateValues,confidential)
    try{
      return await recover(target,replacement,authority,file,()=>run(target,replacement))
    }finally{await replacement.close()}
  })
}
