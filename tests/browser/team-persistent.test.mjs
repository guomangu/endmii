import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync,chmodSync} from 'node:fs'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:net'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {testPort} from './test-port.mjs'
import {startSyncLab} from './sync-lab.mjs'
import {backup} from '../team/browser-backup.mjs'

async function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'combined-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const port=await testPort()
  const kits=join(root,'kits'),directory=join(root,'personal'),teamDirectory=join(root,'team')
  const teamSeed=join(kits,'relay.json')
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),'--selective',kits])
  const create={directory,port,create:true}
  const resume={directory,create:false}
  const lab=await startSyncLab(create,{teamDirectory,teamSeed})
  let space
  try{
    assert.equal(lab.url,'http://127.0.0.1:'+port)
    space=(await (await fetch(lab.url+'/config.json')).json()).space
    assert.equal((await fetch(lab.url+'/team/')).status,200)
  }finally{await lab.close()}
  async function check(teamDirectory,enabled=false){
    const server=await startSyncLab(resume,teamDirectory?{teamDirectory}:undefined)
    try{
      assert.equal(server.url,lab.url)
      assert.equal((await (await fetch(server.url+'/config.json')).json()).space,space)
      const html=await (await fetch(server.url)).text()
      assert.equal(html.includes('data-team-unavailable="true"'),!!teamDirectory&&!enabled)
      assert.equal(html.includes('data-team-lab="local"'),enabled)
      assert.equal((await fetch(server.url+'/team/')).status,enabled?200:404)
      assert.equal((await fetch(server.url+'/pull',{method:'POST'})).ok,false)
    }finally{await server.close()}
  }
  return {root,kits,directory,teamDirectory,teamSeed,check,create,resume}
}

test('Un relais manquant, verrouillé, corrompu ou en quarantaine ne prive pas le profil de ses notes',async t=>{
  const {root,teamDirectory,kits,check}=await fixture(t)
  await check(teamDirectory,true)
  const absent=join(root,'absent')
  await check(absent)
  assert(!existsSync(absent))
  const archive=join(root,'archive'),restored=join(root,'restored')
  backup('save',kits,teamDirectory,archive)
  backup('restore',kits,archive,restored)
  await check(restored)
  const file=join(teamDirectory,'team.sqlite')
  const db=new DatabaseSync(file)
  try{
    db.exec('BEGIN EXCLUSIVE')
    await check(teamDirectory)
  }finally{db.close()}
  chmodSync(file,0o644)
  await check(teamDirectory)
  chmodSync(file,0o600)
  await check(teamDirectory,true)
  writeFileSync(file,'corruption synthétique')
  await check(teamDirectory)
  assert.equal(readFileSync(file,'utf8'),'corruption synthétique')
  await check()
})

test('Deux équipes même port, aucun rattachement croisé ni recréation',async t=>{
  const {root,teamDirectory,check,create,teamSeed}=await fixture(t)
  await assert.rejects(startSyncLab(create,{teamDirectory,teamSeed}))
  const personal2=join(root,'other'),second=join(root,'second')
  const kits2=join(root,'other-kits')
  execFileSync(process.execPath,[fileURLToPath(new URL('../team/browser-kits.mjs',import.meta.url)),'--selective',kits2])
  const other=await startSyncLab({...create,directory:personal2},{teamDirectory:second,teamSeed:join(kits2,'relay.json')})
  await other.close()
  await check(second)
  await check(teamDirectory,true)
  const fresh=join(root,'nested')
  await assert.rejects(startSyncLab({...create,directory:fresh},{teamDirectory:join(fresh,'nested'),teamSeed}))
  await assert.rejects(startSyncLab({...create,directory:fresh},{teamDirectory:join(teamSeed,'..','state'),teamSeed}))
  assert(!existsSync(fresh))
})

test('Réservation interprocessus des deux ports et redémarrage sur la même origine',async()=>{
  const port=await testPort()
  const helper=new URL('./test-port.mjs',import.meta.url).href
  const child=Number(execFileSync(process.execPath,['--input-type=module','-e',
    `import {testPort} from ${JSON.stringify(helper)};console.log(await testPort())`]))
  assert(Math.abs(port-child)>=2)
  for(const candidate of [port,port+1]){
    for(let run=0;run<2;run++){
      const server=createServer().listen(candidate,'127.0.0.1')
      await once(server,'listening')
      try{
        assert.equal(server.address().port,candidate)
        const collision=createServer().listen(candidate,'127.0.0.1')
        await assert.rejects(once(collision,'listening'),{code:'EADDRINUSE'})
      }finally{await new Promise(resolve=>server.close(resolve))}
    }
  }
})

test('Collision HTTP ou fournisseur en reprise : erreur explicite puis même origine et même profil',async t=>{
  const {create:{port},resume,teamDirectory,check}=await fixture(t)
  for(const occupied of [port,port+1]){
    const blocker=createServer().listen(occupied,'127.0.0.1')
    await once(blocker,'listening')
    try{
      await assert.rejects(async()=>{
        const unexpected=await startSyncLab(resume,{teamDirectory})
        await unexpected.close()
      },{code:'EADDRINUSE',port:occupied})
      assert.equal(blocker.listening,true)
    }finally{await new Promise(resolve=>blocker.close(resolve))}
    await check(teamDirectory,true)
  }
})
