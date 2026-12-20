import fs from 'node:fs'
import path from 'node:path'
import {createHash, randomUUID} from 'node:crypto'

const {O_RDONLY,O_DIRECTORY,O_NOFOLLOW,O_NONBLOCK,O_APPEND,O_WRONLY,O_EXCL,O_CREAT}=fs.constants
const read=O_RDONLY|O_NOFOLLOW|O_NONBLOCK
const hash=text=>createHash('sha256').update(text).digest('hex')
const fdPath=fd=>'/proc/self/fd/'+fd
const identity=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
const segment=name=>check(name && name.trim() && !/[\\/\x00-\x1f\x7f]/u.test(name)
  && name!=='.' && name!=='..' && name.length<=255 && !name.includes('\ufffd'))
export function check(value){if(!value)throw new Error('Invalid transfer')}

// Each component is opened relative to its already verified parent descriptor.
// Never follow an untrusted link, including during resume and file publication.
function inside(dir,fn){
  check(path.isAbsolute(dir)&&path.resolve(dir)===dir&&dir!=='/')
  let fd=fs.openSync('/',read|O_DIRECTORY)
  try{
    for(const name of dir.slice(1).split('/')){
      segment(name)
      const next=fs.openSync(fdPath(fd)+'/'+name,read|O_DIRECTORY)
      fs.closeSync(fd)
      fd=next
    }
    return fn(fdPath(fd),fd)
  }finally{fs.closeSync(fd)}
}

export function validate(dir,priv=false){
  check(!/^\/(proc|sys|dev)(\/|$)/.test(dir))
  inside(dir,(_,fd)=>{
    const stat=fs.fstatSync(fd)
    if(priv)check(stat.uid===process.getuid()&&(stat.mode&0o777)===0o700)
  })
}

function regular(fd){
  const info=fs.fstatSync(fd,{bigint:true})
  check(info.isFile()&&info.nlink===1n)
  return info
}
function acquire(dir,name,flags=read){
  segment(name)
  const fd=inside(dir,base=>fs.openSync(base+'/'+name,flags,0o600))
  try{regular(fd);return fd}catch(error){fs.closeSync(fd);throw error}
}
export function readText(dir,name,max){
  let fd
  try{
    fd=acquire(dir,name)
    check(regular(fd).size<=BigInt(max))
    return fs.readFileSync(fd,'utf8')
  }catch(error){if(error.code!=='ENOENT')throw error;return null}
  finally{if(fd!==undefined)fs.closeSync(fd)}
}
export function atomic(dir,name,text){
  segment(name)
  inside(dir,(base,parent)=>{
    const temp=base+'/'+randomUUID()
    const fd=fs.openSync(temp,'wx',0o600)
    try{
      fs.writeFileSync(fd,text)
      fs.fsyncSync(fd)
      fs.renameSync(temp,base+'/'+name)
      fs.fsyncSync(parent)
    }finally{fs.closeSync(fd)}
  })
}
function forget(dir,name){
  segment(name)
  inside(dir,(base,fd)=>{fs.unlinkSync(base+'/'+name);fs.fsyncSync(fd)})
}
export function checkpoints(storage){
  return {
    getItem:key=>readText(storage,'import-'+hash(key),4096),
    setItem:(key,value)=>atomic(storage,'import-'+hash(key),value),
    removeItem:key=>forget(storage,'import-'+hash(key))
  }
}

function snapshot(dir,name){
  const fd=acquire(dir,name)
  try{
    const stat=regular(fd), stamp=identity(stat)
    check(stat.size<=2n**41n)
    const size=Number(stat.size)
    return {
      name,size,lastModified:Number(stat.mtimeNs)/1e6,stamp,
      slice(start,end){
        check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end-start<=4*1024**2)
        return {async arrayBuffer(){
          const file=acquire(dir,name)
          try{
            check(identity(regular(file))===stamp)
            const blob=await fs.openAsBlob(fdPath(file))
            const data=await blob.slice(start,end).arrayBuffer()
            check(identity(regular(file))===stamp)
            return data
          }finally{fs.closeSync(file)}
        }}
      }
    }
  }finally{fs.closeSync(fd)}
}

