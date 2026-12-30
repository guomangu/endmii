import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {stat} from 'node:fs/promises'
import {startBrowserServer} from '../team/browser-server.mjs'

// Stop the real CLI only after the requested rename, while it waits for IPC.
export async function interruptedRebuild(phase,args,{password,traffic,run}){
  assert(['kits','directory'].includes(phase))
  const [,,,kits,directory]=args
  const child=fork(new URL('../team/browser-rebuild.mjs',import.meta.url),args,{
    env:{...process.env,GUUU_TEST_REBUILD_IPC:'1'},execArgv:[],silent:true
  })
  const finished=once(child,'close')
  const phases=[]
  let interrupted=false
  const timeout=setTimeout(()=>child.kill('SIGKILL'),30000)
  try{
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>traffic.push(chunk))
    child.on('message',message=>{
      phases.push(message.phase)
      if(message.phase===phase)interrupted=child.kill('SIGKILL')
      else child.send('continue')
    })
    child.stdin.end(password+'\n')
    const [code,signal]=await finished
    assert(interrupted,'Point de coupure non atteint')
    assert.equal(code,null)
    assert.equal(signal,'SIGKILL')
  }finally{
    clearTimeout(timeout)
    if(child.exitCode===null && child.signalCode===null)child.kill('SIGKILL')
  }
  assert(phases.includes('prepared'))
  assert.equal(phases.at(-1),phase)
  assert((await stat(kits)).isDirectory())
  if(phase==='kits')await assert.rejects(stat(directory),{code:'ENOENT'})
  else assert((await stat(directory)).isDirectory())
  await assert.rejects(async()=>{
    const premature=await startBrowserServer(undefined,{directory,create:false})
    await premature.close()
  },'Relais disponible avant publication complète')
  run('rebuild','--resume',...args)
}
