import test from 'node:test'
import assert from 'node:assert/strict'
import {S3} from '../s3.js'
import {open} from '../engine.js'
import {createMemoryIndexBackend,loadLocalIndex,inspectLocalIndex,clearLocalIndex} from '../local-index.js'
import {reopenWithFastPath,publishManifestConditional,SYNC_STATUS} from '../fast-reopen.js'

async function genKey(){
  return crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt'])
}

function makeRemote(count=50){
  const events=new Map()
  for(let i=0;i<count;i++){
    const id=String(i).padStart(64,'0')
    events.set(id,{id,op:'add',parent:i<5?'':String(i%5).padStart(64,'0'),name:'file-'+i+'.mkv',folder:i<5,size:4*1024**3})
  }
  return events
}

const idA={profileId:'prof-a',prefix:'guuu/v2/aaa/',origin:'https://bucket.example.invalid',rightsContext:'uniform'}
const idB={profileId:'prof-b',prefix:'guuu/v2/bbb/',origin:'https://bucket.example.invalid',rightsContext:'uniform'}

test('IDX-01 & IDX-02 : premier démarrage sans index puis réouverture à zéro GET historique',async()=>{
  const key=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(100)
  const manifest={generation:1,digest:'d1',ref:'head-1'}

  // IDX-01: First start without local index -> full rebuild + writes encrypted local index
  const first=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(first.mode,'rebuild')
  assert.equal(first.stats.historicalGets,100)
  assert.equal(first.events.size,100)
  // Verify encrypted at rest (no plaintext file names in raw backend)
  const rawEntries=[...backend._raw.values()]
  assert.equal(rawEntries.length,1)
  assert.ok(!JSON.stringify(rawEntries).includes('file-0.mkv'))

  // IDX-02: Reopen unchanged -> 0 historical GETs, identical tree & projectionHash
  const second=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async()=>{ throw new Error('Aucun GET individuel historique autorisé sur cache-hit') }
  })
  assert.equal(second.mode,'cache-hit')
  assert.equal(second.stats.historicalGets,0)
  assert.equal(second.stats.deltaGets,0)
  assert.equal(second.stats.fromCache,100)
  assert.equal(second.projectionHash,first.projectionHash)
  assert.equal(second.status,SYNC_STATUS.UP_TO_DATE)
})

test('IDX-03 & IDX-04 : 8 ajouts dispersés et même compteur après suppression + ajout',async()=>{
  const key=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(50)
  let gen=1
  const first=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:gen,digest:'d'+gen}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })

  // IDX-03: 8 scattered additions from another device
  for(let j=0;j<8;j++){
    const id=('a'+String(j)).padStart(64,'0')
    remote.set(id,{id,op:'add',parent:'',name:'phone-'+j+'.jpg',folder:false,size:1024})
  }
  gen=2
  const delta=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:gen,digest:'d'+gen}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(delta.mode,'delta')
  assert.equal(delta.stats.historicalGets,0)
  assert.equal(delta.stats.deltaGets,8)
  assert.equal(delta.events.size,58)

  // IDX-04: Same count after 1 delete + 1 add -> must be detected!
  const firstId=[...remote.keys()][0]
  remote.delete(firstId)
  const newId=('f').padStart(64,'0')
  remote.set(newId,{id:newId,op:'add',parent:'',name:'replacement.mkv',folder:false,size:2048})
  gen=3
  const sameCount=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,anchor:delta.anchor,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:gen,digest:'d'+gen}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(sameCount.mode,'delta')
  assert.equal(sameCount.stats.deltaGets,1)
  assert.equal(sameCount.events.size,58)
  assert.equal(sameCount.events.has(firstId),false)
  assert.equal(sameCount.events.has(newId),true)
})

test('IDX-05 : client ancien écrivant hors manifeste détecté par inventaire paginé',async()=>{
  const key=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(20)
  const manifest={generation:1,digest:'d1'}
  const first=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,rightsUniform:true,allWritersCompatible:false,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  // Legacy client writes directly to journal/ without bumping manifest generation
  const legacyId=('e').padStart(64,'0')
  remote.set(legacyId,{id:legacyId,op:'add',parent:'',name:'legacy.txt',folder:false,size:10})
  const next=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:false,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(next.mode,'delta')
  assert.equal(next.stats.deltaGets,1)
  assert.equal(next.events.has(legacyId),true)
})

