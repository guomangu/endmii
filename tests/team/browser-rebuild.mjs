// Recovery to a separate laboratory. Neither server is started.
import {execFileSync} from 'node:child_process'
import {constants,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readHistory} from './browser-history.mjs'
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
  const {kind,text,revision,digest}=await readHistory(old,archive,number)
  check(kind===undefined)
  check(Number.isSafeInteger(revision) && revision>=0 && (number===undefined || number===revision))
  check(typeof digest==='string' && /^[a-f0-9]{64}$/.test(digest))
  check(typeof text==='string' && text.length<=64000 && text.isWellFormed() && !text.includes('\0'))

  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),
    '--selective',kits,'--new-space'],{stdio:'ignore'})
  const read=name=>JSON.parse(readFileSync(join(kits,name+'.json'),{flag:constants.O_RDONLY|constants.O_NOFOLLOW}))
  const admin=read('admin-1'),seeds=read('relay')
  const raw=Buffer.from(admin.keys[0][1],'base64')
  let key
  try{key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])}
  finally{raw.fill(0)}
  const state=browserState({directory,port,create:true,selective:true})
  const store=openStore(state.path,state)
  let client
  try{
    for(const {selective,...seed} of seeds) store.seed(seed)
    client=teamClient({...admin,keys:[[1,key]],request(route,token,body){
      check(route==='initialize')
      return store.initialize(token,body)
    }})
    await client.initialize({name:'Reprise V'+revision+'.txt',format:'txt',revision:digest,text})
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
