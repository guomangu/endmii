// Trusted workstation for the disposable editor only. No private key goes to
// psql. Hold the space lock across validation, issuance and the final barrier.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdtempSync,
  openSync,readFileSync,readdirSync,realpathSync,renameSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {createInterface} from 'node:readline'

const devices=['alice','bob','reader','admin']
const roster=[...devices,'guest']
const slots=[1,2,3,4]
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
function loginHex(kit){
  const login=createPublicKey(createPrivateKey(kit.loginPrivateKey))
  assert.equal(login.asymmetricKeyType,'ed25519')
  return Buffer.from(login.export({format:'jwk'}).x,'base64url').toString('hex')
}
function validate(kit,id,epoch,state,active){
  const joined=epoch===7-active.length
  assert(joined || (epoch===5-active.length && !active.includes('guest')))
  assert.equal(kit.guestJoined,joined?true:undefined)
  const flag=joined?'guestJoined,':''
  assert.equal(Object.keys(kit).sort().join(','),'activeDevices,authors,commentKeys,device,doc,documentSlot,epoch,'+flag+'keys,loginPrivateKey,org,presenceKeys,privateKey,role,space')
  assert(kit.epoch===epoch && kit.device===id && kit.space==='essai' && kit.org==='atelier' && kit.doc===state.doc)
  assert.equal(kit.documentSlot,state.slot)
  assert.equal(loginHex(kit),state.logins[id])
  assert.equal(kit.role,state.members[id].role)
  assert.deepEqual(kit.activeDevices,active)
  const authors=new Map(kit.authors)
  assert.equal(authors.size,6)
  const publicKey=createPublicKey(createPrivateKey(kit.privateKey))
  assert.equal(publicKey.export({type:'spki',format:'pem'}),authors.get(id))
  for(const device of Object.keys(state.members)){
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
  const joined=Object.hasOwn(members,'guest')
  const enrolledDevices=joined?roster:devices
  assert.deepEqual(Object.keys(members).sort(),[...enrolledDevices].sort())
  if(joined)assert.equal(members.guest.role,'commenter')
  const active=enrolledDevices.filter(id=>!members[id].revoked)
  assert(active.includes('admin') && epoch===5-active.length+(joined?2:0))
  const flags=joined?{guestJoined:true}:{}
  assert.deepEqual(state.documents.map(row=>row.slot),slots)
  const filename=(slot,id,n)=>(slot===1?'':'doc-'+slot+'-')+id+'-'+n+'.json'
  const base=new Map(),seen=new Set()
  function checkChannels(kit,index){
    for(const c of channels){
      const key=kit[c][index][1]
      assert(!seen.has(key))
      seen.add(key)
    }
  }
  const last=read(keys+'/'+filename(1,'admin',previous))
  const before=last.activeDevices
  const priorDevices=last.guestJoined?roster:devices
  assert.deepEqual(before,priorDevices.filter(id=>before.includes(id)))
  const joining=joined && !last.guestJoined
  let identity
  if(joining){
    assert.deepEqual(active,[...before,'guest'])
    identity=read(keys+'/guest-identity.json')
    assert.equal(Object.keys(identity).sort().join(','),'device,org,privateKey,space')
    assert(identity.org==='atelier' && identity.space==='essai' && identity.device==='guest')
  }else{
    assert(before.length===active.length+1 && active.every(id=>before.includes(id)))
  }
  for(const document of state.documents){
    const {slot}=document
    assert(document.scoped_login && document.generation===1)
    assert.deepEqual(Object.keys(document.logins).sort(),[...priorDevices].sort())
    const prior=id=>read(keys+'/'+filename(slot,id,previous))
    const admin=prior('admin')
    const scope={...document,members}
    for(const id of active){
      // Only the acceptance transaction can add guest to members. Clone
      // the history from the validated administrator, not their credentials.
      if(joining && id==='guest'){
        const {privateKey,loginPrivateKey,...history}=admin
        const kit={...history,...identity,role:'commenter'}
        assert.equal(createPublicKey(identity.privateKey).export({type:'spki',format:'pem'}),new Map(history.authors).get(id))
        base.set(filename(slot,id,epoch),{kit,scope})
        continue
      }
      const kit=prior(id)
      validate(kit,id,previous,scope,before)
      for(const field of [...channels,'authors'])assert.deepEqual(kit[field],admin[field])
      base.set(filename(slot,id,epoch),{kit,scope})
    }
    for(let i=0;i<previous;i++)checkChannels(admin,i)
  }
  const stage=keys+'/.rotation-'+epoch
  const files=readdirSync(keys)
  for(const slot of slots)for(const id of roster){
    if(!active.includes(id))assert(!files.includes(filename(slot,id,epoch)))
  }
  // A killed process leaves either an unreferenced private scratch directory
  // or a complete generation. Resume only from that exact generation.
  if(!files.includes('.rotation-'+epoch)){
    assert([...base.keys()].every(name=>!files.includes(name)))
    const tmp=mkdtempSync(keys+'/.preparing-')
    const rings=new Map()
    for(const [name,{kit,scope}] of base){
      if(!rings.has(scope.slot)){
        rings.set(scope.slot,Object.fromEntries(channels.map(c=>
          [c,[...kit[c],[epoch,randomBytes(32).toString('base64')]]])))
      }
      const loginPrivateKey=generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'})
      const value={...kit,...flags,...rings.get(scope.slot),activeDevices:active,epoch,loginPrivateKey}
      writeFileSync(tmp+'/'+name,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true})
    }
    sync(tmp)
    renameSync(tmp,stage)
    sync(keys)
  }
  directory(stage)
  assert.deepEqual(readdirSync(stage).sort(),[...base.keys()].sort())
  const updates=[]
  const enrolled=new Set(state.documents.flatMap(doc=>Object.values(doc.logins)))
  for(const member of Object.values(members)) enrolled.add(member.key)
  for(const [name,{kit,scope}] of base){
    const path=stage+'/'+name
    const next=read(path)
    const key=loginHex(next)
    assert(!enrolled.has(key))
    enrolled.add(key)
    validate(next,kit.device,epoch,{...scope,logins:{[kit.device]:key}},active)
    // Only locally derived public hex, bounded numeric slots and fixed device
    // identifiers enter SQL; never serialize a kit or its private fields.
    updates.push(`(${scope.slot},'${kit.device}',decode('${key}','hex'))`)
    const rotated=read(stage+'/'+filename(scope.slot,'admin',epoch))
    if(kit.device==='admin')checkChannels(next,previous)
    const rings={}
    for(const c of channels){
      assert.deepEqual(next[c].slice(0,previous),kit[c])
      rings[c]=rotated[c]
    }
    assert.deepEqual(next,{...kit,...flags,...rings,epoch,activeDevices:active,loginPrivateKey:next.loginPrivateKey})
    if(files.includes(name)){
      const source=lstatSync(path),target=lstatSync(keys+'/'+name)
      assert(source.dev===target.dev && source.ino===target.ino)
    }
  }
  for(const name of base.keys())if(!files.includes(name))linkSync(stage+'/'+name,keys+'/'+name)
  sync(keys)
  return updates
}
async function rotate(keys,n){
  assert(process.argv.length===4 && /^[1-5]$/.test(n))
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
 WHERE m.org='atelier' AND m.space='essai' FOR SHARE OF m,d),
