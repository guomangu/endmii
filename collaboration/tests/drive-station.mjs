// Private workstation for the loopback Drive pilot. Never served as an asset.
// A retry must present the same ciphertext and recover the same key material.
import {createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,timingSafeEqual} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,mkdirSync,
  mkdtempSync,openSync,readFileSync,readdirSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs'
import {isDeepStrictEqual as equal} from 'node:util'

const devices=['admin','alice','bob','reader']
const random=()=>randomBytes(32).toString('hex')
const hex=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
const validSpace=value=>typeof value==='string' && /^s_[a-f0-9]{32}$/.test(value)
const validSlot=value=>Number.isInteger(value) && value>=1 && value<=64
const fields=(value,names)=>value && Object.getPrototypeOf(value)===Object.prototype &&
  Object.keys(value).sort().join(',')===names
class Conflict extends Error{
  constructor(){
    super('Révision ou époque obsolète')
    this.code='CONFLICT'
  }
}
function check(ok){
  if(!ok)throw Error('Provisionnement local refusé')
}
function ciphertext(label,max=512){
  check(typeof label==='string' && label.length<=4*Math.ceil(max/3))
  const bytes=Buffer.from(label,'base64')
  check(bytes.length>=29 && bytes.length<=max && bytes.toString('base64')===label)
}
function members(input){
  check(Array.isArray(input) && input.length<=devices.length && input.includes('admin'))
  const ids=devices.filter(id=>input.includes(id))
  check(ids.length===input.length)
  return ids
}
function directory(path,create=false){
  if(create && !lstatSync(path,{throwIfNoEntry:false}))mkdirSync(path,{mode:0o700})
  const st=lstatSync(path)
  check(st.isDirectory() && st.uid===process.getuid() && (st.mode&0o7777)===0o700 && realpathSync(path)===path)
}
function sync(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function read(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const st=fstatSync(fd)
    check(st.isFile() && st.uid===process.getuid() && (st.mode&0o7777)===0o600 && st.size<=16384)
    return JSON.parse(readFileSync(fd,'utf8'))
  }finally{closeSync(fd)}
}
function write(path,value){
  writeFileSync(path,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true})
}
function immutable(dir,name,init){
  const path=dir+'/'+name
  if(!lstatSync(path,{throwIfNoEntry:false})){
    const tmp=dir+'/.preparing-'+random()
    write(tmp,init())
    try{linkSync(tmp,path)}finally{unlinkSync(tmp)}
    sync(dir)
  }
  return read(path)
}
function keyPairs(ids){
  return Object.fromEntries(ids.map(id=>[id,generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'})]))
}
function publicKeys(ids,pairs){
  return ids.map(device=>{
    const key=createPublicKey(createPrivateKey(pairs[device]))
    check(key.asymmetricKeyType==='ed25519')
    return {device,key:Buffer.from(key.export({format:'jwk'}).x,'base64url').toString('hex')}
  })
}
const channels=['keys','commentKeys','presenceKeys']
function prepareDoc(room,doc,label,previous){
  function ring(name){
    const values=previous?[...previous[name]]:[]
    while(values.length<room.epoch)values.push([values.length+1,randomBytes(32).toString('base64')])
    return values
  }
  return {doc,label,space:room.space,logins:keyPairs(room.members),keys:ring('keys'),commentKeys:ring('commentKeys'),presenceKeys:ring('presenceKeys')}
}
function material(room,state){
  check(state.space===room.space && hex(state.doc))
  const all=new Set()
  for(const name of channels){
    const ring=state[name]
    check(ring.length===room.epoch)
    for(const [i,entry] of ring.entries()){
      const [version,value]=entry
      check(entry.length===2 && version===i+1 && Buffer.from(value,'base64').length===32 &&
        Buffer.from(value,'base64').toString('base64')===value && !all.has(value))
      all.add(value)
    }
  }
  check(equal(Object.keys(state.logins).sort(),[...room.members].sort()))
}
export function stationKit(room,state,slot,device){
  const {space,members,signers,epoch,roles}=room
  const {doc,logins,keys:ring,commentKeys,presenceKeys}=state
  material(room,state)
  const authors=devices.filter(id=>Object.hasOwn(signers,id)).map(id=>
    [id,createPublicKey(signers[id]).export({type:'spki',format:'pem'})])
  check(validSlot(slot) && members.includes(device))
  return {org:'d_'+space.slice(2),space,doc,documentSlot:slot,epoch,device,
    role:roles[device],authors,activeDevices:members,
    privateKey:signers[device],loginPrivateKey:logins[device],keys:ring,commentKeys,presenceKeys}
}
function issue(parent,room,state,slot){
  const {members}=room
  const {doc}=state
  const final=parent+'/'+doc
  directory(parent,true)
  const exists=lstatSync(final,{throwIfNoEntry:false})
  const target=exists?final:mkdtempSync(parent+'/.preparing-')
  directory(target)
  for(const device of members){
    const kit=stationKit(room,state,slot,device)
    const path=target+'/'+device+'.json'
    if(exists)check(equal(read(path),kit))
    else write(path,kit)
  }
  check(readdirSync(target).length===members.length)
  if(!exists){
    sync(target)
    check(!lstatSync(final,{throwIfNoEntry:false}))
    renameSync(target,final)
    sync(parent)
  }
}

export function station(keys,provisionSecret,relay,request=fetch){
  directory(keys)
  check(hex(provisionSecret))
  const cards=['v1','v2'].map(owner=>{
    const card=immutable(keys,'drive-'+owner+'.json',()=>({owner,ticket:random(),secret:random()}))
    check(fields(card,'owner,secret,ticket') && card.owner===owner && hex(card.ticket) && hex(card.secret))
    return card
  })
  check(new Set([provisionSecret,...cards.flatMap(c=>[c.ticket,c.secret])]).size===5)
  async function execute(ticket,body){
    check(hex(ticket))
    const card=cards.find(c=>timingSafeEqual(Buffer.from(ticket),Buffer.from(c.ticket)))
    check(card)
    const {owner}=card
    const origin=relay()
    check(typeof origin==='string' && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin))
    async function send(command){
      const response=await request(origin+'/provision',{method:'POST',redirect:'error',
        headers:{origin,'content-type':'application/json',authorization:'Bearer '+provisionSecret},
        signal:AbortSignal.timeout(10000),body:JSON.stringify({...command,owner})})
      check(origin===relay())
      if(response.status===409)throw new Conflict()
      check(response.ok)
      return response.json()
    }
    directory(keys)
    const root=keys+'/.station-'+owner
    directory(root,true)
    const {action,space,doc,label}=body
    function initial(id){
      check(validSpace(id))
      const dir=root+'/'+id
      directory(dir)
      const room=read(dir+'/members.json')
      check(room.owner===owner && room.space===id && equal(members(room.members),room.members))
      const roles=Object.fromEntries(room.members.map(device=>
        [device,['alice','bob'].includes(device)?'editor':device]))
      return {...room,dir,epoch:1,roles}
    }
    function generation(base,epoch,roles,prepare){
      const ids=members(Object.keys(roles))
      const names=['admin','editor','reader','commenter']
      check(roles.admin==='admin' && ids.every(id=>id==='admin'||names.indexOf(roles[id])>0))
      check(Number.isInteger(epoch) && epoch>=1 && epoch<=12)
      if(epoch===1){
        check(equal(base.roles,roles))
        return base
      }
      // Different abandoned proposals for one epoch must never share secrets.
      const code=devices.map(id=>names.indexOf(roles[id])+1).join('')
      const dir=base.dir+'/epoch-'+epoch+'-'+code
      directory(dir,!!prepare)
      const record=immutable(dir,'members.json',()=>{
        check(prepare && prepare.epoch===epoch-1)
        const added=ids.filter(id=>!Object.hasOwn(prepare.signers,id))
        return {epoch,roles,space:base.space,signers:{...prepare.signers,...keyPairs(added)}}
      })
      check(record.epoch===epoch && record.space===base.space && equal(record.roles,roles))
      check(ids.every(id=>Object.hasOwn(record.signers,id)))
      sync(base.dir)
      return {...base,...record,dir,members:ids}
    }
    function location(room){
      const parent=keys+'/'+room.space
      directory(parent,true)
      return room.epoch===1?parent:parent+'/epoch-'+room.epoch
    }
    function loadDoc(room,entry){
      const state=read(room.dir+'/'+entry.doc+'.json')
      check(state.doc===entry.doc && state.label===entry.label)
      material(room,state)
      return state
    }
    async function append(room,state){
      const {space,members,epoch}=room
      const {doc,label,logins}=state
      material(room,state)
      ciphertext(label)
      const result=await send({action:'append',space,epoch,doc,label,logins:publicKeys(members,logins)})
      check(fields(result,'doc,slot') && result.doc===doc && validSlot(result.slot))
      issue(location(room),room,state,result.slot)
      return result
    }
    function validateKeys(ids,pairs,remote){
      const expected=publicKeys(ids,pairs).sort((a,b)=>a.device.localeCompare(b.device))
      check(Array.isArray(remote) && remote.length===ids.length &&
        equal([...remote].sort((a,b)=>a.device.localeCompare(b.device)),expected))
    }
    async function inventory(item){
      check(fields(item,'documents,epoch,label,members,roles,signers,space'))
      const base=initial(item.space)
      const room=generation(base,item.epoch,item.roles)
      check(item.label===room.label && equal(members(item.members),room.members))
      validateKeys(room.members,room.signers,item.signers)
      delete item.signers
      ciphertext(item.label)
      check(Array.isArray(item.documents) && item.documents.length<=64)
      const records=item.documents.map(entry=>{
        check(fields(entry,'doc,label,logins,metadata,revision,slot,trashed') && hex(entry.doc) && validSlot(entry.slot))
        check(typeof entry.trashed==='boolean' && Number.isSafeInteger(entry.revision) && entry.revision>=1)
        if(entry.metadata!==null)ciphertext(entry.metadata,1024)
        ciphertext(entry.label)
        const state=loadDoc(room,entry)
        validateKeys(room.members,state.logins,entry.logins)
        delete entry.logins
        return state
      })
      check(room.epoch+item.documents.filter(d=>d.trashed).length<=12)
      const final=location(room)
      const known=new Set(records.map(s=>s.doc))
      check(known.size===records.length && new Set(item.documents.map(s=>s.slot)).size===records.length)
      const rootDir=keys+'/'+item.space
      for(const filename of readdirSync(rootDir)){
        const epoch=/^epoch-([0-9]+)$/.exec(filename)
        if(epoch)check(Number(epoch[1])<=room.epoch)
        if(hex(filename))check(known.has(filename))
      }
      const previous=room.epoch<=2?rootDir:rootDir+'/epoch-'+(room.epoch-1)
      directory(previous)
      for(const path of new Set([previous,final])){
        if(!lstatSync(path,{throwIfNoEntry:false}))continue
        directory(path)
        for(const name of readdirSync(path))if(hex(name))check(known.has(name))
      }
      // Publish a whole generation in one rename, after checking PG's roster.
      const creating=room.epoch>1 && !lstatSync(final,{throwIfNoEntry:false})
      const dest=creating?mkdtempSync(keys+'/'+item.space+'/.preparing-'):final
      directory(dest)
      for(const [i,state] of records.entries()){
        const {slot}=item.documents[i]
        if(!creating && !lstatSync(dest+'/'+state.doc,{throwIfNoEntry:false})){
          check((await append(room,state)).slot===slot)
        }else issue(dest,room,state,slot)
      }
      if(creating){
        sync(dest)
        check(!lstatSync(final,{throwIfNoEntry:false}))
        renameSync(dest,final)
        sync(keys+'/'+item.space)
      }
      item.members=base.members
      item.retired=devices.filter(id=>Object.hasOwn(room.signers,id) && !room.members.includes(id))
      return room
    }
    async function list(){
      const result=await send({action:'list'})
      check(fields(result,'spaces') && Array.isArray(result.spaces) && result.spaces.length<=12)
      return result
    }
    if(action==='list'){
      check(fields(body,'action'))
      const result=await list()
      for(const item of result.spaces)await inventory(item)
      return {...result,relay:origin}
    }
    if(['append','change','manage'].includes(action)){
      const {epoch,target,role,history}=body
      check(validSpace(space) && Number.isInteger(epoch))
      const item=(await list()).spaces.find(s=>s.space===space)
      if(action==='manage' && item && item.epoch!==epoch)throw new Conflict()
      check(item && item.epoch===epoch)
      const room=await inventory(item)
      if(action==='append'){
        check(fields(body,'action,doc,epoch,label,space') && hex(doc))
        ciphertext(label)
        if(!lstatSync(room.dir+'/'+doc+'.json',{throwIfNoEntry:false})){
          check(readdirSync(room.dir).filter(n=>/^[0-9a-f]{64}\.json$/.test(n)).length<64)
        }
        const state=immutable(room.dir,doc+'.json',()=>prepareDoc(room,doc,label))
        check(state.doc===doc && state.label===label)
        return append(room,state)
      }
      const reserved=item.documents.filter(d=>d.trashed).length
      const roles={...room.roles}
      let command
      if(action==='manage'){
        const {revision,operation,metadata}=body
        check(fields(body,'action,doc,epoch,metadata,operation,revision,space') && hex(doc))
        const entry=item.documents.find(d=>d.doc===doc)
        check(entry && Number.isSafeInteger(revision) && Number.isSafeInteger(revision+1))
        if(entry.revision!==revision)throw new Conflict()
        check(['rename','move','trash','restore'].includes(operation))
        check(entry.trashed===(operation==='restore'))
        if(operation==='rename' || operation==='move')ciphertext(metadata,1024)
        else check(metadata===null)
        command={action,space,epoch,doc,revision,operation,metadata}
        if(operation!=='restore'){
          if(operation==='trash')check(epoch+reserved+room.members.length-1<12)
          const result=await send({...command,members:[],documents:[]})
          check(fields(result,'epoch,revision') && result.epoch===epoch && result.revision===revision+1)
          return result
        }
      }else{
        check(fields(body,'action,epoch,history,role,space,target') && epoch+reserved<12)
        check(devices.includes(target) && target!=='admin' && !item.retired.includes(target))
        check(['reader','commenter','editor','remove'].includes(role))
        const added=!room.members.includes(target)
        check(history===added && !(added && role==='remove') && role!==room.roles[target])
        if(role==='remove')delete roles[target]
        else roles[target]=role
        check(epoch+reserved+Object.keys(roles).length<=12)
        command={action,space,epoch,target,role,history}
      }
      // Restore rotates every document, including those still in the trash.
      const next=generation(initial(space),epoch+1,roles,room)
      const documents=item.documents.map(entry=>{
        const old=loadDoc(room,entry)
        const state=immutable(next.dir,entry.doc+'.json',()=>prepareDoc(next,entry.doc,entry.label,old))
        material(next,state)
        check(state.doc===entry.doc && state.label===entry.label)
        for(const name of channels)check(equal(state[name].slice(0,-1),old[name]))
        return {doc:entry.doc,logins:publicKeys(next.members,state.logins)}
      })
      const result=await send({...command,
        members:publicKeys(next.members,next.signers),documents})
      if(action==='manage')check(fields(result,'epoch,revision') && result.revision===command.revision+1)
      else check(fields(result,'epoch'))
      check(result.epoch===next.epoch)
      const committed=(await list()).spaces.find(s=>s.space===space)
      check(committed && committed.epoch===next.epoch && equal(committed.roles,roles))
      if(action==='manage'){
        const restored=committed.documents.find(d=>d.doc===doc)
        check(restored && !restored.trashed && restored.revision===result.revision)
      }
      await inventory(committed)
      return result
    }
    check(validSpace(space))
    ciphertext(label)
    const dir=root+'/'+space
    if(action==='create'){
      check(fields(body,'action,label,members,space'))
      const ids=members(body.members)
      if(!lstatSync(dir,{throwIfNoEntry:false}))check(readdirSync(root).length<12)
      directory(dir,true)
      const room=immutable(dir,'members.json',()=>({owner,space,label,members:ids,signers:keyPairs(ids)}))
      check(room.owner===owner && room.space===space && room.label===label && equal(room.members,ids))
      sync(root)
      const result=await send({action,space,label,members:publicKeys(ids,room.signers)})
      check(fields(result,'space') && result.space===space)
      return result
    }
    check(false)
  }
  // Serialize commands, including lost-response recovery, on the private node.
  let tail=Promise.resolve(),pending=0
  return async(ticket,body)=>{
    check(pending<8)
    pending++
    const task=tail.then(()=>execute(ticket,body))
    tail=task.catch(()=>{})
    try{return await task}catch(error){
      if(error instanceof Conflict)throw error
      throw Error('Provisionnement local refusé')
    }finally{pending--}
  }
}
