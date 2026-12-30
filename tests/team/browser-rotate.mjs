// Offline provisioning only. The relay never reads this directory.
import {createPrivateKey,createPublicKey,randomBytes,sign,verify} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'

const baseRoles={admin:'admin',alice:'editor',bob:'editor',reader:'reader',commenter:'commenter'}
const channels=['keys','commentKeys','presenceKeys']
const basename=(device,n)=>device+'-'+n+'.json'
const receipt=n=>'.epoch-'+n+'.receipt.json'
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
function check(ok){
  if(!ok) throw Error('Rotation refusée.')
}
function directory(path){
  check(isAbsolute(path) && resolve(path)===path && realpathSync(path)===path)
  const stat=lstatSync(path)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
  return readdirSync(path)
}
function read(file){
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=fstatSync(fd)
    check(stat.isFile() && stat.nlink===1 && stat.uid===process.getuid() &&
      (stat.mode&0o7777)===0o600 && stat.size<=16384)
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}
function sync(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function write(path,value){
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
  try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd)}finally{closeSync(fd)}
}
function signed(kits){
  return Buffer.from(JSON.stringify(['GUUU-selective-kits-v1',kits]))
}
function validate(kits,n,admin){
  const roles=new Map(Object.entries(baseRoles))
  if(admin.members) for(const member of admin.members) roles.set(member.device,member.role)
  else roles.set('guest','commenter')
  const names=new Set()
  const expected=['org','space','doc','device','role','token','privateKey','selective','authors','epoch',...channels,...(admin.members?['members']:[])].sort().join()
  const authors=new Map(admin.authors)
  check(authors.size===roles.size && admin.authors.length===roles.size)
  for(const kit of kits){
    check(Object.keys(kit).sort().join()===expected && kit.selective===true && kit.epoch===n &&
      JSON.stringify(kit.members)===JSON.stringify(admin.members) &&
      kit.org===admin.org && kit.space===admin.space && kit.doc===admin.doc && hex(kit.doc) &&
      hex(kit.token) && !names.has(kit.device) && roles.get(kit.device)===kit.role &&
      JSON.stringify(kit.authors)===JSON.stringify(admin.authors))
    names.add(kit.device)
    const publicKey=createPublicKey(createPrivateKey(kit.privateKey))
    check(publicKey.asymmetricKeyType==='ed25519' &&
      publicKey.export({type:'spki',format:'pem'})===authors.get(kit.device))
    const seen=new Set()
    for(const field of channels){
      check(kit[field].length===n)
      for(const [i,item] of kit[field].entries()){
        const [epoch,key]=item
        const raw=Buffer.from(key,'base64')
        check(item.length===2 && epoch===i+1 && raw.length===32 && raw.toString('base64')===key && !seen.has(key))
        seen.add(key)
      }
      check(JSON.stringify(kit[field])===JSON.stringify(kits[0][field]))
    }
  }
  check(names.has('admin'))
}

// Verify every signed epoch up to the independent backup witness. Reject an
// interrupted rotation or any evidence of a newer generation, even if both
// the server snapshot and the witness file were rolled back together.
export function backupAdmin(kitsDir,epoch,historical=false){
  const files=directory(kitsDir)
  const admin=read(join(kitsDir,'admin-1.json'))
  validate([admin],1,admin)
  const publicKey=new Map(admin.authors).get('admin')
  const seed=read(join(kitsDir,'relay.json')).find(row=>row.device==='admin')
  check(seed.selective===true && seed.publicKey===publicKey && seed.token===admin.token &&
    seed.org===admin.org && seed.space===admin.space && seed.doc===admin.doc &&
    JSON.stringify(seed.members)===JSON.stringify(admin.members))
  check(Number.isInteger(epoch) && epoch>=1 && epoch<=admin.authors.length && epoch<=13)
  const allowed=new Set(['.backup-lock','.backup-current.json','.backup-origin.json','relay.json'])
  for(const [id] of admin.authors){
    check(typeof id==='string' && /^(?:admin|alice|bob|commenter|reader|guest|g_[a-f0-9]{16})$/.test(id))
    allowed.add(basename(id,1))
    if(id==='guest' || id.startsWith('g_')){
      allowed.add(id+'-public.json')
      allowed.add(id+'-identity.json')
      if(id.startsWith('g_')) for(let i=2;i<=epoch;i++) allowed.add(basename(id,i))
    }
  }
  let prior=admin
  for(let n=2;n<=epoch;n++){
    const dest=join(kitsDir,'epoch-'+n)
    allowed.add('epoch-'+n)
    allowed.add(receipt(n))
    const names=directory(dest).sort()
    check(names.length<=admin.authors.length)
    const issued=names.map(file=>{
      const kit=read(join(dest,file))
      check(file===basename(kit.device,n))
      return kit
    })
    validate(issued,n,admin)
    const signature=read(join(kitsDir,receipt(n)))
    check(typeof signature==='string' && Buffer.from(signature,'base64').toString('base64')===signature &&
      verify(null,signed(issued),publicKey,Buffer.from(signature,'base64')))
    const current=issued.find(kit=>kit.device==='admin')
    check(current.token===admin.token && current.privateKey===admin.privateKey)
    for(const field of channels)
      check(JSON.stringify(current[field].slice(0,-1))===JSON.stringify(prior[field]))
    prior=current
  }
  if(!historical) check(files.every(file=>allowed.has(file)))
  return {doc:admin.doc,publicKey,privateKey:admin.privateKey}
}