test('IDX-06 : deux écrivains concurrents, fusion par ID sans écrasement ni doublon',async()=>{
  let state={generation:42,etag:'e42',events:[['id-1',{name:'a'}]]}
  let conflictOnce=true
  const res=await publishManifestConditional({
    readManifest:async()=>state,
    writeManifestConditional:async(candidate,expectedEtag)=>{
      if(conflictOnce){
        conflictOnce=false
        // Simulate phone winning generation 43 concurrently
        state={generation:43,etag:'e43',events:[['id-1',{name:'a'}],['id-phone',{name:'from-phone'}]]}
        return {ok:false,code:'conflict'}
      }
      assert.equal(expectedEtag,'e43')
      state={generation:candidate.generation,etag:'e'+candidate.generation,events:candidate.events}
      return {ok:true}
    },
    localEvents:new Map([['id-pc',{name:'from-pc'}],['id-1',{name:'duplicate-ignored'}]])
  })
  assert.equal(res.attempts,2)
  assert.equal(res.generation,44)
  assert.equal(res.merged.size,3)
  assert.ok(res.merged.has('id-phone'))
  assert.ok(res.merged.has('id-pc'))
})

test('IDX-07, IDX-08 & IDX-13 : corruption locale, quota saturé et nettoyage sans perte du repère',async()=>{
  const key=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(10)
  const manifest={generation:5,digest:'d5'}
  const first=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  // IDX-08: Corrupt local ciphertext
  for(const [k,v] of backend._raw.entries()){
    v.active.cipher[0]^=0xff
    backend._raw.set(k,v)
  }
  const loaded=await loadLocalIndex(key,idA,backend)
  assert.equal(loaded.corrupted,true)
  // Reopen reconstructs cleanly from healthy S3 source while preserving anchor
  const recovered=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>manifest,
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(recovered.mode,'rebuild')
  assert.equal(recovered.events.size,10)
  assert.equal(recovered.anchor.generation,5)

  // Quota error on persist must not cancel the session
  let persistError=null
  const failingBackend={
    get:backend.get,
    del:backend.del,
    async set(){ throw new Error('QuotaExceededError') }
  }
  const quotaRun=await reopenWithFastPath({
    masterKey:key,identity:idA,backend:failingBackend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:6,digest:'d6'}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id),
    onPersistError:err=>{ persistError=err }
  })
  assert.equal(quotaRun.events.size,10)
  assert.ok(persistError)

  // IDX-13: Clearing local index leaves anchor and remote intact
  await clearLocalIndex(idA,backend)
  assert.equal(await inspectLocalIndex(idA,backend),null)
  assert.equal(remote.size,10)
  assert.equal(first.anchor.generation,5)
})

test('IDX-09 : refus 403 sur enveloppe ou recul de génération bloque la publication',async()=>{
  const key=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(5)
  const first=await reopenWithFastPath({
    masterKey:key,identity:idA,backend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:10,digest:'d10'}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })

  // 403 denial must block cache reopen
  await assert.rejects(
    reopenWithFastPath({
      masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:true,
      fetchEnvelope:async()=>({status:403,denied:true}),
      fetchRemoteManifest:async()=>({generation:10,digest:'d10'}),
      listRemoteIds:async()=>[...remote.keys()],
      fetchEvent:async id=>remote.get(id)
    }),
    err=>err.code==='denied'
  )

  // Rollback to older generation (9 < 10) must block publication
  await assert.rejects(
    reopenWithFastPath({
      masterKey:key,identity:idA,backend,anchor:first.anchor,rightsUniform:true,allWritersCompatible:true,
      fetchEnvelope:async()=>({ok:true}),
      fetchRemoteManifest:async()=>({generation:9,digest:'d9'}),
      listRemoteIds:async()=>[...remote.keys()],
      fetchEvent:async id=>remote.get(id)
    }),
    err=>err.code==='integrity-blocked'
  )
})

