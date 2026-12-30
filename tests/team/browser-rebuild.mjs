// Recovery to a separate laboratory. Neither server is started.
import {execFileSync} from 'node:child_process'
import {constants,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {publishRebuild} from './rebuild-publish.mjs'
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
function destination(dir,sources,resume){
  check(isAbsolute(dir) && resolve(dir)===dir && (resume || !lstatSync(dir,{throwIfNoEntry:false})))
  const parent=dirname(dir)
  check(realpathSync(parent)===parent && !sources.some(path=>dir.startsWith(path+sep)))
  const stat=lstatSync(parent)
  check(stat.isDirectory() && stat.uid===process.getuid() && (stat.mode&0o7777)===0o700)
}
async function rebuild(resume,old,archive,requested,kits,directory,portText){
  check(process.argv.length===(resume?9:8) && /^[1-9]\d{3,4}$/.test(portText))
  const port=Number(portText)
  check(port>=1024 && port<=65535 && kits!==directory)
  const number=requested==='latest'?undefined:Number(requested)
  check(number===undefined || (Number.isSafeInteger(number) && number>=0 && String(number)===requested))
  for(const dir of [kits,directory]) destination(dir,[old,archive],resume)
  check(!kits.startsWith(directory+sep) && !directory.startsWith(kits+sep))
  const {history,operations,key}=await readRecovery(old,archive,number)
  try{
    const {digest,revision}=history
    await publishRebuild({kits,directory,port,digest,revision,key,resume,
      build:(provision,database)=>build(history,operations,provision,database,port)})
  }finally{
    for(const op of operations) op.bytes.fill(0)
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
  const state=browserState({directory,port,create:true,selective:true},true)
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
  const resume=process.argv[2]==='--resume'
  await rebuild(resume,...process.argv.slice(resume?3:2))
  console.log('Reconstruction terminée dans un espace indépendant.')
}catch{
  console.error('Reconstruction refusée. Vérifiez les sources, la révision et les destinations. Pour reprendre une publication interrompue, ajoutez --resume avant les mêmes arguments.')
  process.exitCode=1
}
