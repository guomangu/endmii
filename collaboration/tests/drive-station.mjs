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
function check(ok){
  if(!ok)throw Error('Provisionnement local refusé')
}
function ciphertext(label){
  check(typeof label==='string' && label.length<=684)
  const bytes=Buffer.from(label,'base64')
  check(bytes.length>=29 && bytes.length<=512 && bytes.toString('base64')===label)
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
function prepareDoc(room,doc,label){
  const ring=()=>[[1,randomBytes(32).toString('base64')]]
  return {doc,label,space:room.space,logins:keyPairs(room.members),keys:ring(),commentKeys:ring(),presenceKeys:ring()}
}
function issue(keys,room,state,slot){
  const {space,members,signers}=room
  const {doc,logins,keys:ring,commentKeys,presenceKeys}=state
  const authors=members.map(id=>[id,createPublicKey(signers[id]).export({type:'spki',format:'pem'})])
  const channels=[ring,commentKeys,presenceKeys]
  for(const channel of channels){
    const value=channel[0][1]
    check(channel.length===1 && channel[0][0]===1 && Buffer.from(value,'base64').length===32 &&
      Buffer.from(value,'base64').toString('base64')===value)
  }
  check(new Set(channels.map(c=>c[0][1])).size===3)
  const parent=keys+'/'+space,final=parent+'/'+doc
  directory(parent,true)
  const exists=lstatSync(final,{throwIfNoEntry:false})
  const target=exists?final:mkdtempSync(parent+'/.preparing-')
  directory(target)
  for(const device of members){
    const kit={org:'d_'+space.slice(2),space,doc,documentSlot:slot,epoch:1,device,
      role:['alice','bob'].includes(device)?'editor':device,authors,activeDevices:members,
      privateKey:signers[device],loginPrivateKey:logins[device],keys:ring,commentKeys,presenceKeys}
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
    sync(keys)
  }
}

export function station(keys,provisionSecret,relay){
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
      const response=await fetch(origin+'/provision',{method:'POST',redirect:'error',
        headers:{origin,'content-type':'application/json',authorization:'Bearer '+provisionSecret},
        signal:AbortSignal.timeout(10000),body:JSON.stringify({...command,owner})})
      check(response.ok && origin===relay())
      return response.json()
    }
    directory(keys)
    const root=keys+'/.station-'+owner
    directory(root,true)
    const {action,space,doc,label}=body
    function load(id){
      check(validSpace(id))
      const dir=root+'/'+id
      directory(dir)
      const room=read(dir+'/members.json')
      check(room.owner===owner && room.space===id && equal(members(room.members),room.members))
      return room
    }
    async function append(room,state){
      const {space,members}=room
      const {doc,label,logins}=state
      check(state.space===space && hex(doc))
      ciphertext(label)
      const result=await send({action:'append',space,doc,label,logins:publicKeys(members,logins)})
      check(fields(result,'doc,slot') && result.doc===doc && validSlot(result.slot))
      issue(keys,room,state,result.slot)
      return result
    }
    if(action==='list'){
      check(fields(body,'action'))
      const list=await send({action})
      check(fields(list,'spaces') && Array.isArray(list.spaces) && list.spaces.length<=12)
      for(const item of list.spaces){
        check(fields(item,'documents,label,members,space'))
        const room=load(item.space)
        check(item.label===room.label && equal(members(item.members),room.members))
        ciphertext(item.label)
        check(Array.isArray(item.documents) && item.documents.length<=64)
        for(const entry of item.documents){
          check(fields(entry,'doc,label,slot') && hex(entry.doc) && validSlot(entry.slot))
          const state=read(root+'/'+item.space+'/'+entry.doc+'.json')
          check(state.space===item.space && state.doc===entry.doc && entry.label===state.label)
          ciphertext(entry.label)
          // A committed grant may have lost its response before kit publication.
          const path=keys+'/'+item.space+'/'+entry.doc
          if(!lstatSync(path,{throwIfNoEntry:false})){
            check((await append(room,state)).slot===entry.slot)
          }else issue(keys,room,state,entry.slot)
        }
      }
      return {...list,relay:origin}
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
    check(action==='append' && fields(body,'action,doc,label,space') && hex(doc))
    const room=load(space)
    if(!lstatSync(dir+'/'+doc+'.json',{throwIfNoEntry:false}))check(readdirSync(dir).length<65)
    const state=immutable(dir,doc+'.json',()=>prepareDoc(room,doc,label))
    check(state.doc===doc && state.label===label)
    return append(room,state)
  }
  // Serialize commands, including lost-response recovery, on the private node.
  let tail=Promise.resolve(),pending=0
  return async(ticket,body)=>{
    check(pending<8)
    pending++
    const task=tail.then(()=>execute(ticket,body))
    tail=task.catch(()=>{})
    try{return await task}catch{throw Error('Provisionnement local refusé')}finally{pending--}
  }
}
