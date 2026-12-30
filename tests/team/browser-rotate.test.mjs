import {signAcceptance} from './signatures.mjs'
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

test('Annuaire configurable, remise après adhésion tardive et rotation suivante',t=>{
  const root=mkdtempSync(join(tmpdir(),'members-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),directory=join(root,'state'),config=join(root,'members.json')
  const setup=rows=>{
    writeFileSync(config,JSON.stringify(rows))
    execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),
      '--selective',kits,'--members',config],{stdio:'ignore'})
  }
  const member={subject:'Lou',role:'editor'}
  for(const invalid of [[],[member,member],[{...member,role:'admin'}],Array(9).fill(member)])
    assert.throws(()=>setup(invalid))
  setup([member,{subject:'Camille',role:'reader'}])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const admin=read('admin-1.json'),seeds=read('relay.json')
  assert.equal(admin.authors.length,7)
  assert.deepEqual(seeds[0].members,admin.members)
  assert.ok(seeds.slice(1).every(row=>!row.members))
  const [first,other]=admin.members
  const guest=read(first.device+'-identity.json')
  assert.equal(guest.keys,undefined)
  assert.ok(!readdirSync(kits).some(file=>file.startsWith('g_') && file.endsWith('-1.json')))
  const {org,space,doc,device,token}=admin
  const ctx={org,space,doc,device,epoch:1,generation:1}
  function withStore(create,fn){
    const state=browserState(create?{directory,create,port:18765,selective:true,members:admin.members}:{directory,create})
    const store=openStore(state.path,state)
    try{
      if(create) for(const {selective,members,...row} of seeds) store.seed(row)
      state.ready()
      fn(store)
    }finally{store.close()}
  }
  const issue=target=>rotate(kits,directory,ctx.epoch,undefined,undefined,target)
  withStore(true,s=>s.revoke(token,{...ctx,target:'reader'}))
  assert.equal(rotate(kits,directory,1).epoch,2)
  ctx.epoch=2
  assert.throws(()=>issue(first.device))
  withStore(false,s=>{
    const inviteId='a'.repeat(64)
    const {subject,role,publicKey}=first
    s.invite(token,{...ctx,subject,role,publicKey,target:first.device,inviteId})
    const body={...ctx,device:first.device,subject,inviteId}
    s.accept(guest.token,{...body,proof:signAcceptance(body,guest.token,guest.privateKey)})
  })
  issue(first.device)
  assert.throws(()=>issue(other.device))
  assert.throws(()=>issue(first.device))
  const kit=read(first.device+'-2.json')
  assert.equal(kit.token,guest.token)
  assert.equal(kit.privateKey,guest.privateKey)
  assert.equal(kit.role,'editor')
  assert.deepEqual(kit.keys,read('epoch-2/admin-2.json').keys)
  withStore(false,s=>s.revoke(token,{...ctx,target:'bob'}))
  assert.equal(rotate(kits,directory,2).epoch,3)
  assert.deepEqual(read('epoch-3/'+first.device+'-3.json').keys.slice(0,2),kit.keys)
})
