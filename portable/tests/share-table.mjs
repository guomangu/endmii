import test from 'node:test'
import assert from 'node:assert/strict'
import {randomId,seal,sha256} from '../crypto.js'
import {createLink,openLink,previewShare,LinkError,pairTransport} from '../links.js'
import {parseLink} from '../link-origin.js'
import {blockSigner} from '../s3.js'

const part=4194304
test('Table GUUU2 · reprise, racine en dernier et sauts authentifiés sans traversée',async t=>{
  const large=process.env.GUUU_TEST_TABLE_5TB==='1'
  const config={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo',
    accessKey:'example-access',secretKey:randomId()}
  const secret=randomId(),account=randomId(),phrase=randomId()
  const ownerKey=await pairTransport.aes(randomId())
  const root={name:'Été',id:randomId(),folder:true,parent:''}
  const files=Array.from({length:large?5:1},()=>({id:randomId(),parent:root.id,
    name:'témoin.bin',size:large?10**12:part*514+7,type:'application/octet-stream',modified:1}))
  const entries=[root,{...root,id:randomId(),name:'Vide',parent:root.id},...files]
  const ids=[root.id,files[0].id]
  const scope=previewShare(entries,ids,true)
  assert.equal(scope.folders.length,2)
  assert.equal(scope.files.length,files.length)
  const count=files.reduce((n,f)=>n+Math.ceil(f.size/part),0)
  const storage=new Map(),local=new Map()
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  globalThis.location=new URL('https://drive.example.org/')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)}})
  t.after(()=>{
    delete globalThis.location
    delete globalThis.document
    if(saved) Object.defineProperty(globalThis,'localStorage',saved)
    else delete globalThis.localStorage
  })
  let gets=0,puts=0,blocks=0,corrupt=false,signer
  const encryption=await pairTransport.aes(secret)
  t.mock.method(globalThis,'fetch',async(address,{method,headers,body,redirect,credentials})=>{
    const url=new URL(address)
    assert.equal(url.origin,config.url)
    assert.equal(redirect,'error')
    assert.equal(credentials,'omit')
    const path=url.pathname
    if(path.includes('/data/')){
      const [id,index]=path.split('/').slice(-2)
      const file=files.find(f=>f.id===id)
      assert.ok(file && method==='GET')
      assert.ok(url.searchParams.get('X-Amz-Signature')===await signer.sign(id,Number(index)))
      blocks++
      const bytes=new Uint8Array(Math.min(part,file.size-Number(index)*part)).fill(Number(index)%251)
      return new Response(await seal(encryption,bytes,path.slice(1)))
    }
    assert.ok(path.startsWith('/guuu-portable-v1/'+account+'/shares/'))
    if(method==='PUT'){
      assert.equal(new Headers(headers).get('if-none-match'),'*')
      assert.ok(!storage.has(path))
      puts++
      storage.set(path,body.slice())
      return new Response(null,{status:204,headers:{etag:'"fixture"'}})
    }
    assert.ok(method==='GET' && url.searchParams.has('X-Amz-Signature'))
    gets++
    const bytes=storage.get(path).slice()
    if(corrupt) bytes[1]^=1
    return new Response(bytes)
  })
  let resume=0,interrupt=true
  const publish=()=>createLink(config,account,entries,ids,()=>secret,{ownerKey,webBase:null,phrase,
    ttl:3600,paged:true,resumeTable:()=>{resume++;return true},
    verifyTable:()=>{if(interrupt) throw new LinkError('Interruption du banc')}})
  await assert.rejects(publish(),LinkError)
  assert.equal(puts,0)
  globalThis.document={head:{querySelectorAll:()=>[{content:'enabled'}]}}
  const start=performance.now()
  await assert.rejects(publish(),/Interruption/)
  assert.equal(puts,Math.ceil(count/256)+Math.ceil(count/16384))
  assert.equal(gets,puts)
  assert.equal(local.size,1)
  for(const s of [secret,config.secretKey,phrase,root.name]) assert.ok(![...local.values()][0].includes(s))
  const before=puts
  interrupt=false
  const item=await publish()
  assert.equal(puts,before+1)
  assert.equal(resume,1)
  assert.equal(local.size,0)
  assert.ok(item.url.startsWith('GUUU2.'))
  const route={...parseLink(item.url),confirmed:true}
  signer=await blockSigner(config,account,3600,item.expires-3600000)
  const startRead=performance.now(), initial=gets
  delete globalThis.document
  const open=()=>openLink(route.fragment,phrase,undefined,undefined,route)
  const guest=await open()
  t.after(()=>guest.lock())
  const opened=performance.now()
  assert.equal(gets-initial,1)
  assert.equal(guest.entries.length,entries.length)
  for(const file of new Set([files[0],files.at(-1)])){
    for(const index of [0,Math.floor(file.size/part/2),Math.ceil(file.size/part)-1]){
      const prev=gets, priorBlocks=blocks
      const iterator=guest.chunks(file.id,index)
      const {value}=await iterator.next()
      await iterator.return()
      assert.equal(blocks,priorBlocks+1)
      assert.ok(gets-prev<=2)
      const expected=new Uint8Array(Math.min(part,file.size-index*part)).fill(index%251)
      assert.ok(await sha256(value)===await sha256(expected))
    }
  }
  const bad=await open()
  t.after(()=>bad.lock())
  corrupt=true
  await assert.rejects(bad.chunks(files[0].id).next(),{code:'page'})
  console.log({bytes:scope.bytes,count,puts,gets,blocks,publicationAndResumeMs:Math.round(startRead-start),
    openingMs:Math.round(opened-startRead),peakKiB:process.resourceUsage().maxRSS})
})
