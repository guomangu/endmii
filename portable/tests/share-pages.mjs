// Laboratory only. No public URL, S3 credentials, production writer or network.
// Exercise the random-access invariants before choosing a storage authority.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomId,seal,unseal,sha256} from '../crypto.js'

const block=4*1024**2, width=256, fanout=64
const domain='GUUU-share-pages-lab-1'
const encode=value=>new TextEncoder().encode(JSON.stringify(value))
const decode=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const position=(root,kind,file,index)=>JSON.stringify([domain,root.share,root.generation,root.expires,kind,file,index])

async function write(store,name,body){
  const raw=encode(body)
  assert.ok(raw.length<=32768)
  const data=await seal(key,raw,name)
  const ref={id:randomId(),hash:await sha256(data)}
  store.set(ref.id,data)
  return ref
}

async function read(store,ref,name,trace){
  trace.push(ref.id)
  const data=store.get(ref.id)
  assert.ok(data && data.length<=32797)
  assert.equal(await sha256(data),ref.hash)
  return decode(await unseal(key,data,name))
}

async function lookup(store,root,file,index,now,trace){
  assert.ok(Number.isSafeInteger(index) && index>=0 && index<Math.ceil(file.bytes/block))
  assert.ok(now()<root.expires)
  const page=Math.floor(index/width), group=Math.floor(page/fanout)
  const refs=await read(store,file.groups[group],position(root,'refs',file.id,group),trace)
  assert.ok(refs.length<=fanout && now()<root.expires)
  const claims=await read(store,refs[page%fanout],position(root,'blocks',file.id,page),trace)
  assert.ok(claims.length<=width && now()<root.expires)
  const item=claims[index%width]
  assert.equal(item.index,index)
  assert.match(item.ticket,/^[a-f0-9]{64}$/)
  return item.ticket
}

test('Modèle hors ligne · sauts sur cinq fichiers de 1 To, sans lire les pages intermédiaires',async()=>{
  const root={share:randomId(),generation:randomId(),expires:2000}
  const files=Array.from({length:5},()=>({id:randomId(),bytes:10**12,groups:[]}))
  const store=new Map(),file=files.at(-1),count=Math.ceil(file.bytes/block)
  assert.equal(files.reduce((sum,f)=>sum+f.bytes,0),5*10**12)
  // Sparse witnesses. Missing groups must fail closed even if another group is valid.
  for(const index of [0,Math.floor(count/2),count-1]){
    const page=Math.floor(index/width), group=Math.floor(page/fanout)
    const claims=Array.from({length:Math.min(width,count-page*width)},(_,offset)=>
      ({index:page*width+offset,ticket:randomId()}))
    const refs=[]
    refs[page%fanout]=await write(store,position(root,'blocks',file.id,page),claims)
    file.groups[group]=await write(store,position(root,'refs',file.id,group),refs)
    const trace=[]
    assert.equal(await lookup(store,root,file,index,()=>1000,trace),claims[index%width].ticket)
    assert.deepEqual(trace,[file.groups[group].id,refs[page%fanout].id])
  }
  const rejected=(r,f,i,now=()=>1000)=>assert.rejects(lookup(store,r,f,i,now,[]))
  await rejected(root,file,count)
  await rejected(root,file,-1)
  await rejected(root,file,width)
  await rejected(root,{...file,id:files[0].id},0)
  await rejected({...root,generation:randomId()},file,0)
  await rejected({...root,share:randomId()},file,0)
  await rejected({...root,expires:3000},file,0)
  await rejected(root,file,0,()=>2000)
  let time=1998
  await rejected(root,file,0,()=>time++)
  const moved=[...file.groups]
  moved[0]=moved.at(-1)
  await rejected(root,{...file,groups:moved},0)
  store.get(file.groups[0].id)[1]^=1
  await rejected(root,file,0)
  store.delete(file.groups.at(-1).id)
  await rejected(root,file,count-1)
})
