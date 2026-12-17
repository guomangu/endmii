import {test} from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open} from '../engine.js'
import {exportFiles} from '../export-files.js'

const part=4*1024**2, max=2*1024**4
const config={url:'https://demo.s3.example.invalid',region:'eu-west-1',username:'demo',accessKey:'demo',secretKey:'demo'}
const password='qualification locale'

// Le fichier fermé est immuable tant que close() n’a pas publié le suivant.
function directory(){
  const children=new Map()
  return {
    children,
    async getDirectoryHandle(name){
      if(!children.has(name)) children.set(name,directory())
      return children.get(name)
    },
    async removeEntry(name){children.delete(name)},
    async getFileHandle(name,{create=false}={}){
      if(!children.has(name)){
        if(!create) throw new DOMException(name,'NotFoundError')
        let file=new File([],name)
        children.set(name,{
          async getFile(){return file},
          async createWritable({keepExistingData}={}){
            const parts=keepExistingData?[file]:[]
            return {
              async seek(offset){assert.ok(keepExistingData);assert.equal(offset,file.size)},
              async write(data){parts.push(new Blob([data]))},
              async abort(){},
              async close(){file=new File(parts,name)}
            }
          }
        })
      }
      return children.get(name)
    }
  }
}

async function setup(t){
  const objects=new Map(),storage=new Map(),reads=[],writes=[]
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)??null,removeItem:k=>storage.delete(k)
  }})
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'localStorage',old)
    else delete globalThis.localStorage
  })
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix))
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>{
    reads.push(path)
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    writes.push(path)
    objects.set(path,bytes.slice())
  })
  const session=await open(config,password,{create:true})
  return {session,objects,storage,reads,writes}
}

test('Lot logique de 4 Tio, lecture bornée, pause et verrouillage',async t=>{
  const {session,writes}=await setup(t)
  const slices=[]
  const files=['un.bin','deux.bin'].map(name=>({name,size:max,lastModified:1,slice(start,end){
    slices.push([start,end])
    return new Blob([new Uint8Array(end-start)])
  }}))
  await assert.rejects(session.upload('',[{...files[0],size:max+1}]))
  const progress=[]
  let pause=false
  const paused=Promise.withResolvers(),resume=Promise.withResolvers()
  const run=session.upload('',files,undefined,{
    progress(done,total){progress.push([done,total]);pause=true},
    async wait(){if(pause){paused.resolve();await resume.promise}}
  })
  await Promise.race([paused.promise,run])
  assert.deepEqual(progress,[[part,2*max]])
  assert.deepEqual(slices,[[0,part]])
  session.lock()
  await assert.rejects(run)
  resume.resolve()
  assert.equal(writes.filter(k=>k.startsWith('data/')).length,1)
  assert.equal(writes.some(k=>k.startsWith('journal/')),false)
})

test('Coupure, reprise authentifiée après reconnexion et export récursif sans écrasement',async t=>{
  const {session,storage,objects,reads,writes}=await setup(t)
  const bytes=new Uint8Array(part+37).fill(42)
  function source(){
    const file=new File([bytes],'exemple.bin',{lastModified:1})
    Object.defineProperty(file,'webkitRelativePath',{value:'Dossier/exemple.bin'})
    return file
  }
  const cancel=new AbortController()
  await assert.rejects(session.upload('',[source()],undefined,{
    signal:cancel.signal,progress(done){if(done===part) cancel.abort()}
  }),{name:'AbortError'})
  assert.equal(storage.size,1)
  assert.ok(!JSON.stringify([...storage]).includes('exemple.bin'))
  session.lock()
  const next=await open(config,password)
  const first=writes.find(k=>k.startsWith('data/'))
  bytes[0]^=1
  await assert.rejects(next.upload('',[source()]))
  bytes[0]^=1
  objects.get(first)[0]^=1
  await assert.rejects(next.upload('',[source()]))
  objects.get(first)[0]^=1
  assert.ok(next.entries.every(e=>e.folder))
  await next.upload('',[source()])
  assert.equal(storage.size,0)
  assert.equal(writes.filter(k=>k.startsWith('data/')).length,2)
  assert.equal(next.entries.length,2)
  const root=directory(),stop=new AbortController()
  await assert.rejects(exportFiles(next,next.entries,root,{
    signal:stop.signal,progress(done){if(done===part) stop.abort()}
  }),{name:'AbortError'})
  const dir=root.children.get('Dossier'),file=dir.children.get('exemple.bin')
  assert.equal((await file.getFile()).size,part)
  next.lock()
  const reopened=await open(config,password)
  async function replace(){
    const out=await file.createWritable()
    await out.write(bytes.subarray(0,part))
    await out.close()
  }
  bytes[0]^=1
  await replace()
  await assert.rejects(exportFiles(reopened,reopened.entries,root),{code:'exists'})
  bytes[0]^=1
  await replace()
  reads.length=0
  const result=await exportFiles(reopened,reopened.entries,root)
  assert.deepEqual(result,{done:bytes.length,total:bytes.length})
  assert.ok(!reads.includes(first))
  assert.deepEqual(new Uint8Array(await (await file.getFile()).arrayBuffer()),bytes)
  assert.deepEqual([...dir.children.keys()],['exemple.bin'])
  await assert.rejects(exportFiles(reopened,reopened.entries,root),{code:'exists'})
  reopened.lock()
})

test('Export de 4 Tio planifié sans allocation et rejet des noms dangereux',async()=>{
  const entries=['a','b'].map(id=>({id,parent:'',name:id,size:max}))
  const session={view:()=>({entries})}
  const stop=new AbortController()
  const progress=[]
  await assert.rejects(exportFiles(session,entries,directory(),{
    signal:stop.signal,progress(done,total){progress.push([done,total]);stop.abort()}
  }),{name:'AbortError'})
  assert.deepEqual(progress,[[0,max*2]])
  for(const name of ['../fichier','CON','B']){
    entries[0].name=name
    await assert.rejects(exportFiles(session,entries,directory()),{code:name==='B'?'exists':'invalid'})
  }
})