test('IDX-11 & IDX-14 : isolation des profils/invités et droits par objet en mode strict',async()=>{
  const keyA=await genKey(), keyB=await genKey()
  const backend=createMemoryIndexBackend()
  const remote=makeRemote(10)
  await reopenWithFastPath({
    masterKey:keyA,identity:idA,backend,rightsUniform:true,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:1,digest:'d1'}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  // Profile B cannot read Profile A's local index
  assert.equal(await loadLocalIndex(keyB,idB,backend),null)
  // Guest session is excluded from local index
  assert.equal(await loadLocalIndex(keyA,{...idA,guest:true},backend),null)

  // IDX-14: Non-uniform rights forces strict mode even if local cache exists
  const strictRes=await reopenWithFastPath({
    masterKey:keyA,identity:idA,backend,rightsUniform:false,allWritersCompatible:true,
    fetchEnvelope:async()=>({ok:true}),
    fetchRemoteManifest:async()=>({generation:1,digest:'d1'}),
    listRemoteIds:async()=>[...remote.keys()],
    fetchEvent:async id=>remote.get(id)
  })
  assert.equal(strictRes.mode,'strict')
  assert.equal(strictRes.stats.historicalGets,10)
  assert.equal(strictRes.status,SYNC_STATUS.STRICT_REQUIRED)
})

test('Audit 05 (T01/T02/T03/T05/T08) : open() réel avec clé non extractible, guuuLocalState persistant et validation ETag',async t=>{
  const config={url:'https://bucket.example.invalid',region:'eu-west-1',username:'alice',accessKey:'AKIA',secretKey:'SECRET'}
  const password='mot-de-passe-long-12'
  const objects=new Map(), tags=new Map(), nativeDb=new Map(), nativeOps=[]
  const prevBridge=globalThis.guuuLocalState
  globalThis.guuuLocalState=async(op,k,v)=>{
    nativeOps.push(op)
    if(op==='set'){ nativeDb.set(k,v); return true }
    if(op==='remove'){ nativeDb.delete(k); return true }
    return nativeDb.get(k) ?? null
  }
  t.after(()=>{ globalThis.guuuLocalState=prevBridge })

  let journalGets=0
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(onPage && paths.length){
      onPage(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>tags.get(k)||'"v1"'))
    }
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>{
    if(path.startsWith('journal/')) journalGets++
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    objects.set(path,bytes.slice())
    tags.set(path,'"v1-'+bytes.length+'"')
  })

  // Create vault and add 10 folders (real non-extractable key!)
  const created=await open(config,password,{create:true})
  for(let i=0;i<10;i++) await created.mkdir('','Dossier-'+i)
  const anchor=await created.journalAnchor()
  created.lock()

  // First open (no progress callback -> A11): reads 10 events, writes encrypted index to guuuLocalState (A01/A05/A09)
  journalGets=0
  const m1={gets:0,peak:0,bytes:0,pages:0}
  const s1=await open(config,password,{metrics:m1,journalAnchor:anchor})
  assert.equal(s1.entries.length,10)
  assert.equal(journalGets,10)
  assert.equal(s1.localIndexStatus.saved,true)
  assert.equal(nativeDb.size,1,'Index chiffré doit être persisté dans guuuLocalState')
  assert.ok(nativeOps.includes('set'))
  s1.lock()

  // Second open (unchanged): reuses 9/10 events locally (1 witness GET per page -> A04)
  journalGets=0
  const s2=await open(config,password,{journalAnchor:anchor})
  assert.equal(s2.entries.length,10)
  assert.equal(s2.localIndexStatus.localReused,9)
  assert.equal(journalGets,1,'Seul le témoin de page doit faire un GET S3')
  assert.equal(s2.localIndexStatus.state,'reused')

  // Clear local index via unified Session.clearLocalIndex() (A10)
  await s2.clearLocalIndex()
  assert.equal(nativeDb.size,0)
  s2.lock()
})
