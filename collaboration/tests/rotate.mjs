// Trusted workstation for the disposable editor only. No key material goes to
// psql. Hold the space lock across validation, issuance and the final barrier.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createPrivateKey,createPublicKey,randomBytes} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdtempSync,
  openSync,readFileSync,readdirSync,realpathSync,renameSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {createInterface} from 'node:readline'

const devices=['alice','bob','reader','admin']
const channels=['keys','commentKeys','presenceKeys']
function directory(path){
  assert.equal(realpathSync(path),path)
  const st=lstatSync(path)
  assert(st.isDirectory() && st.uid===process.getuid() && (st.mode&0o7777)===0o700)
}
function read(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const st=fstatSync(fd)
    assert(st.isFile() && st.uid===process.getuid() && (st.mode&0o7777)===0o600 && st.size<=16384)
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}
function sync(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function validate(kit,id,epoch,state,active){
  assert.equal(Object.keys(kit).sort().join(','),'activeDevices,authors,commentKeys,device,doc,epoch,keys,org,presenceKeys,privateKey,role,space')
  assert(kit.epoch===epoch && kit.device===id && kit.space==='essai' && kit.org==='atelier' && kit.doc===state.doc)
  assert.equal(kit.role,state.members[id].role)
  assert.deepEqual(kit.activeDevices,active)
  const authors=new Map(kit.authors)
  assert.equal(authors.size,6)
  const publicKey=createPublicKey(createPrivateKey(kit.privateKey))
  assert.equal(publicKey.export({type:'spki',format:'pem'}),authors.get(id))
  for(const device of devices){
    const key=createPublicKey(authors.get(device))
    assert.equal(key.asymmetricKeyType,'ed25519')
    assert.equal(Buffer.from(key.export({format:'jwk'}).x,'base64url').toString('hex'),state.members[device].key)
  }
  const seen=new Set()
  for(const channel of channels){
    assert.equal(kit[channel].length,epoch)
    for(const [i,row] of kit[channel].entries()){
      const raw=Buffer.from(row[1],'base64')
      assert(row.length===2 && row[0]===i+1 && raw.length===32 && raw.toString('base64')===row[1] && !seen.has(row[1]))
      seen.add(row[1])
    }
  }
}
function issue(keys,previous,state){
  const epoch=previous+1
  const members=state.members
  assert.deepEqual(Object.keys(members).sort(),[...devices].sort())
  const active=devices.filter(id=>!members[id].revoked)
  assert(active.includes('admin') && active.length===devices.length-previous)
  const prior=id=>keys+'/'+id+'-'+previous+'.json'
  const admin=read(prior('admin'))
  const before=admin.activeDevices
  assert.deepEqual(before,devices.filter(id=>before.includes(id)))
  assert(before.length===active.length+1 && active.every(id=>before.includes(id)))
  const base=new Map()
  for(const id of active){
    const kit=read(prior(id))
    validate(kit,id,previous,state,before)
    for(const field of [...channels,'authors'])assert.deepEqual(kit[field],admin[field])
    base.set(id,kit)
  }
  const name=id=>id+'-'+epoch+'.json'
  const stage=keys+'/.rotation-'+epoch
  const files=readdirSync(keys)
  for(const id of devices)if(!active.includes(id))assert(!files.includes(name(id)))
  // A killed process leaves either an unreferenced private scratch directory
  // or a complete generation. Resume only from that exact generation.
  if(!files.includes('.rotation-'+epoch)){
    assert(active.every(id=>!files.includes(name(id))))
    const tmp=mkdtempSync(keys+'/.preparing-')
    const rings=Object.fromEntries(channels.map(c=>[c,[...admin[c],[epoch,randomBytes(32).toString('base64')]]]))
    for(const [id,kit] of base){
      const value={...kit,...rings,activeDevices:active,epoch}
      writeFileSync(tmp+'/'+name(id),JSON.stringify(value),{mode:0o600,flag:'wx',flush:true})
    }
    sync(tmp)
    renameSync(tmp,stage)
    sync(keys)
  }
  directory(stage)
  assert.deepEqual(readdirSync(stage).sort(),active.map(name).sort())
  const rotated=read(stage+'/'+name('admin'))
  for(const [id,kit] of base){
    const path=stage+'/'+name(id)
    const next=read(path)
    validate(next,id,epoch,state,active)
    const rings={}
    for(const c of channels){
      assert.deepEqual(next[c].slice(0,previous),kit[c])
      rings[c]=rotated[c]
    }
    assert.deepEqual(next,{...kit,...rings,epoch,activeDevices:active})
    if(files.includes(name(id))){
      const source=lstatSync(path),target=lstatSync(keys+'/'+name(id))
      assert(source.dev===target.dev && source.ino===target.ino)
    }
  }
  for(const id of active)if(!files.includes(name(id)))linkSync(stage+'/'+name(id),keys+'/'+name(id))
  sync(keys)
}
async function rotate(keys,n){
  assert(process.argv.length===4 && /^[123]$/.test(n))
  assert.match(keys,/^\/tmp\/guuu-pg-[a-zA-Z0-9]{9}\/profile-kits$/)
  const host=dirname(keys)
  directory(host)
  directory(keys)
  const epoch=Number(n)+1
  const child=spawn('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h',host,'-p','5432','-U','guuu','-d','guuu'],
    {stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH},timeout:15000})
  child.stdin.on('error',()=>{})
  const closed=once(child,'close')
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  try{
    child.stdin.write(`SELECT current_setting('data_directory'),current_setting('listen_addresses'),inet_server_addr() IS NULL;
BEGIN;
SELECT epoch FROM spaces WHERE org='atelier' AND space='essai' AND rotation_pending AND epoch=${epoch} FOR UPDATE;
WITH roster AS (SELECT m.device,m.role,m.revoked,encode(d.public_key,'hex') AS key
 FROM members m JOIN devices d USING(org,device)
 WHERE m.org='atelier' AND m.space='essai' FOR SHARE OF m,d)
SELECT json_build_object('members',(SELECT json_object_agg(device,roster) FROM roster),'doc',
 (SELECT doc FROM documents WHERE org='atelier' AND space='essai' AND generation=1 FOR SHARE));
`)
    assert.equal((await lines.next()).value,host+'/data||t')
    assert.equal((await lines.next()).value,String(epoch))
    issue(keys,Number(n),JSON.parse((await lines.next()).value))
    child.stdin.end(`UPDATE spaces SET rotation_pending=false WHERE org='atelier' AND space='essai'
 AND rotation_pending AND epoch=${epoch} RETURNING epoch;
COMMIT;
`)
    assert.equal((await lines.next()).value,String(epoch))
    assert.equal((await closed)[0],0)
  }finally{child.stdin.destroy();child.kill();await closed}
}
try{
  await rotate(...process.argv.slice(2))
  console.log('Rotation confirmée. Remettez les nouveaux kits aux seuls membres actifs.')
}catch{
  console.error('Rotation non confirmée. Contrôlez le registre et les kits avant toute remise.')
  process.exitCode=1
}
