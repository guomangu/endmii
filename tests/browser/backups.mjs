import {Worker,isMainThread,workerData} from 'node:worker_threads'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {strict as assert} from 'node:assert'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join} from 'node:path'

const root=fileURLToPath(new URL('../../',import.meta.url))
const output=join(root,'target','upgrade')
const rc='20e72f0a586a8809a9654905afccb25f9df4dc76b4f8a33b20a9310324101c48'
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
const next=git('rev-parse','HEAD')
if(isMainThread){
git('cat-file','-e',rc+'^{commit}')
await mkdir(output,{recursive:true})
const work=await mkdtemp(join(output,'run-'))
try{
  for(const rev of new Set([rc,next])){
    const dir=join(work,rev)
    await mkdir(dir)
    const archive=join(work,rev+'.tar')
    git('archive','--format=tar','--output='+archive,rev,'portable')
    execFileSync('tar',['-xf',archive,'-C',dir])
  }
  const old=await client(join(work,rc)),now=await client(join(work,next))
  await backups(old,now,join(work,next))
  await kits(old,now)
}finally{
  await rm(work,{recursive:true,force:true})
}
}else{
  const {directory,store,config,password}=workerData
  const now=await client(directory)
  mock(now,store)
  const reopened=await now.open(config,password)
  try{
    await compare(reopened)
  }finally{reopened.lock()}
}

async function client(dir){
  globalThis.fetch=()=>assert.fail('offline')
  const modules=['engine','s3','backup','crypto','account-codec','invitation','links','link-origin']
  return Object.assign({},...await Promise.all(modules.map(f=>import(pathToFileURL(join(dir,'portable',f+'.js'))))))
}

function mock(client,store){
 Object.assign(client.S3.prototype,{
  async list(p='',visit){const rows=[...store.keys()].filter(k=>k.startsWith(p));if(!visit)return rows;for(const k of rows)visit(k,store.get(k).length);return []},
  async get(k){return store.get(k)?.slice()},
  async put(k,v){if(store.has(k))throw Object.assign(Error(),{code:'exists'});store.set(k,v.slice())}
 })
}

function sample(){
const data=Buffer.alloc(4194304+37)
for(let i=0;i<data.length;i++)data[i]=i%251
 return data
}

async function backups(old,now,directory){
 const {randomId}=old
 const data=sample()
const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:randomId(),secretKey:randomId()}
const file=new File([data],'Test.bin',{lastModified:12345,type:'application/octet-stream'})
const empty=new File([],'Vide.txt',{lastModified:12345,type:'text/plain'})
for(const version of [1,2]){
 const a=new Map(),b=new Map()
 mock(old,a)
 mock(now,b)
 const pwd=randomId(),phrase=randomId(),targetPwd=randomId()
 const session=await old.open(config,pwd,{create:true,version})
 const parent=await session.mkdir('','Archives')
 await session.upload(parent,[file,empty])
 const sourceId=session.entries.find(e=>e.name==='Test.bin').id
 await session.playlist('Liste',sourceId,true)
 await session.resume(sourceId,1.25)
 const original=structuredClone(a)
 const blob=await old.exportBackup(session,phrase)
 session.lock()
 const other={...config,url:'https://other.s3.example.invalid',username:'second',accessKey:randomId(),secretKey:randomId()}
 const dest=await now.open(other,targetPwd,{create:true,version})
 const initial=structuredClone(b)
 const damaged=new Uint8Array(await blob.arrayBuffer());damaged[damaged.length-1]^=1
 await assert.rejects(now.restoreBackup(dest,new Blob([damaged]),phrase))
 assert.deepEqual(b,initial)
 await now.restoreBackup(dest,blob,phrase)
 const reference=dest.reference
 dest.lock()
 await new Promise((resolve,reject)=>{
   const worker=new Worker(new URL(import.meta.url),{workerData:{
     directory,store:b,config:{...other,reference},password:targetPwd
   }})
   worker.once('error',reject)
   worker.once('exit',code=>code===0?resolve():reject(Error('Échec de réouverture')))
 })
 assert.deepEqual(a,original)
 console.log(version,'BACKUP_OK',data.length)
}
}