export async function collect(directory,wait){
  const files=[]
  let count=0
  async function visit(dir,parts){
    check(parts.length<64)
    const children=inside(dir,base=>{
      const stream=fs.opendirSync(base),items=[]
      try{
        let item
        while((item=stream.readSync())){
          check(++count<=100000)
          items.push(item)
        }
      }finally{stream.closeSync()}
      return items
    })
    children.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
    let index=0
    for(const child of children){
      if(index++%64===0)await wait()
      segment(child.name)
      const next=[...parts,child.name]
      if(child.isDirectory())await visit(path.join(dir,child.name),next)
      else{
        check(child.isFile()&&files.length<10000)
        files.push({...snapshot(dir,child.name),webkitRelativePath:next.join('/')})
      }
    }
  }
  await visit(directory,[path.basename(directory)])
  check(files.length)
  return files
}

const missing=()=>new DOMException('Missing','NotFoundError')
const isMarker=name=>/^\.guuu-[a-f0-9]{64}\.resume$/.test(name)

// Markers never share a namespace with user files. Only sealed values produced
// by exportFiles are published; interruption retains old and new offsets.
export function destination(dir,storage){
  const marker=name=>'export-'+hash(path.join(dir,name))
  const partial=new Map(),unverified=new Set()
  return {
    async authorize(name,label,offset,prior,reserved){
      const file=snapshot(dir,name)
      if(file.size===offset||file.size===prior)return
      check(file.size>prior&&file.size<offset&&offset-prior<=64*1024**2)
      partial.set(name,{prior,reserved,label,stamp:file.stamp})
      unverified.add(label)
    },
    async getDirectoryHandle(name){
      segment(name)
      inside(dir,base=>{
        try{fs.mkdirSync(base+'/'+name,{mode:0o700})}
        catch(error){if(error.code!=='EEXIST')throw error}
      })
      const next=path.join(dir,name)
      validate(next)
      return destination(next,storage)
    },
    async removeMarker(name){
      check(isMarker(name))
      forget(storage,marker(name))
    },
    async getFileHandle(name,{create=false}={}){
      segment(name)
      if(isMarker(name)){
        const key=marker(name)
        const get=()=>readText(storage,key,65536)
        if(create)check(get()===null)
        else if(get()===null)throw missing()
        return {
          async getFile(){return new Blob([get()??''])},
          async createWritable(){
            let data
            return {
              async write(text){check(typeof text==='string'&&text.length<=65536);data=text},
              async close(){check(data&&!unverified.has(name));atomic(storage,key,data)},
              async abort(){}
            }
          }
        }
      }
      try{
        const fd=acquire(dir,name,create?O_CREAT|O_EXCL|O_WRONLY|O_NOFOLLOW:read)
        fs.closeSync(fd)
      }catch(error){if(error.code==='ENOENT')throw missing();throw error}
      let expected=snapshot(dir,name)
      // A torn append can leave part of the last sealed interval on disk.
      // Let exportFiles authenticate the prior prefix as usual, then compare
      // *every* byte beyond it against authenticated S3 blocks on replay.
      let replay=partial.get(name)
      if(replay)check(replay.stamp===expected.stamp)
      return {
        nonAtomicAppend:true,
        checkpointBytes:64*1024**2,
        async getFile(){
          const current=snapshot(dir,name)
          check(current.stamp===expected.stamp)
          if(!replay)return current
          return {...current,size:replay.prior,lastModified:replay.reserved??current.lastModified}
        },
        async createWritable({keepExistingData}){
          const start=replay?.prior??expected.size
          check(keepExistingData||start===0)
          const blocks=[]
          let size=0
          return {
            async seek(pos){check(pos===start)},
            async write(bytes){
              const pos=start+size
              const skip=Math.max(0,Math.min(bytes.length,expected.size-pos))
              if(skip){
                const existing=Buffer.from(await expected.slice(pos,pos+skip).arrayBuffer())
                check(existing.equals(bytes.subarray(0,skip)))
                if(pos+skip===expected.size)unverified.delete(replay.label)
              }
              size+=bytes.length
              check(size<=64*1024**2)
              if(skip<bytes.length)blocks.push(Buffer.from(bytes.subarray(skip)))
            },
            async abort(){for(const block of blocks)block.fill(0);blocks.length=0},
            async close(){
              const fd=acquire(dir,name,O_WRONLY|O_APPEND|O_NOFOLLOW|O_NONBLOCK)
              try{
                check(identity(regular(fd))===expected.stamp)
                for(const bytes of blocks)fs.writeFileSync(fd,bytes)
                fs.fsyncSync(fd)
                const stat=regular(fd)
                check(Number(stat.size)===start+size)
                replay=undefined
                expected=snapshot(dir,name)
                check(identity(stat)===expected.stamp)
              }finally{fs.closeSync(fd);await this.abort()}
            }
          }
        }
      }
    }
  }
}
