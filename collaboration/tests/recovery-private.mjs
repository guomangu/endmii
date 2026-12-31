// Offline, stopped workstation only. No paths from the archive are extracted.
import {createCipheriv,createDecipheriv,createPrivateKey,createPublicKey,randomBytes} from 'node:crypto'
import {closeSync,constants,fstatSync,lstatSync,mkdirSync,mkdtempSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {stationKit} from './drive-station.mjs'

const limit=64*1024**2, magic=Buffer.from('GUUU-private-v1\n')
const devices=['admin','alice','bob','reader'], roles=['admin','editor','reader','commenter']
const hex=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s)
const spaceName=s=>typeof s==='string' && /^s_[0-9a-f]{32}$/.test(s)
const present=p=>lstatSync(p,{throwIfNoEntry:false})
const check=x=>{if(!x)throw Error('Secours privé refusé')}
const fields=(obj,names)=>check(equal(Object.keys(obj).sort(),names.split(',')))
function directory(path){
  const s=lstatSync(path)
  check(s.isDirectory() && realpathSync(path)===path && s.uid===process.getuid() && (s.mode&0o7777)===0o700)
}
function input(path,max){
  directory(dirname(path))
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const s=fstatSync(fd)
    check(s.isFile() && s.size>0 && s.size<=max && s.uid===process.getuid() && s.nlink===1 && (s.mode&0o7777)===0o600)
    return readFileSync(fd)
  }finally{closeSync(fd)}
}
function empty(path){
  directory(dirname(path))
  check(!present(path))
}
function write(path,data){
  writeFileSync(path,data,{mode:0o600,flag:'wx',flush:true})
}
const read=p=>JSON.parse(input(p,16384))
const folder=p=>mkdirSync(p,{mode:0o700})
const store=(p,data)=>write(p,JSON.stringify(data))
const names=p=>{directory(p);return readdirSync(p).sort()}
function publicPem(value){
  const key=createPublicKey(value)
  check(key.asymmetricKeyType==='ed25519')
  return key.export({format:'pem',type:'spki'})
}
function privatePem(value){
  const key=createPrivateKey(value)
  check(key.asymmetricKeyType==='ed25519' && key.export({format:'pem',type:'pkcs8'})===value)
}
function generation(record){
  const code=devices.map(d=>roles.indexOf(record.roles[d])+1).join('')
  return 'epoch-'+record.epoch+'-'+code
}
function roster(base,current){
  const {space,owner}=base
  fields(base,'label,members,owner,signers,space')
  check(spaceName(space) && ['v1','v2'].includes(owner))
  check(base.members.includes('admin') && equal(base.members,devices.filter(d=>Object.hasOwn(base.signers,d))))
  if(current){
    fields(current,'epoch,roles,signers,space')
    check(current.space===space && Number.isInteger(current.epoch) && current.epoch>=2 && current.epoch<=12)
  }
  const active=current?.roles??Object.fromEntries(base.members.map(d=>[d,['alice','bob'].includes(d)?'editor':d]))
  const members=devices.filter(d=>Object.hasOwn(active,d))
  check(active.admin==='admin' && Object.keys(active).length===members.length &&
    members.slice(1).every(d=>roles.indexOf(active[d])>0))
  const signers=(current??base).signers
  for(const d of members)privatePem(signers[d])
  for(const record of [base,current].filter(Boolean)){
    for(const [d,value] of Object.entries(record.signers)){
      check(devices.includes(d) && publicPem(value)===publicPem(signers[d]))
      if(!members.includes(d))record.signers[d]=publicPem(value)
    }
  }
  return {space,epoch:current?.epoch??1,roles:active,members,signers}
}
function collect(keys,owner,space){
  check(spaceName(space))
  const root=keys+'/.station-'+owner+'/'+space, issued=keys+'/'+space
  const base=read(root+'/members.json')
  check(base.space===space && base.owner===owner)
  const stages=names(root).filter(n=>n.startsWith('epoch-'))
  const epochs=names(issued).filter(n=>n.startsWith('epoch-'))
  check(epochs.every(n=>/^epoch-([2-9]|1[0-2])$/.test(n)))
  const epoch=Math.max(1,...epochs.map(n=>Number(n.slice(6))))
  // A missing publication or competing preparations require a live list first.
  check(stages.every(n=>/^epoch-([2-9]|1[0-2])-[0-4]{4}$/.test(n) && Number(n.split('-')[1])<=epoch))
  const selected=stages.filter(n=>n.startsWith('epoch-'+epoch+'-'))
  check(selected.length===(epoch===1?0:1))
  const dir=epoch===1?root:root+'/'+selected[0]
  const current=epoch===1?null:read(dir+'/members.json')
  const room=roster(base,current)
  check(room.epoch===epoch && (!current || generation(current)===selected[0]))
  const parent=epoch===1?issued:issued+'/epoch-'+epoch
  const docs=names(parent)
  check(docs.length>0 && docs.length<=64 && docs.every(hex))
  check(equal(names(dir),[...docs.map(d=>d+'.json'),'members.json'].sort()))
  const records=docs.map(doc=>{
    const state=read(dir+'/'+doc+'.json')
    fields(state,'commentKeys,doc,keys,label,logins,presenceKeys,space')
    check(state.doc===doc)
    const path=parent+'/'+doc
    check(equal(names(path),room.members.map(d=>d+'.json').sort()))
    const slot=read(path+'/admin.json').documentSlot
    for(const d of room.members){
      privatePem(state.logins[d])
      check(equal(read(path+'/'+d+'.json'),stationKit(room,state,slot,d)))
    }
    return {state,slot}
  })
  check(new Set(records.map(r=>r.slot)).size===records.length)
  return {base,current,records}
}
function inventory(keys){
  const cards=[],rooms=[]
  for(const owner of ['v1','v2']){
    const card=read(keys+'/drive-'+owner+'.json')
    fields(card,'owner,secret,ticket')
    check(card.owner===owner && hex(card.ticket) && hex(card.secret))
    cards.push(card)
    const path=keys+'/.station-'+owner
    if(!present(path))continue
    const spaces=names(path)
    check(spaces.length<=12)
    for(const space of spaces)rooms.push(collect(keys,owner,space))
  }
  check(new Set(cards.flatMap(c=>[c.ticket,c.secret])).size===4)
  check(rooms.length>0 && equal(names(keys).filter(spaceName),rooms.map(r=>r.base.space).sort()))
  return {cards,rooms}
}
function restore(keys,{cards,rooms}){
  for(const card of cards){
    check(['v1','v2'].includes(card.owner))
    store(keys+'/drive-'+card.owner+'.json',card)
    folder(keys+'/.station-'+card.owner)
  }
  for(const {base,current,records} of rooms){
    const room=roster(base,current)
    const dir=keys+'/.station-'+base.owner+'/'+room.space, parent=keys+'/'+room.space
    folder(dir)
    folder(parent)
    store(dir+'/members.json',base)
    const active=current?dir+'/'+generation(current):dir
    const issued=current?parent+'/epoch-'+room.epoch:parent
    if(current){
      folder(active)
      folder(issued)
      if(room.epoch>2)folder(parent+'/epoch-'+(room.epoch-1))
      store(active+'/members.json',current)
    }
    for(const {state,slot} of records){
      check(hex(state.doc))
      store(active+'/'+state.doc+'.json',state)
      folder(issued+'/'+state.doc)
      for(const d of room.members)store(issued+'/'+state.doc+'/'+d+'.json',stationKit(room,state,slot,d))
    }
  }
  check(equal(inventory(keys),{cards,rooms}))
}
const sources=['linked.txt','original.pdf']
function originals(dir){
  check(equal(names(dir),sources))
  return sources.map((name,i)=>input(dir+'/'+name,(i?16:2)*1024**2).toString('base64'))
}
export async function sealPrivate(keys,files,archive,keyFile,digest){
  try{
    check(hex(digest) && archive!==keyFile)
    empty(archive)
    empty(keyFile)
    const data=Buffer.from(JSON.stringify({station:inventory(keys),sources:originals(files)}))
    check(data.length+magic.length+28<=limit)
    const key=randomBytes(32),iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.concat([magic,Buffer.from(digest,'hex')]))
    const body=Buffer.concat([cipher.update(data),cipher.final()])
    write(keyFile,key)
    write(archive,Buffer.concat([magic,iv,cipher.getAuthTag(),body]))
  }catch{throw Error('Sauvegarde privée refusée')}
}
export async function openPrivate(keys,files,archive,keyFile,digest){
  let a,b
  try{
    check(hex(digest) && keys!==files)
    empty(keys)
    empty(files)
    const blob=input(archive,limit), offset=magic.length
    check(blob.subarray(0,offset).equals(magic) && blob.length>offset+28)
    const decipher=createDecipheriv('aes-256-gcm',input(keyFile,32),blob.subarray(offset,offset+12))
    decipher.setAAD(Buffer.concat([magic,Buffer.from(digest,'hex')]))
    decipher.setAuthTag(blob.subarray(offset+12,offset+28))
    const data=JSON.parse(Buffer.concat([decipher.update(blob.subarray(offset+28)),decipher.final()]))
    a=mkdtempSync(dirname(keys)+'/.station-')
    b=mkdtempSync(dirname(files)+'/.files-')
    restore(a,data.station)
    for(const [i,name] of sources.entries())write(b+'/'+name,Buffer.from(data.sources[i],'base64'))
    check(equal(originals(b),data.sources))
    empty(files)
    renameSync(b,files)
    b=null
    empty(keys)
    renameSync(a,keys)
    a=null
  }catch{throw Error('Restauration privée refusée')}
  finally{for(const p of [a,b])if(p)rmSync(p,{recursive:true,force:true})}
}
