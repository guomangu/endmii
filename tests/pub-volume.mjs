// Data-plane load test. Mock relay, real WebCrypto and disk-backed immutable objects.
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,writeFile,readFile,rm,statfs} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {publish,openPublication} from '../portable/publication.js'
const block=4194304
const large=2**32+173
const size=Number(process.argv[2])
if(!size){
  for(const n of [Math.ceil(large/10),large,10000]){
    execFileSync(process.execPath,[process.argv[1],String(n)],{stdio:'inherit'})
  }
}else{
  assert.ok([Math.ceil(large/10),large,10000].includes(size))
  await mkdir('target',{recursive:true})
  const disk=await statfs('target')
  assert.ok(disk.bavail*disk.bsize>size+2**30,'Espace insuffisant')
  const dir=await mkdtemp('target/pub-volume-')
  const origin='https://relay.example.invalid',refs=[]
  let active,requests=0,puts=0
  const path=id=>{
    assert.match(id,/^[a-zA-Z0-9_-]{22}$/)
    return join(dir,id)
  }
  const catalog=()=>createHash('sha256').update(refs.map(o=>[o.objectId,o.size,o.digest,o.role].join(':')+'\n').join('')).digest('base64url')
  globalThis.fetch=async(url,options)=>{
    requests++
    const body=JSON.parse(options.body)
    assert.equal(new URL(url).origin,origin)
    switch(new URL(url).pathname.split('/').pop()){
      case 'create':return Response.json({})
      case 'begin':return Response.json({version:1,attempt:'A'.repeat(22)})
      case 'catalog':assert.ok(body.objects.length<=1000);refs.push(...body.objects);return Response.json({})
      case 'verify':return Response.json({verified:true,catalogDigest:catalog()})
      case 'commit':{
        assert.equal(body.catalogDigest,catalog())
        const root=refs.find(o=>o.objectId===body.rootId)
        active={version:1,rootId:body.rootId,size:root.size,digest:root.digest}
        return Response.json(active)
      }
      case 'open':return Response.json(active)
      case 'object':return new Response(await readFile(path(body.objectId)))
      default:assert.fail()
    }
  }
  const small=size===10000
  const entries=small?Array.from({length:size},(_,i)=>({id:String(i),path:'Été #'+i,size:i?1:0})):
    [{id:'video',path:'test.mp4',size,type:'video/mp4'}]
  const expected=createHash('sha256'),actual=createHash('sha256')
  const start=performance.now()
  try{
    const record=await publish({origin,entries,token:'test',check:async()=>{},save:async()=>{},
      async put(id,key,data){puts++;await writeFile(path(key),data,{flag:'wx'})},
      async read(e,a,b){
        const bytes=new Uint8Array(b-a).fill(small?Number(e.id)%251:(a/block)%251)
        if(!small)expected.update(bytes)
        return bytes
      }})
    const published=performance.now()
    const guest=await openPublication(record.fragment,origin)
    assert.equal(guest.entries.length,entries.length)
    let first
    for(const [i,e] of guest.entries.entries()){
      if(small && i)expected.update(Uint8Array.of(i%251))
      assert.equal(e.path,entries[i].path)
      for(let a=0;a<e.size;a+=block){
        actual.update(await guest.read(e,a,Math.min(e.size,a+block)))
        first??=performance.now()
      }
    }
    const end=performance.now()
    assert.equal(actual.digest('hex'),expected.digest('hex'))
    if(!small)assert.deepEqual(await guest.read(guest.entries[0],block-1,block+1),new Uint8Array([0,1]))
    console.log(JSON.stringify({size,files:entries.length,puts,requests,peakKiB:process.resourceUsage().maxRSS,
      publishMs:Math.round(published-start),firstMs:Math.round(first-published),readMiBs:+(((small?9999:size)/1048576)*1000/(end-published)).toFixed(5)}))
  }finally{await rm(dir,{recursive:true,force:true})}
}
