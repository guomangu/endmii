import test from 'node:test'
import assert from 'node:assert/strict'
import {createAutoLoginManager} from '../auto-login.js'

function memStorage(){
  const m=new Map()
  return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}
}

const profA={id:'a'.repeat(64),validated:true,generation:'g1'}
const profB={id:'b'.repeat(64),validated:true,generation:'g1'}
const unvalidated={id:'c'.repeat(64),validated:false,importedUnvalidated:true,generation:'g1'}

test('Connexion automatique : désactivée par défaut, refusée sur profil non validé',async()=>{
  const mgr=createAutoLoginManager(memStorage())
  assert.equal(mgr.isEnabledFor(profA),false)
  assert.throws(()=>mgr.enable(unvalidated))
  const res=await mgr.attemptStartup({
    profile:profA,
    readSecret:async()=>{ throw new Error('ne doit pas être appelé') },
    unlock:async()=>{}
  })
  assert.equal(res.attempted,false)
  assert.equal(res.reason,'no-consent')
})

test('Connexion automatique : réussit sur profil désigné, ignore lien entrant, mauvais compte et retour arrière',async()=>{
  const mgr=createAutoLoginManager(memStorage())
  mgr.enable(profA)
  assert.equal(mgr.isEnabledFor(profA),true)
  assert.equal(mgr.isEnabledFor(profB),false)

  // External link / pairing takes priority
  const ext=await mgr.attemptStartup({profile:profA,hasExternalRequest:true,readSecret:async()=>'pw',unlock:async()=>{}})
  assert.equal(ext.attempted,false)
  assert.equal(ext.reason,'external-request')

  // Wrong profile
  const wrong=await mgr.attemptStartup({profile:profB,readSecret:async()=>'pw',unlock:async()=>{}})
  assert.equal(wrong.attempted,false)
  assert.equal(wrong.reason,'profile-mismatch')

  // Back navigation
  const back=await mgr.attemptStartup({profile:profA,isBackNavigation:true,readSecret:async()=>'pw',unlock:async()=>{}})
  assert.equal(back.attempted,false)
  assert.equal(back.reason,'back-navigation')

  // Valid startup
  let unlockedWith=null
  const ok=await mgr.attemptStartup({
    profile:profA,
    readSecret:async()=>'mot-de-passe-valide-123',
    unlock:async(p,s)=>{ unlockedWith=[p.id,s] }
  })
  assert.equal(ok.attempted,true)
  assert.equal(ok.unlocked,true)
  assert.deepEqual(unlockedWith,[profA.id,'mot-de-passe-valide-123'])
})

test('Connexion automatique : verrouillage, échec et révocation suspendent toute nouvelle tentative',async()=>{
  const mgr=createAutoLoginManager(memStorage())
  mgr.enable(profA)

  // Explicit lock suspends auto-login
  mgr.markLocked()
  const locked=await mgr.attemptStartup({profile:profA,readSecret:async()=>'pw',unlock:async()=>{}})
  assert.equal(locked.attempted,false)
  assert.equal(locked.reason,'suspended')

  // Failure suspends further attempts
  mgr.enable(profA)
  const fail=await mgr.attemptStartup({
    profile:profA,
    readSecret:async()=>'mauvais-mdp',
    unlock:async()=>{ throw Object.assign(new Error('bad'),{code:'bad-password'}) }
  })
  assert.equal(fail.attempted,true)
  assert.equal(fail.unlocked,false)
  const retryBlocked=await mgr.attemptStartup({profile:profA,readSecret:async()=>'pw',unlock:async()=>{}})
  assert.equal(retryBlocked.attempted,false)
  assert.equal(retryBlocked.reason,'suspended')

  // Revocation clears consent and invokes native secret deletion
  let nativeDeleted=false
  await mgr.revoke(async()=>{ nativeDeleted=true })
  assert.equal(nativeDeleted,true)
  assert.equal(mgr.isEnabledFor(profA),false)
})

test('F – generation, origine et tentative unique',async()=>{
  const storage=memStorage(), profile={...profA,generation:'g1'}
  const manager=createAutoLoginManager(storage,'https://a')
  manager.enable(profile)
  assert.equal(manager.isEnabledFor({...profile,generation:'g2'}),false)
  assert.equal(createAutoLoginManager(storage,'https://b').isEnabledFor(profile),false)
  const opts={profile,readSecret:async()=>'pw',unlock:async()=>{}}
  assert.equal((await manager.attemptStartup(opts)).unlocked,true)
  assert.equal((await manager.attemptStartup(opts)).attempted,false)
})
test('G – suspension durable, réponse tardive et réactivation',async()=>{
  const storage=memStorage(), profile={...profA,generation:'g1'}
  for(let i=0;i<3;i++){
    const manager=createAutoLoginManager(storage)
    manager.enable(profile)
    let opened=false
    const pending=manager.attemptStartup({profile,readSecret:async()=>'pw',unlock:()=>{opened=true}})
    createAutoLoginManager(storage).markLocked()
    await pending
    assert.equal(opened,false)
    assert.equal(createAutoLoginManager(storage).isEnabledFor(profile),false)
  }
})
