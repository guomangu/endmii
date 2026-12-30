import {readFlow,writeFlow} from './trust-lock.mjs'
import {signAcceptance,signMessage} from './signatures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdtempSync,renameSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {rotate,withTrustLock} from './browser-rotate.mjs'
import {browserState} from './browser-state.mjs'
import {openStore} from './store.mjs'
import {backup} from './browser-backup.mjs'
import {DatabaseSync} from 'node:sqlite'

function fixture(t,mode='save'){
  const root=mkdtempSync(join(tmpdir(),'backup-team-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const kits=join(root,'kits'),source=join(root,'source'),archive=join(root,'archive'),dest=join(root,'restored')
  execFileSync(process.execPath,[fileURLToPath(new URL('./browser-kits.mjs',import.meta.url)),'--selective',kits])
  const read=name=>JSON.parse(readFileSync(join(kits,name),'utf8'))
  const admin=read('admin-1.json'),guest=read('guest-identity.json')
  const {org,space,doc,device,token}=admin
  const ctx={org,space,doc,device,epoch:1,generation:1}
  const witness=join(kits,'.backup-current.json')
  const manifest=join(archive,'manifest.json'),image=join(archive,'archive.sqlite')
  function run(directory,fn,create=false){
    const state=browserState(create?{directory,create,port:18765,selective:true}:{directory,create})
    const store=openStore(state.path,state)
    try{
      if(create)for(const {selective,...seed} of read('relay.json'))store.seed(seed)
      state.ready()
      fn(store)
    }finally{store.close()}
  }
  const inviteId='c'.repeat(64),{subject,publicKey}=guest
  run(source,s=>s.invite(token,{...ctx,subject,publicKey,target:'guest',role:'commenter',inviteId}),true)
  const body={...ctx,device:'guest',subject,inviteId}
  const accept=s=>s.accept(guest.token,{...body,proof:signAcceptance(body,guest.token,guest.privateKey)})
  const original=readFileSync(join(source,'team.sqlite'))
  backup(mode,kits,source,archive)
  if(mode==='save')assert(readFileSync(join(source,'team.sqlite')).equals(original))
  else isolated(source)
  assert(readFileSync(witness).equals(readFileSync(manifest)))
  const restore=()=>backup('restore',kits,archive,dest)
  const activate=()=>backup('activate',kits,dest)
  return {root,kits,admin,archive,source,dest,witness,manifest,image,restore,activate,run,accept,ctx,token}
}

function isolated(directory){
  const db=new DatabaseSync(join(directory,'team.sqlite'),{readOnly:true})
  try{
    assert(db.prepare('SELECT 1 FROM quarantine WHERE active=1').get())
    assert.equal(db.prepare('SELECT 1 FROM invitations WHERE active=1').get(),undefined)
  }finally{db.close()}
}

test('Sauvegarde opaque non activable, invitations invalidées uniquement dans la copie',t=>{
  const {kits,admin,archive,source,dest,manifest,image,restore,activate,run,accept,ctx,token}=fixture(t)
  const bytes=readFileSync(image)
  assert.deepEqual(readdirSync(archive).sort(),['archive.sqlite','manifest.json'])
  const secrets=[token,'PRIVATE KEY',...[...admin.keys,...admin.commentKeys,...admin.presenceKeys].map(([,key])=>key)]
  for(const file of [bytes,readFileSync(manifest)])for(const secret of secrets)assert(!file.includes(secret))
  assert.throws(()=>backup('save',kits,source,archive))
  assert.throws(()=>backup('restore',kits,archive,source))
  restore()
  isolated(dest)
  assert.throws(restore)
  const duplicate=dest+'-other'
  backup('restore',kits,archive,duplicate)
  assert.throws(activate)
  isolated(dest)
  assert.throws(()=>backup('activate',kits,duplicate))
  isolated(duplicate)
  run(source,accept)
  assert(readFileSync(image).equals(bytes))
})

test('Témoin absent, falsifié, remplacé ou expiré et restauration historique',t=>{
  const {kits,archive,dest,witness,restore,activate}=fixture(t,'transfer')
  const bytes=readFileSync(witness)
  restore()
  rmSync(witness)
  assert.throws(activate)
  writeFileSync(witness,JSON.stringify({...JSON.parse(bytes),id:'0'.repeat(64)}),{mode:0o600})
  assert.throws(activate)
  writeFileSync(witness,readFileSync(join(fixture(t,'transfer').archive,'manifest.json')))
  assert.throws(activate)
  isolated(dest)
  writeFileSync(witness,bytes)
  const later=Date.now()+86400001
  t.mock.method(Date,'now',()=>later)
  assert.throws(activate)
  isolated(dest)
  const old=dest+'-historical'
  backup('restore',kits,archive,old)
  isolated(old)
})

test('Refus des bases et manifestes altérés',t=>{
  const {manifest,image,dest,restore,activate}=fixture(t,'transfer')
  for(const path of [manifest,image]){
    const bytes=readFileSync(path)
    const damaged=Buffer.from(bytes)
    damaged[damaged.length-2]^=1
    writeFileSync(path,damaged)
    assert.throws(restore)
    writeFileSync(path,bytes)
  }
  restore()
  const path=join(dest,'team.sqlite'),bytes=readFileSync(path)
  bytes[0]^=1
  writeFileSync(path,bytes)
  assert.throws(activate)
})

test('Les reçus de rotation interdisent de réactiver une ancienne paire archive et témoin',t=>{
  const {kits,archive,dest,witness,restore,activate,run,ctx,token}=fixture(t,'transfer')
  const origin=join(kits,'.backup-origin.json')
  const bytes=readFileSync(witness),proof=readFileSync(origin)
  restore()
  activate()
  run(dest,s=>s.revoke(token,{...ctx,target:'bob'}))
  rotate(kits,dest,1)
  // Even rolling back both valid, independent transfer receipts cannot
  // authorize a previous epoch while the newer rotation receipt exists.
  writeFileSync(witness,bytes,{mode:0o600})
  writeFileSync(origin,proof,{mode:0o600})
  const obsolete=dest+'-old'
  backup('restore',kits,archive,obsolete)
  isolated(obsolete)
  assert.throws(()=>backup('activate',kits,obsolete))
  isolated(obsolete)
})

test('Sauvegarde standard sans source vérifiable, maintien en quarantaine',t=>{
  const {source,dest,restore,activate}=fixture(t)
  renameSync(source,source+'-offline')
  restore()
  assert.throws(activate)
  isolated(dest)
})

test('Retrait sur la source sans rotation, ancienne copie bloquée',t=>{
  const {source,dest,restore,activate,run,token,ctx}=fixture(t)
  restore()
  run(source,s=>{
    s.revoke(token,{...ctx,target:'bob'})
    assert.equal(s.roster(token,ctx).blocked,true)
  })
  assert.throws(activate)
  isolated(dest)
})

test('Une publication ultérieure invalide une copie même sans changement de droits',t=>{
  const {admin,source,dest,restore,activate,run,token,ctx}=fixture(t)
  restore()
  const body={...ctx,channel:'text',operation:'d'.repeat(64),v:1,cipher:Buffer.alloc(48,7).toString('base64')}
  run(source,s=>{
    const result=s.append(token,{...body,signature:signMessage(body,admin.privateKey)})
    assert.equal(result.seq,1)
    assert.equal(s.roster(token,ctx).blocked,false)
  })
  assert.throws(activate)
  isolated(dest)
})

test('Transfert planifié, gel durable du relais puis activation sans la source',t=>{
  const {kits,source,dest,archive,activate,run,token,ctx,accept}=fixture(t)
  const transfer=archive+'-transfer'
  backup('transfer',kits,source,transfer)
  isolated(source)
  const offline=source+'-offline'
  renameSync(source,offline)
  backup('restore',kits,transfer,dest)
  isolated(dest)
  const duplicate=dest+'-other'
  backup('restore',kits,transfer,duplicate)
  activate()
  assert.throws(()=>backup('activate',kits,duplicate))
  isolated(duplicate)
  run(dest,s=>{
    assert.equal(s.roster(token,ctx).blocked,false)
    assert.throws(()=>accept(s),{status:403})
  })
  isolated(offline)
})

test('Exclusion entre sauvegarde, transfert, remise de kit et rotation',t=>{
  const {kits,source,archive}=fixture(t)
  withTrustLock(kits,()=>{
    for(const mode of ['save','transfer']) assert.throws(()=>backup(mode,kits,source,archive+'-new'),{code:'EEXIST'})
    assert.throws(()=>rotate(kits,source,1),{code:'EEXIST'})
    assert.throws(()=>rotate(kits,source,1,undefined,undefined,'guest'),{code:'EEXIST'})
  })
  backup('save',kits,source,archive+'-new')
  assert.throws(()=>backup('save',kits,source,join(kits,'nested')))
  assert.throws(()=>backup('restore',kits,archive,join(archive,'nested')))
})

const interrupt=expected=>phase=>{
  assert.equal(phase,expected)
  throw Error('Arrêt après validation '+phase)
}

test('Reprise du gel uniquement sur la source et l’archive réservées',t=>{
  const {kits,source,archive,dest,activate}=fixture(t)
  const handoff=archive+'-transfer'
  assert.throws(()=>backup('resume-transfer',kits,source,archive))
  assert.throws(()=>backup('transfer',kits,source,handoff,interrupt('frozen')),/Arrêt après validation frozen/)
  isolated(source)
  backup('restore',kits,handoff,dest)
  assert.throws(activate)
  isolated(dest)
  assert(!readdirSync(kits).includes('.backup-origin.json'))
  for(const path of [source,handoff])cpSync(path,path+'-copy',{recursive:true})
  assert.throws(()=>backup('resume-transfer',kits,source+'-copy',handoff))
  assert.throws(()=>backup('resume-transfer',kits,source,handoff+'-copy'))
  assert.throws(()=>backup('resume-transfer',kits,source,archive))
  assert.throws(()=>backup('save',kits,source,archive+'-new'))
  backup('resume-transfer',kits,source,handoff)
  const receipt=join(kits,'.backup-origin.json')
  const bytes=readFileSync(receipt)
  backup('resume-transfer',kits,source,handoff)
  assert(readFileSync(receipt).equals(bytes))
  rmSync(receipt)
  assert.throws(activate)
  isolated(dest)
  assert.throws(()=>backup('resume-transfer',kits,source,handoff))
})

test('Réservation exclusive après activation interrompue, refus du remplacement et reprise idempotente',t=>{
  const {kits,archive,dest,restore,run,token,ctx}=fixture(t,'transfer')
  restore()
  const other=dest+'-other'
  backup('restore',kits,archive,other)
  assert.throws(()=>backup('activate',kits,dest,undefined,interrupt('active')),/Arrêt après validation active/)
  const resume=()=>backup('resume-activate',kits,dest)
  assert.throws(()=>backup('activate',kits,other))
  assert.throws(()=>backup('resume-activate',kits,other))
  isolated(other)
  const target=join(dest,'team.sqlite'),original=dest+'-original.sqlite'
  renameSync(target,original)
  cpSync(original,target)
  assert.throws(resume)
  rmSync(target)
  renameSync(original,target)
  resume()
  assert(!readdirSync(kits).some(name=>['.backup-current.json','.backup-origin.json'].includes(name)))
  resume()
  run(dest,s=>assert.equal(s.roster(token,ctx).blocked,false))
  assert.throws(()=>backup('resume-activate',kits,other))
  isolated(other)
})

test('Journal signé altéré et verrou historique conservé sans déblocage automatique',t=>{
  const {kits,source,archive,dest,restore,activate}=fixture(t,'transfer')
  restore()
  const legacy=join(kits,'.backup-lock')
  const content='Verrou historique de test'
  writeFileSync(legacy,content,{mode:0o600})
  assert.throws(activate,{code:'EEXIST'})
  assert.throws(()=>backup('resume-transfer',kits,source,archive),{code:'EEXIST'})
  assert.equal(readFileSync(legacy,'utf8'),content)
  isolated(dest)
  rmSync(legacy)
  withTrustLock(kits,()=>{
    const flow=readFlow(kits)
    // Modifier uniquement la signature, tous les autres contrôles restent satisfaits.
    const signature=Buffer.from(flow.signature,'base64')
    signature[0]^=1
    writeFlow(kits,{...flow,signature:signature.toString('base64')})
  })
  assert.throws(activate)
  assert.throws(()=>backup('resume-transfer',kits,source,archive))
  isolated(dest)
})
