// Offline provisioning only. The relay never reads this directory.
import {createPrivateKey,createPublicKey,randomBytes,sign,verify} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'

const roles=new Map(Object.entries({admin:'admin',alice:'editor',bob:'editor',reader:'reader',commenter:'commenter',guest:'commenter'}))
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
  const names=new Set()
  const expected=['org','space','doc','device','role','token','privateKey','selective','authors','epoch',...channels].sort().join()
  const authors=new Map(admin.authors)
  check(authors.size===roles.size && admin.authors.length===roles.size)
  for(const kit of kits){
    check(Object.keys(kit).sort().join()===expected && kit.selective===true && kit.epoch===n &&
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

export function rotate(kitsDir,stateDir,epoch,beforeCommit=()=>{},beforePublish=()=>{}){
  check(Number.isInteger(epoch) && epoch>=1 && epoch<6)
  const state=browserState({directory:stateDir,create:false})
  const store=openStore(state.path,state)
  try{
    state.ready()
    check(state.selective)
    const existing=directory(kitsDir)
    const next=epoch+1
    const expected=['.pending-'+next,'relay.json','guest-public.json','guest-identity.json',...[...roles.keys()].map(d=>basename(d,1))]
    for(let n=2;n<=next;n++) expected.push('epoch-'+n,receipt(n))
    check(existing.every(name=>expected.includes(name)))
    check(!existing.includes('.pending-'+next) || !existing.includes('epoch-'+next))
    const initial=[...roles.keys()].map(device=>{
      const kit=read(join(kitsDir,basename(device,1)))
      check(kit.device===device)
      return kit
    })
    const admin=initial[0]
    validate(initial,1,admin)
    const {org,space,doc,device,token}=admin
    const context={org,space,doc,device,epoch,generation:1}
    const roster=store.roster(token,context)
    check(roster.blocked && roster.epoch===epoch)
    const active=roster.devices.map(row=>{
      const kit=initial.find(k=>k.device===row.device)
      check(kit && row.role===kit.role && new Map(admin.authors).get(row.device)===row.publicKey)
      store.pull(kit.token,{...context,device:row.device,channel:'text',after:4096})
      return row.device
    }).sort()
    check(active.includes('admin') && new Set(active).size===active.length)
    let prior=initial
    for(let n=2;n<=next;n++){
      const dest=join(kitsDir,'epoch-'+n)
      const proof=join(kitsDir,receipt(n))
      if(n===next && !existing.includes('epoch-'+n)){
        const stage=join(kitsDir,'.pending-'+n)
        const staging=existing.includes('.pending-'+n)
        const partial=staging?directory(stage):[]
        check(partial.every(file=>active.some(d=>file===basename(d,n))))
        check(staging || !existing.includes(receipt(n)))
        const first=partial.length ? read(join(stage,basename('admin',n))) : null
        const fresh=channels.map(field=>first?first[field][n-1][1]:randomBytes(32).toString('base64'))
        const issued=active.map(device=>{
          const previous=prior.find(k=>k.device===device)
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
        const previous=prior.find(k=>k.device===kit.device)
        check(previous && kit.token===previous.token && kit.privateKey===previous.privateKey)
        for(const field of channels)
          check(JSON.stringify(kit[field].slice(0,-1))===JSON.stringify(previous[field]))
      }
      if(n===next) check(JSON.stringify(files)===JSON.stringify(active.map(d=>basename(d,n))))
      prior=issued
    }
    beforeCommit()
    return store.rotateLocal(token,context)
  }finally{store.close()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.argv.length===5 && /^[1-5]$/.test(process.argv[4]))
    rotate(process.argv[2],process.argv[3],Number(process.argv[4]))
    console.log('Rotation locale validée.')
  }catch{
    console.error('Rotation refusée. Vérifiez les dossiers, le relais arrêté et l’époque actuelle.')
    process.exitCode=1
  }
}
