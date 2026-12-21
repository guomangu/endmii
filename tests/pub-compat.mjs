import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const base='b00323638cb29ce3488945f10e7e7ee7afe43b262f5d1a601d96c22cacc550c5'
const hash=b=>createHash('sha256').update(b).digest('hex')
const [,script,mode,root]=process.argv
if(!mode || mode==='--bench' || mode==='--browser'){
  const tmp=mkdtempSync(join(tmpdir(),'guuu-compat-'))
  try{
    const archive=execFileSync('git',['archive',base,'portable'],{maxBuffer:128*1024**2})
    execFileSync('tar',['-xf','-','-C',tmp],{input:archive})
    const run=(mode,path,input)=>execFileSync(process.execPath,[script,mode,path],{input,encoding:'utf8'})
    const fixture=run('create',tmp)
    if(mode==='--browser') await (await import('./pub-profile.mjs')).profiles(tmp,JSON.parse(fixture))
    const read=path=>JSON.parse(run('read',path,fixture))
    const original=read(tmp)
    const current=read(process.cwd())
    const rollback=read(tmp)
    console.log(JSON.stringify({base,original,current,rollback}))
    if(process.argv.includes('--bench')){
      const samples=[[],[]]
      for(let i=0;i<10;i++){
        for(const j of i%2?[1,0]:[0,1])samples[j].push(read(j?process.cwd():tmp))
      }
      for(const index of [0,1]){
        const [before,after]=samples.map(rows=>{
          const sorted=rows.map(row=>row[index].ms).sort((a,b)=>a-b)
          return (sorted[4]+sorted[5])/2
        })
        console.log(JSON.stringify({version:index+1,before,after,regression:after>before*1.1}))
        if(after>before*1.1)process.exitCode=1
      }
    }
  } finally {rmSync(tmp,{recursive:true,force:true})}
}else{
  globalThis.fetch=()=>assert.fail('Réseau interdit')
  const load=file=>import(pathToFileURL(join(root,'portable',file)))
  const {open}=await load('engine.js'),{S3}=await load('s3.js')
  const create=mode==='create',data=create?[]:JSON.parse(readFileSync(0,'utf8'))
  const results=[]
  for(const version of [1,2]){
    const cfg={url:'https://bucket.example.invalid',username:'demo'+version,region:'eu-west-1',accessKey:'AKIA',secretKey:'SECRET'}
    const objects=new Map((data[version-1]?.objects||[]).map(([k,v])=>[k,new Uint8Array(Buffer.from(v,'base64'))]))
    const inventory=()=>[...objects].map(([k,v])=>[k,v.length,hash(v)])
    let writes=0,reads=0
    S3.prototype.list=async(prefix='',visit,onPage)=>{
      reads++
      const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
      if(paths.length) onPage?.(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>'"'+k+'"'))
      if(!visit)return paths
      for(const k of paths)visit(k,objects.get(k).length)
      return []
    }
    S3.prototype.get=async path=>{reads++;return objects.get(path)?.slice()}
    S3.prototype.put=async(path,bytes)=>{
      writes++
      assert.ok(create)
      if(objects.has(path))throw Object.assign(Error(),{code:'exists'})
      objects.set(path,bytes.slice())
    }
    const text='Échantillon '+version
    const start=performance.now()
    const session=await open(cfg,'mot-de-passe-long-12',{version,create,reference:data[version-1]?.reference})
    const ms=Math.round(performance.now()-start)
    if(create){
      await session.mkdir('','Privé')
      await session.upload(session.entries[0].id,[new File([text],'été.txt')])
      data.push({reference:session.reference,objects:[...objects].map(([k,v])=>[k,Buffer.from(v).toString('base64')]),inventory:inventory()})
    }
    const file=session.entries.find(f=>f.name==='été.txt')
    assert.equal(session.entries.find(f=>f.id===file.parent).name,'Privé')
    assert.equal(await (await session.read(file.id)).text(),text)
    assert.deepEqual(inventory(),data[version-1].inventory)
    if(!create)assert.equal(writes,0)
    results.push({version,ms,reads,writes,count:objects.size,inventory:hash(JSON.stringify(inventory())),clear:hash(text)})
    session.lock()
  }
  console.log(JSON.stringify(create?data:results))
}