// All offline trust-directory operations are synchronous. Never reclaim an
// existing lock automatically, including one left behind by a killed process.
export function withTrustLock(kits,run){
  directory(kits)
  const path=join(kits,'.backup-lock')
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
  try{
    const owner=fstatSync(fd,{bigint:true})
    writeFileSync(fd,JSON.stringify({pid:process.pid}))
    fsyncSync(fd)
    sync(kits)
    try{
      return run()
    }finally{
      const current=lstatSync(path,{bigint:true})
      check(current.dev===owner.dev && current.ino===owner.ino && current.nlink===1n)
      unlinkSync(path)
      sync(kits)
    }
  }finally{closeSync(fd)}
}

export function rotate(...args){
  return withTrustLock(args[0],()=>rotateLocked(...args))
}

function rotateLocked(kitsDir,stateDir,epoch,beforeCommit=()=>{},beforePublish=()=>{},issue=null){
  check(Number.isInteger(epoch) && epoch>=1 && epoch<=13)
  const state=browserState({directory:stateDir,create:false})
  const store=openStore(state.path,state)
  try{
    state.ready()
    check(state.selective)
    const existing=directory(kitsDir)
    const next=issue ? epoch : epoch+1
    const admin=read(join(kitsDir,'admin-1.json'))
    const members=admin.members
    const base=Object.keys(baseRoles)
    if(members){
      check(Array.isArray(members) && members.length>=1 && members.length<=8 &&
        JSON.stringify(members)===JSON.stringify(state.members))
    }else{
      check(!issue && !state.members?.length)
      base.push('guest')
    }
    check(next<=base.length+(members?.length??0))
    const expected=['.pending-'+next,'.backup-lock','.backup-current.json','.backup-origin.json','relay.json',...base.map(d=>basename(d,1))]
    if(!members) expected.push('guest-public.json','guest-identity.json')
    const initial=base.map(device=>{
      const kit=read(join(kitsDir,basename(device,1)))
      check(kit.device===device)
      return kit
    })
    for(const {device,role,subject,publicKey} of members??[]){
      check(/^g_[a-f0-9]{16}$/.test(device) && ['reader','commenter','editor'].includes(role))
      expected.push(device+'-public.json',device+'-identity.json')
      for(let n=1;n<=epoch;n++) expected.push(basename(device,n))
      const identity=read(join(kitsDir,device+'-identity.json'))
      check(identity.device===device && identity.role===role && identity.subject===subject &&
        identity.publicKey===publicKey && new Map(admin.authors).get(device)===publicKey &&
        identity.epoch===1 && identity.org===admin.org && identity.space===admin.space && identity.doc===admin.doc)
      initial.push({...admin,device,role,token:identity.token,privateKey:identity.privateKey})
    }
    for(let n=2;n<=next;n++) expected.push('epoch-'+n,receipt(n))
    check(existing.every(name=>expected.includes(name)))
    check(!existing.includes('.pending-'+next) || !existing.includes('epoch-'+next))
    validate(initial,1,admin)
    const {org,space,doc,device,token}=admin
    const context={org,space,doc,device,epoch,generation:1}
    const roster=store.roster(token,context)
    check(roster.blocked===!issue && roster.epoch===epoch)
    const active=roster.devices.map(row=>{
      const kit=initial.find(k=>k.device===row.device)
      check(kit && row.role===kit.role && new Map(admin.authors).get(row.device)===row.publicKey)
      store.pull(kit.token,{...context,device:row.device,channel:'text',after:4096})
      return row.device
    }).sort()
    check(active.includes('admin') && new Set(active).size===active.length)
    // A newly accepted member gets the verified admin history for the
    // preceding epoch, never the administrator's token or signing key.
    function previousKit(history,target){
      const previous=history.find(k=>k.device===target)
      if(previous) return previous
      check(members?.some(member=>member.device===target))
      const original=initial.find(k=>k.device===target)
      const previousAdmin=history.find(k=>k.device==='admin')
      return {...original,epoch:previousAdmin.epoch,...Object.fromEntries(channels.map(field=>[field,previousAdmin[field]]))}
    }
    let prior=initial
    for(let n=2;n<=next;n++){
      const dest=join(kitsDir,'epoch-'+n)
      const proof=join(kitsDir,receipt(n))
      if(!issue && n===next && !existing.includes('epoch-'+n)){
        const stage=join(kitsDir,'.pending-'+n)
        const staging=existing.includes('.pending-'+n)
        const partial=staging?directory(stage):[]
        check(partial.every(file=>active.some(d=>file===basename(d,n))))
        check(staging || !existing.includes(receipt(n)))
        const first=partial.length ? read(join(stage,basename('admin',n))) : null
        const fresh=channels.map(field=>first?first[field][n-1][1]:randomBytes(32).toString('base64'))
        const issued=active.map(device=>{
          const previous=previousKit(prior,device)
          check(previous)
          const kit={...previous,epoch:n}
          channels.forEach((field,i)=>{kit[field]=[...previous[field],[n,fresh[i]]]})
          return kit
        })
        validate(issued,n,admin)
        if(!staging) mkdirSync(stage,{mode:0o700})
        const signature=sign(null,signed(issued),admin.privateKey).toString('base64')
        if(existing.includes(receipt(n))) check(read(proof)===signature)
        for(const kit of issued){
          const file=basename(kit.device,n)
          const path=join(stage,file)
          if(partial.includes(file)) check(JSON.stringify(read(path))===JSON.stringify(kit))
          else write(path,kit)
        }
        sync(stage)
        if(!existing.includes(receipt(n))) write(proof,signature)
        sync(kitsDir)
        beforePublish()
        renameSync(stage,dest)
        sync(kitsDir)
      }
      const files=directory(dest).sort()
      const issued=files.map(file=>{
        const kit=read(join(dest,file))
        check(file===basename(kit.device,n))
        return kit
      })
      validate(issued,n,admin)
      check(verify(null,signed(issued),new Map(admin.authors).get('admin'),Buffer.from(read(proof),'base64')))
      for(const kit of issued){
        const previous=previousKit(prior,kit.device)
        check(previous && kit.token===previous.token && kit.privateKey===previous.privateKey)
        for(const field of channels)
          check(JSON.stringify(kit[field].slice(0,-1))===JSON.stringify(previous[field]))
      }
      if(!issue && n===next) check(JSON.stringify(files)===JSON.stringify(active.map(d=>basename(d,n))))
      prior=issued
    }
    if(issue){
      check(active.includes(issue) && members.some(member=>member.device===issue))
      const kit=previousKit(prior,issue)
      validate([prior.find(k=>k.device==='admin'),kit],epoch,admin)
      write(join(kitsDir,basename(issue,epoch)),kit)
      sync(kitsDir)
      return {device:issue,epoch}
    }
    beforeCommit()
    return store.rotateLocal(token,context)
  }finally{store.close()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const issue=process.argv.length===7 && process.argv[5]==='--issue'
    check((process.argv.length===5 || issue) && /^(?:[1-9]|1[0-3])$/.test(process.argv[4]))
    if(issue) check(/^g_[a-f0-9]{16}$/.test(process.argv[6]))
    rotate(process.argv[2],process.argv[3],Number(process.argv[4]),undefined,undefined,issue?process.argv[6]:null)
    console.log(issue?'Kit local délivré.':'Rotation locale validée.')
  }catch{
    console.error('Rotation refusée. Vérifiez les dossiers, le relais arrêté et l’époque actuelle.')
    process.exitCode=1
  }
}
