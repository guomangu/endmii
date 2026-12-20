import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import path from 'node:path'
import {createKeys} from '../portable/crypto.js'
import {accountId} from '../portable/engine.js'

test('Processus Linux : reprise, confidentialité, liens et non-écrasement',{timeout:90000},async t=>{
  const runner=path.resolve('target/transfer/runner.cjs')
  const preload=path.resolve('tests/mock-transfer.cjs')
  const cwd=fs.mkdtempSync(path.resolve('target/qualification-'))
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
  const local=(...parts)=>path.join(cwd,...parts)
  const dir=name=>{fs.mkdirSync(local(name),{recursive:true,mode:0o700});return local(name)}
  const runtime=dir('runtime'),storage=dir('storage'),source=dir('lot-prive'),dest=dir('export')
  const request={url:'https://bucket.s3.example.invalid',region:'eu-west-1',username:'demo-prive',
    password:'phrase-test-privee',accessKey:'cle-factice',secretKey:'secret-factice'}
  const prefix='guuu-portable-v1/'+await accountId(request)+'/'
  const {envelope}=await createKeys(request.password,prefix)
  fs.writeFileSync(path.join(dir('objects/'+prefix),'account.key'),envelope)
  const status=local('runtime/status.json'),command=local('runtime/command')
  const current=()=>fs.existsSync(status)?JSON.parse(fs.readFileSync(status,'utf8')):null
  function control(action){
    fs.writeFileSync(local('next'),action,{mode:0o600})
    fs.renameSync(local('next'),command)
  }
  const payload=Buffer.alloc(4*1024**2+37,73)
  fs.writeFileSync(local('lot-prive/document.bin'),payload)
  async function run(mode,directory,expected,interrupt=false){
    for(const file of [status,command]) if(fs.existsSync(file)) fs.unlinkSync(file)
    if(interrupt){
      control('pause')
      fs.writeFileSync(local('interrupt'),'pause',{mode:0o600})
    }
    const child=spawn(process.execPath,['--require',preload,runner],{cwd,env:{},timeout:30000})
    const exited=once(child,'close')
    let output=''
    for(const stream of [child.stdout,child.stderr]) stream.on('data',data=>{output+=data})
    child.stdin.end(JSON.stringify({request:{...request,mode},directory,runtime,storage}))
    async function waitFor(condition){
      for(let i=0;i<500;i++){
        if(condition()) return
        if(child.exitCode!==null) break
        await delay(25)
      }
      assert.fail('État attendu absent : '+JSON.stringify(current()))
    }
    try{
      if(interrupt){
        await waitFor(()=>current()?.state==='paused')
        control('resume')
        await waitFor(()=>!fs.existsSync(local('interrupt')) && current()?.state==='paused')
        control('cancel')
      }
      const [code,signal]=await exited
      assert.equal(signal,null)
      assert.equal(output,'')
      assert.equal(current()?.state,expected)
      assert.equal(code,expected==='complete'?0:1)
      if(code===0) assert.deepEqual([current().done,current().total],[payload.length,payload.length])
      for(const folder of [runtime,storage]){
        for(const entry of fs.readdirSync(folder)){
          const file=path.join(folder,entry)
          assert.equal(fs.statSync(file).mode&0o777,0o600)
          const data=entry+fs.readFileSync(file,'utf8')
          for(const privateText of [...Object.values(request),'document.bin','lot-prive',cwd])
            assert.ok(!data.includes(privateText),'État non confidentiel')
        }
      }
    }finally{
      if(child.exitCode===null && !child.signalCode) child.kill()
      await exited
    }
  }
  fs.symlinkSync(local('lot-prive/document.bin'),local('lot-prive/lien'))
  await run('import',source,'failed')
  fs.unlinkSync(local('lot-prive/lien'))
  await run('import',source,'cancelled',true)
  assert.ok(fs.readdirSync(storage).some(name=>name.startsWith('import-')))
  const interruptedOps=fs.readFileSync(local('operations'),'utf8').trim().split('\n')
  // Both parts may have been acknowledged by the parallel uploader.
  const sent=new Set(interruptedOps.filter(line=>line.startsWith('PUT ') && line.includes('/data/')))
  assert.ok(sent.size>=1)
  await run('import',source,'complete')
  const ops=fs.readFileSync(local('operations'),'utf8').split('\n')
  assert.equal(ops.filter(line=>line.startsWith('PUT ') && line.includes('/data/')).length,2)
  assert.ok(ops.slice(interruptedOps.length).some(line=>line.startsWith('GET ') && line.includes('/data/') && sent.has('PUT '+line.slice(4))))
  const outside=dir('outside')
  fs.symlinkSync(outside,local('export/lot-prive'))
  await run('export',dest,'failed')
  assert.deepEqual(fs.readdirSync(outside),[])
  fs.unlinkSync(local('export/lot-prive'))
  await run('export',dest,'complete')
  const copy=local('export/lot-prive/document.bin')
  assert.ok(payload.equals(fs.readFileSync(copy)))
  fs.writeFileSync(copy,'intact')
  await run('export',dest,'failed')
  assert.equal(fs.readFileSync(copy,'utf8'),'intact')
})