async function compare(reopened){
 const data=sample()
 const digest=b=>createHash('sha256').update(b).digest('hex')
 assert.deepEqual(reopened.entries.map(e=>e.name).sort(),['Archives','Test.bin','Vide.txt'])
 assert.equal(reopened.entries.length,3)
 const id=reopened.entries.find(e=>e.folder).id
 for(const entry of reopened.entries.filter(e=>!e.folder)){
  assert.equal(entry.parent,id)
  const plain=await reopened.read(entry.id)
  assert.equal(digest(Buffer.from(await plain.arrayBuffer())),digest(entry.name==='Test.bin'?data:Buffer.alloc(0)))
  if(entry.name==='Test.bin'){
   assert.equal(entry.resume,1.25)
   assert.equal(reopened.playlists[0].ids[0],entry.id)
  }
 }
}

async function kits(old,now){
 const {randomId}=old
 for(const [src,dst] of [[old,now],[now,old]]){
 const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',accessKey:randomId(),secretKey:randomId()}
 const pass=randomId(),phrase=randomId()
 const kit=await src.encodeKit(config,phrase)
 assert.deepEqual(await dst.decodeKit(kit,phrase,config.url),config)
 await assert.rejects(dst.decodeKit(kit.slice(0,100),phrase,config.url))
 if(src===now) continue // Only RC17 can issue a historical invitation.
 for(const version of [1,2]){
  const store=new Map()
  for(const c of [src,dst])Object.assign(c.S3.prototype,{
   async list(p){return [...store.keys()].filter(k=>k.startsWith(p))},
   async get(k){return store.get(k)?.slice()},
   async put(k,v){if(store.has(k))throw Object.assign(Error(),{code:'exists'});store.set(k,v.slice())}
  })
  const a=await src.open(config,pass,{create:true,version,onRecovery:()=>true})
  await a.mkdir('','Archives')
  const {payload}=await a.invite('reader',pass,phrase)
  const blob=await src.encodeInvitation(payload,phrase)
  const before=structuredClone(store)
  const {space}=await dst.decodeInvitation(blob,phrase)
  const b=await dst.openInvited(config,phrase,space,'reader')
  const state=b.view()
  assert.equal(state.entries[0].name,'Archives')
  const damaged=new Uint8Array(await blob.arrayBuffer());damaged[damaged.length-1]^=1
  await assert.rejects(dst.decodeInvitation(new Blob([damaged]),phrase))
  await assert.rejects(dst.decodeKit(blob,phrase,config.url))
  assert.deepEqual(b.view(),state)
  assert.deepEqual(store,before)
  await direct(a,dst,store,config,phrase)
  b.lock();a.lock()
  console.log(version,'INVITATION_OK')
 }
 }
 console.log('KITS_OK')
}

async function direct(owner,client,store,config,phrase){
  const offline=globalThis.fetch
  const folder=owner.entries[0]
  await owner.upload(folder.id,[new File(['test'],'Test.txt')])
  const calls=[]
  globalThis.fetch=async(address,{method,body})=>{
    const url=new URL(address)
    assert.equal(url.origin,config.url)
    assert.ok(url.pathname.startsWith('/' + owner.reference))
    const key=url.pathname.slice(1+owner.reference.length)
    calls.push(method)
    if(method==='PUT'){
      assert.ok(key.startsWith('shares/'))
      assert.ok(!store.has(key))
      store.set(key,body)
      return new Response(null,{headers:{etag:'"etag"'}})
    }
    assert.equal(method,'GET')
    assert.ok(url.searchParams.has('X-Amz-Signature'))
    assert.ok(store.has(key))
    return new Response(store.get(key))
  }
  try{
    const item=await owner.shareLink([folder.id],{ttl:3600,phrase,webBase:'https://guuv.fr/portable/'})
    assert.ok(item.direct)
    const route={...client.parseLink(item.url),confirmed:true}
    const guest=await client.openLink(route.fragment,phrase,undefined,undefined,route)
    try{
      const file=guest.entries.find(e=>e.name==='Test.txt')
      assert.equal(await (await guest.read(file.id)).text(),'test')
      assert.deepEqual(calls,['PUT','GET','GET'])
    }finally{guest.lock()}
  }finally{globalThis.fetch=offline}
  console.log('DIRECT_OK')
}
