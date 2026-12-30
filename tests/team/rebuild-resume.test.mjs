import {once} from 'node:events'
import {createServer} from 'node:net'
import {startBrowserServer} from './browser-server.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,fork} from 'node:child_process'
import {mkdirSync,existsSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {teamClient} from './client.mjs'
import {backup} from './browser-backup.mjs'
import {readHistory} from './browser-history.mjs'

const script=name=>fileURLToPath(new URL('./browser-'+name+'.mjs',import.meta.url))
async function fixture(t){
  const root=mkdtempSync(join('/tmp','team-rebuild-resume-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state'),archive=join(root,'archive')
  execFileSync(process.execPath,[script('kits'),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const state=browserState({directory,create:true,port:18765,selective:true})
  const store=openStore(state.path,state)
  const kit=read('alice-1.json')
  const ring=async entries=>new Map([[1,await crypto.subtle.importKey('raw',
    Buffer.from(entries[0][1],'base64'),'AES-GCM',false,['encrypt','decrypt'])]])
  const client=teamClient({...kit,keys:await ring(kit.keys),commentKeys:await ring(kit.commentKeys),
    request:(route,token,body)=>store[route](token,body)})
  try{
    for(const {selective,...seed} of read('relay.json')) store.seed(seed)
    state.ready()
    await client.insert(0,'Note privée')
    await client.sync()
  }finally{client.close();store.close()}
  backup('save',kits,directory,archive)
  const listener=createServer().listen(0,'127.0.0.1')
  await once(listener,'listening')
  const port=listener.address().port
  await new Promise(resolve=>listener.close(resolve))
  const target=join(root,'new-keys'),relay=join(root,'new-relay')
  return {root,kits,archive,target,relay,port,plan:join(root,'.new-keys.rebuild-plan')}
}

async function run(f,stop){
  const args=[f.kits,f.archive,'latest',f.target,f.relay,String(f.port)]
  if(!stop)args.unshift('--resume')
  const child=fork(script('rebuild'),args,{
    execArgv:[],stdio:['ignore','ignore','ignore','ipc'],
    env:{...process.env,TMPDIR:'/tmp',GUUU_TEST_REBUILD_IPC:'1'}
  })
  let reached=false
  const timer=setTimeout(()=>child.kill('SIGKILL'),30000)
  child.on('message',({phase})=>{
    if(phase===stop){
      reached=true
      child.kill('SIGKILL')
    }else child.send('continue')
  })
  try{
    const [code,signal]=await once(child,'exit')
    if(stop){
      assert(reached,'Phase non atteinte : '+stop)
      assert.equal(signal,'SIGKILL')
    }else assert.equal(signal,null)
    return code
  }finally{clearTimeout(timer)}
}
async function refused(seed,options){
  await assert.rejects(async()=>{
    const unexpected=await startBrowserServer(seed,options)
    await unexpected.close()
  })
}
async function checkComplete(f){
  const server=await startBrowserServer(undefined,{directory:f.relay,create:false})
  try{assert.equal(server.url,'http://127.0.0.1:'+f.port)}
  finally{await server.close()}
  const restored=join(f.root,'restored')
  backup('save',f.target,f.relay,restored)
  const result=await readHistory(f.target,restored)
  assert.equal(result.text,'Note privée')
  assert.equal(result.total,1)
}

for(const phase of ['prepared','kits','directory','active']){
  test('Reconstruction TXT après SIGKILL à '+phase,async t=>{
    const f=await fixture(t)
    await run(f,phase)
    const database=join(f.relay,'team.sqlite')
    assert.equal(existsSync(database),phase==='active')
    if(phase!=='active'){
      assert.equal(statSync(f.plan).mode&0o777,0o600)
      const plan=readFileSync(f.plan)
      assert(!plan.includes('Note privée'))
      await refused(undefined,{directory:f.relay,create:false})
      const seed=join(f.target,'relay.json')
      await refused(seed)
      const alternate=join(f.root,'alternate')
      await refused(seed,{directory:alternate,create:true,port:f.port})
      assert(!existsSync(alternate))
      assert.equal(await run({...f,relay:alternate}),1)
      assert(!existsSync(alternate))
      assert.equal(await run({...f,port:f.port===65535?65534:f.port+1}),1)
      assert(!existsSync(database))
      if(phase==='directory'){
        const results=await Promise.all([run(f),run(f)])
        assert.deepEqual(results.sort(),[0,1])
      }else assert.equal(await run(f),0)
      // Even a byte-for-byte copy of the original plan cannot replay an activation.
      if(!existsSync(f.plan))writeFileSync(f.plan,plan,{mode:0o600,flag:'wx'})
    }
    assert(existsSync(database))
    assert.equal(await run(f),1)
    await checkComplete(f)
  })
}

test('Plan modifié et collision avec un dossier tiers avant publication',async t=>{
  const f=await fixture(t)
  await run(f,'prepared')
  const plan=readFileSync(f.plan)
  const damaged=Buffer.from(plan)
  damaged[Math.floor(damaged.length/2)]^=1
  writeFileSync(f.plan,damaged)
  assert.equal(await run(f),1)
  assert(!existsSync(f.target) && !existsSync(f.relay))
  writeFileSync(f.plan,plan)
  mkdirSync(f.target,{mode:0o700})
  const witness=join(f.target,'tiers')
  writeFileSync(witness,'conserver',{mode:0o600})
  assert.equal(await run(f),1)
  assert.equal(readFileSync(witness,'utf8'),'conserver')
  assert(!existsSync(f.relay))
})

test('Kit modifié après publication du dossier de confiance',async t=>{
  const f=await fixture(t)
  await run(f,'kits')
  const file=join(f.target,'admin-1.json')
  const changed=Buffer.concat([readFileSync(file),Buffer.from(' ')])
  writeFileSync(file,changed)
  assert.equal(await run(f),1)
  assert(readFileSync(file).equals(changed))
  assert(!existsSync(join(f.relay,'team.sqlite')))
})

test('SIGKILL avant le plan : aucune publication ni reprise implicite',async t=>{
  const f=await fixture(t)
  await run(f,'building')
  const staging=()=>readdirSync(f.root).filter(name=>name.startsWith('.guuu-rebuild-')).sort()
  const pending=staging()
  assert.equal(pending.length,2)
  assert.notEqual(await run(f),0)
  assert.deepEqual(staging(),pending)
  for(const path of [f.target,f.relay,f.plan])assert.equal(existsSync(path),false)
  for(const name of pending){
    const directory=join(f.root,name,'data')
    assert.equal(existsSync(join(directory,'team.sqlite')),false)
    await refused(undefined,{directory,create:false})
  }
})
