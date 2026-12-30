// Recovery to a separate laboratory. Neither server is started.
import {execFileSync} from 'node:child_process'
import {closeSync,constants,fsyncSync,linkSync,lstatSync,mkdirSync,mkdtempSync,
  openSync,readFileSync,readdirSync,realpathSync,rmdirSync,rmSync,unlinkSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {randomId,seal} from '../../portable/crypto.js'
import {wrapRecovery} from '../../portable/team/recovery.mjs'
import {signMessage} from './signatures.mjs'
import {historyState} from './history-state.mjs'
import {readRecovery} from './browser-history.mjs'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'

function check(ok){
  if(!ok) throw Error('Reconstruction refusée.')
}
function destination(dir,sources){
  check(isAbsolute(dir) && resolve(dir)===dir && !lstatSync(dir,{throwIfNoEntry:false}))
  const parent=dirname(dir)
  check(realpathSync(parent)===parent && !sources.some(path=>dir.startsWith(path+sep)))
  const stat=lstatSync(parent)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}
async function rebuild(old,archive,requested,kits,directory,portText){
  check(process.argv.length===8 && /^[1-9]\d{3,4}$/.test(portText))
  const port=Number(portText)
  check(port>=1024 && port<=65535 && kits!==directory)
  const number=requested==='latest'?undefined:Number(requested)
  check(number===undefined || (Number.isSafeInteger(number) && number>=0 && String(number)===requested))
  for(const dir of [kits,directory]) destination(dir,[old,archive])
  const {history,operations}=await readRecovery(old,archive,number)
  const temporary=[]
  function stage(dir){
    const root=mkdtempSync(join(dirname(dir),'.guuu-rebuild-'))
    temporary.push(root)
    return join(root,'data')
  }
  try{
    const provision=stage(kits),database=stage(directory)
    await build(history,operations,provision,database,port)
    publish([[provision,kits],[database,directory]])
  }finally{
    for(const op of operations) op.bytes.fill(0)
    for(const root of temporary) rmSync(root,{recursive:true,force:true})
  }
}

function sync(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}

// Reserve both names exclusively before exposing any file. Never recursively
// remove a public destination or remove anything we did not create.
function publish(pairs){
  const owned=[]
  try{
    for(const [,dir] of pairs){
      mkdirSync(dir,{mode:0o700})
      owned.push([dir,lstatSync(dir)])
    }
    for(const [source,dir] of pairs){
      for(const name of readdirSync(source)){
        const file=join(source,name),target=join(dir,name)
        const stat=lstatSync(file)
        check(stat.isFile() && stat.nlink===1 && (stat.mode&0o7777)===0o600)
        sync(file)
        linkSync(file,target)
        owned.push([target,stat])
        unlinkSync(file)
      }
      sync(dir)
      sync(dirname(dir))
    }
  }catch(error){
    for(const [path,stat] of owned.reverse()){
      const current=lstatSync(path,{throwIfNoEntry:false})
      if(current?.ino===stat.ino && current.dev===stat.dev){
        try{if(stat.isDirectory()) rmdirSync(path); else unlinkSync(path)}catch{}
      }
    }
    throw error
  }
}

async function replay(admin,key,store,operations,{digest,revision}){
  const {org,space,doc,device,token,privateKey}=admin
  for(const [i,{v,bytes,author}] of operations.entries()){
    check(i===0?[3,5,7].includes(v):[4,6,8,9,10,11].includes(v))
    const operation=i.toString(16).padStart(8,'0')+randomId().slice(8)
    const body={org,space,doc,device,epoch:1,generation:1,channel:'text',operation,v}
    const context=JSON.stringify(['team',org,space,doc,device,1,1,'text',operation,v])
    const plain=wrapRecovery(bytes,{digest,revision,author})
    try{body.cipher=Buffer.from(await seal(key,plain,context)).toString('base64')}
    finally{plain.fill(0)}
    body.signature=signMessage(body,privateKey)
    const result=i===0?store.initialize(token,body):store.append(token,body)
    check(result.seq===i+1)
  }
}

async function build(history,operations,kits,directory,port){
  const {text,revision,digest}=history
  if(!history.kind) check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !text.includes('\0'))
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),
    '--selective',kits,'--new-space'],{stdio:'ignore'})
  const read=name=>JSON.parse(readFileSync(join(kits,name+'.json'),{flag:constants.O_RDONLY|constants.O_NOFOLLOW}))
  const admin=read('admin-1'),seeds=read('relay')
  const raw=Buffer.from(admin.keys[0][1],'base64')
  let key
  try{key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])}
  finally{raw.fill(0)}
  const state=browserState({directory,port,create:true,selective:true})
  const store=openStore(state.path,state)
  let client
  try{
    for(const {selective,...seed} of seeds) store.seed(seed)
    if(history.kind) await replay(admin,key,store,operations,history)
    client=teamClient({...admin,keys:[[1,key]],request(route,token,body){
      check(route==='pull' || (!history.kind && route==='initialize'))
      return store[route](token,body)
    }})
    if(!history.kind) await client.initialize({name:'Reprise V'+revision+'.txt',format:'txt',revision:digest,text})
    await client.sync()
    if(history.kind){
      const expected={...history,recovery:{digest,revision,authors:operations.map(op=>op.author)}}
      const actual={revision,total:history.total,digest,...historyState(client)}
      check(client.after===revision && isDeepStrictEqual(actual,expected))
    }else check(client.after===1 && client.text===text)
    // Only a complete journal can receive the persistent readiness receipt.
    state.ready()
  }finally{client?.close();store.close()}
}
try{
  await rebuild(...process.argv.slice(2))
  console.log('Reconstruction terminée dans un espace indépendant.')
}catch{
  console.error('Reconstruction refusée. Vérifiez les sources, la révision et les destinations vierges.')
  process.exitCode=1
}
