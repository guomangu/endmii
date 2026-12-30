// Linux-only, offline publication. A staged database is deliberately not
// named team.sqlite until the last durable step. No recursive cleanup.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {closeSync,constants as C,fstatSync,fsyncSync,lstatSync,mkdtempSync,openSync,
  readFileSync,readdirSync,realpathSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {basename,dirname,isAbsolute,join,resolve,sep} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {seal,unseal} from '../../portable/crypto.js'

const pending='archive-staging.sqlite',active='team.sqlite'
const hash=data=>createHash('sha256').update(data).digest('hex')
const stat=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false})
const identity=s=>[String(s.dev),String(s.ino)]
const equal=(a,b)=>check(isDeepStrictEqual(a,b))
function check(ok){
  if(!ok) throw Error('Publication de reconstruction refusée.')
}
function privateMode(s,mode){
  check(s && s.uid===BigInt(process.getuid()) && (s.mode&0o7777n)===mode)
  if(mode===0o600n) check(s.isFile() && s.nlink===1n)
  else check(s.isDirectory())
}
function folder(path){
  check(isAbsolute(path) && resolve(path)===path && realpathSync(path)===path)
  const s=stat(path)
  privateMode(s,0o700n)
  return identity(s)
}
function syncDir(path){
  const fd=openSync(path,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function read(path,limit){
  const s=stat(path)
  privateMode(s,0o600n)
  check(s.size>0 && s.size<=limit)
  const fd=openSync(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK)
  try{
    const current=()=>fstatSync(fd,{bigint:true})
    equal(identity(current()),identity(s))
    fsyncSync(fd)
    const bytes=readFileSync(fd)
    check(BigInt(bytes.length)===s.size && current().ctimeNs===s.ctimeNs)
    return {bytes,file:[...identity(s),String(s.ctimeNs),bytes.length,hash(bytes)]}
  }finally{closeSync(fd)}
}
function inventory(path,database){
  const dir=folder(path)
  const names=readdirSync(path).sort()
  if(database) equal(names,[pending])
  else check(names.length>0 && names.length<=64 && names.every(n=>/^[a-zA-Z0-9_.-]{1,128}$/.test(n)))
  const files=names.map(name=>{
    const {file,bytes}=read(join(path,name),database?128*1024*1024:1024*1024)
    bytes.fill(0)
    return [name,file]
  })
  syncDir(path)
  return {dir,files}
}

// Linux renameat2 replaces neither a file nor an empty directory. Refuse
// unsupported systems instead of falling back to a check followed by rename.
const rename=`
import os,sys,ctypes
src,dst,dev,ino=sys.argv[1:]
s=os.lstat(src)
if (s.st_dev,s.st_ino)!=(int(dev),int(ino)): sys.exit(1)
lib=ctypes.CDLL(None)
if lib.renameat2(-100,os.fsencode(src),-100,os.fsencode(dst),1): sys.exit(1)
`
function move(src,dst,id){
  execFileSync('python3',['-I','-S','-c',rename,src,dst,...id],{stdio:'ignore'})
  syncDir(dirname(dst))
  if(dirname(src)!==dirname(dst)) syncDir(dirname(src))
}
async function checkpoint(phase){
  if(!process.send || process.env.GUUU_TEST_REBUILD_IPC!=='1') return
  const reply=once(process,'message')
  process.send({phase})
  check((await reply)[0]==='continue')
}

export async function publishRebuild({kits,directory,port,digest,revision,key,resume=false,build}){
  check(process.platform==='linux' && typeof resume==='boolean')
  check(Number.isInteger(port) && port>=1024 && port<=65535 && typeof digest==='string' && /^[a-f0-9]{64}$/.test(digest))
  check(Number.isSafeInteger(revision) && revision>=0 && revision<=4096)
  const destinations=[kits,directory]
  for(const path of destinations) check(isAbsolute(path) && resolve(path)===path && path!==dirname(path))
  check(kits!==directory && !kits.startsWith(directory+sep) && !directory.startsWith(kits+sep))
  const parents=destinations.map(path=>folder(dirname(path)))
  const planPath=join(dirname(kits),'.'+basename(kits)+'.rebuild-plan')
  check(planPath!==directory)
  const context=JSON.stringify(['GUUU-rebuild-plan-v1',kits,directory,parents,port,digest,revision])
  const locks=[]
  try{
    // Abstract UNIX sockets have no filesystem entry and disappear on SIGKILL.
    for(const path of [...destinations,planPath].sort()){
      const lock=createServer(socket=>socket.destroy())
      lock.listen({path:'\0guuu-rebuild-'+hash(path),exclusive:true})
      await once(lock,'listening')
      locks.push(lock)
    }
    if(!resume){
      check(!stat(planPath) && destinations.every(path=>!stat(path)))
      const roots=destinations.map(path=>mkdtempSync(join(dirname(path),'.guuu-rebuild-')))
      const data=roots.map(root=>join(root,'data'))
      await build(...data)
      await checkpoint('building')
      const stages=roots.map((root,i)=>{
        equal(readdirSync(root),['data'])
        const stage={root,dir:folder(root),image:inventory(data[i],i===1)}
        syncDir(root)
        syncDir(dirname(root))
        return stage
      })
      const temp=join(roots[0],'plan')
      const fd=openSync(temp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600)
      const id=identity(fstatSync(fd,{bigint:true}))
      try{
        const plain=Buffer.from(JSON.stringify({id,stages}))
        try{writeFileSync(fd,await seal(key,plain,context))}finally{plain.fill(0)}
        fsyncSync(fd)
      }finally{closeSync(fd)}
      move(temp,planPath,id)
      await checkpoint('prepared')
    }
    const {bytes,file}=read(planPath,65536)
    const plain=await unseal(key,bytes,context)
    let plan
    try{plan=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(plain))}
    finally{plain.fill(0)}
    equal(plan.id,file.slice(0,2))
    check(plan.stages.length===2)
    function verify(){
      equal(read(planPath,65536).file,file)
      const published=plan.stages.map(({root,dir,image},i)=>{
        const target=destinations[i],source=join(root,'data')
        equal(folder(dirname(target)),parents[i])
        check(dirname(root)===dirname(target) && /^\.guuu-rebuild-[a-zA-Z0-9]{6}$/.test(basename(root)))
        equal(folder(root),dir)
        const moved=!!stat(target)
        equal(readdirSync(root),moved?[]:['data'])
        equal(inventory(moved?target:source,i===1),image)
        return moved
      })
      check(!published[1] || published[0])
      return published
    }
    for(const [i,{root,image}] of plan.stages.entries()){
      if(verify()[i]) continue
      move(join(root,'data'),destinations[i],image.dir)
      await checkpoint(i===0?'kits':'directory')
    }
    equal(verify(),[true,true])
    move(join(directory,pending),join(directory,active),plan.stages[1].image.files[0][1].slice(0,2))
    await checkpoint('active')
    equal(read(planPath,65536).file,file)
    unlinkSync(planPath)
    syncDir(dirname(planPath))
    for(const {root,dir} of plan.stages){
      equal(folder(root),dir)
      rmdirSync(root)
      syncDir(dirname(root))
    }
  }finally{
    for(const lock of locks) lock.close()
  }
}