test('Disque saturé entre deux repères : vérifier la fin partielle avant toute reprise',async t=>{
  const {destination}=await import('../ui/transfer/disk.mjs')
  const {exportFiles}=await import('../portable/export-files.js')
  const root=fs.mkdtempSync(path.resolve('target/export-test-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const dir=path.join(root,'out'),storage=path.join(root,'state')
  for(const name of [dir,storage]) fs.mkdirSync(name,{mode:0o700})
  const part=4*1024**2,limit=174616576,size=48*part+37
  const item={name:'fragment.bin',id:'a'.repeat(64),parent:'',size}
  const file=path.join(dir,item.name)
  const starts=[]
  function run(){
    const session={
      view:()=>({entries:[item]}),
      sealExport:(_,value)=>JSON.stringify(value),
      unsealExport:(_,text)=>JSON.parse(text),
      async *chunks(id,start){
        starts.push(start)
        for(let i=start;i*part<size;i++) yield new Uint8Array(Math.min(part,size-i*part)).fill(i)
      }
    }
    return exportFiles(session,[item],destination(dir,storage))
  }
  const write=fs.writeFileSync
  let interrupted=false
  const fault=t.mock.method(fs,'writeFileSync',(fd,data,...rest)=>{
    if(typeof fd==='number' && Buffer.isBuffer(data)){
      const left=limit-fs.fstatSync(fd).size
      if(left>=0 && left<data.length){
        assert.equal(fs.writeSync(fd,data,0,left),left)
        interrupted=true
        throw Object.assign(new Error('Disque saturé'),{code:'ENOSPC'})
      }
    }
    return write(fd,data,...rest)
  })
  try {await assert.rejects(run())} finally {fault.mock.restore()}
  assert.ok(interrupted)
  assert.equal(fs.statSync(file).size,limit)
  function change(byte){
    const fd=fs.openSync(file,'r+')
    try{fs.writeSync(fd,Buffer.from([byte]),0,1,limit-1)}finally{fs.closeSync(fd)}
  }
  change(255)
  await assert.rejects(run())
  assert.equal(fs.statSync(file).size,limit)
  change(Math.floor((limit-1)/part))
  assert.deepEqual(await run(),{done:size,total:size})
  assert.ok(starts.at(-1)>=32,'Ne pas retransférer le préfixe déjà validé')
  assert.equal(fs.statSync(file).size,size)
  const fd=fs.openSync(file,'r')
  try{
    const buffer=Buffer.alloc(part)
    for(let i=0;i*part<size;i++){
      const n=Math.min(part,size-i*part)
      assert.equal(fs.readSync(fd,buffer,0,n),n)
      assert.ok(buffer.subarray(0,n).equals(Buffer.alloc(n,i)))
    }
  }finally{fs.closeSync(fd)}
  assert.deepEqual(fs.readdirSync(storage),[])
})