docs AS (SELECT doc,document_slot AS slot,generation,scoped_login FROM documents
 WHERE org='atelier' AND space='essai' FOR SHARE),
logins AS (SELECT doc,device,encode(public_key,'hex') AS key FROM document_logins
 WHERE org='atelier' AND space='essai' FOR SHARE)
SELECT json_build_object('members',(SELECT json_object_agg(device,roster) FROM roster),
 'documents',(SELECT json_agg(row_to_json(record) ORDER BY slot) FROM
   (SELECT docs.*,(SELECT json_object_agg(device,key) FROM logins WHERE logins.doc=docs.doc) AS logins
    FROM docs) AS record));
`)
    assert.equal((await lines.next()).value,host+'/data||t')
    assert.equal((await lines.next()).value,String(epoch))
    const updates=issue(keys,Number(n),JSON.parse((await lines.next()).value))
    child.stdin.write(`WITH rotated AS (
 INSERT INTO document_logins(org,space,doc,device,public_key)
 SELECT d.org,d.space,d.doc,v.device,v.key
 FROM documents d JOIN (VALUES ${updates.join(',')}) AS v(slot,device,key) ON d.document_slot=v.slot
 WHERE d.org='atelier' AND d.space='essai'
 ON CONFLICT (org,space,doc,device) DO UPDATE SET public_key=excluded.public_key
 RETURNING device)
SELECT count(*) FROM rotated;
`)
    assert.equal((await lines.next()).value,String(updates.length))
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
