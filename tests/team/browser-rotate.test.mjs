import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {rotate} from './browser-rotate.mjs'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'

test('Rotation sélective hors ligne et reprise avant validation du relais',t=>{
  const root=mkdtempSync(join(tmpdir(),'selective-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state')
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const admin=read('admin-1.json'),seeds=read('relay.json')
  assert.deepEqual(seeds.filter(s=>s.selective).map(s=>s.device),['admin'])
  assert.ok(readdirSync(kits).every(name=>!name.endsWith('-2.json')))
  function withStore(create,fn){
    const state=browserState(create?{directory,create,port:18765,selective:true}:{directory,create})
    const store=openStore(state.path,state)
    try{
      if(create) for(const {selective,...row} of seeds) store.seed(row)
      state.ready()
      fn(store)
    }finally{store.close()}
  }
  const {org,space,doc,device,token}=admin
  const context={org,space,doc,device,epoch:1,generation:1}
  withStore(true,()=>{})
  assert.throws(()=>rotate(kits,directory,1))
  withStore(false,s=>s.revoke(token,{...context,target:'reader'}))
  assert.throws(()=>rotate(kits,directory,1,undefined,()=>{throw Error('avant publication')}),/avant publication/)
  const staged=readFileSync(join(kits,'.pending-2/admin-2.json'))
  assert.throws(()=>rotate(kits,directory,1,()=>{throw Error('interruption')}),/interruption/)
  const names=readdirSync(join(kits,'epoch-2')).sort()
  assert.deepEqual(names,['admin','alice','bob','commenter'].map(d=>d+'-2.json'))
  const file=join(kits,'epoch-2/admin-2.json')
  const pending=readFileSync(file)
  assert.deepEqual(staged,pending)
  const changed=JSON.parse(pending)
  changed.keys[1][1]=admin.keys[0][1]
  writeFileSync(file,JSON.stringify(changed))
  assert.throws(()=>rotate(kits,directory,1))
  withStore(false,s=>assert.equal(s.roster(token,context).blocked,true))
  writeFileSync(file,pending)
  assert.equal(rotate(kits,directory,1).epoch,2)
  assert.deepEqual(readFileSync(file),pending)
  assert.throws(()=>rotate(kits,directory,1))
  const next=read('epoch-2/admin-2.json')
  for(const name of names){
    const member=read('epoch-2/'+name)
    for(const field of ['keys','commentKeys','presenceKeys']){
      assert.deepEqual(member[field],next[field])
      assert.deepEqual(member[field][0],admin[field][0])
      assert.notEqual(member[field][0][1],member[field][1][1])
    }
  }
  for(const [i,target] of ['bob','commenter','alice'].entries()){
    const epoch=i+2
    withStore(false,s=>s.revoke(token,{...context,epoch,target}))
    assert.equal(rotate(kits,directory,epoch).epoch,epoch+1)
  }
  assert.deepEqual(readdirSync(join(kits,'epoch-5')),['admin-5.json'])
})
