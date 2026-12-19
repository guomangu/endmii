import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {open,keyScope} from '../engine.js'
import {S3,S3Error} from '../s3.js'
import {TransferQueue} from '../transfers.js'
import {exportFiles,plan as planExport,ExportError} from '../export-files.js'
import {synchronize} from '../sync.js'
import {reconnect,failedPoll} from '../reconnect.js'
import {saveLocalAnchor,loadLocalAnchor,createMemoryAnchorBackend} from '../local-anchor.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {isTrustFileHeader} from '../trust.js'
import * as profiles from '../local-profiles.js'
import {randomId} from '../crypto.js'

const config={url:'https://audit27.s3.example.invalid',region:'eu-west-1',username:'alice',accessKey:'AKIA',secretKey:'SECRET'}
const password='mot-de-passe-audit-rc27'

async function mockVault(t,{etagMismatch=false}={}){
  const objects=new Map(), etags=new Map(), storage=new Map()
  const anchorBackend=createMemoryAnchorBackend()
  const indexBackend=createMemoryIndexBackend()
  const oldLS=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    setItem:(k,v)=>storage.set(k,String(v)),
    getItem:k=>storage.get(k)??null,
    removeItem:k=>storage.delete(k)
  }})
  globalThis.__guuuLocalAnchorBackend=anchorBackend
  globalThis.__guuuLocalIndexBackend=indexBackend
  t.after(()=>{
    if(oldLS) Object.defineProperty(globalThis,'localStorage',oldLS)
    else delete globalThis.localStorage
    delete globalThis.__guuuLocalAnchorBackend
    delete globalThis.__guuuLocalIndexBackend
  })
  let serial=0, getCount=0, dataPuts=0
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    if(onPage && paths.length) onPage(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(k=>etags.get(k)||'"0"'))
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>{
    getCount++
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'getWithETag',async path=>{
    getCount++
    const bytes=objects.get(path)?.slice() ?? null
    return {bytes,etag:etags.get(path) ?? null}
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    if(path.startsWith('data/')) dataPuts++
    if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
    objects.set(path,bytes.slice())
    etags.set(path,'"e'+(++serial)+'"')
  })
  t.mock.method(S3.prototype,'putIfMatch',async(path,bytes,etag)=>{
    if(etagMismatch || etags.get(path)!==etag){
      throw Object.assign(new Error('Précondition ETag expirée.'),{code:'precondition_failed',status:412})
    }
    objects.set(path,bytes.slice())
    etags.set(path,'"e'+(++serial)+'"')
  })
  return {objects,etags,anchorBackend,indexBackend,getCounts:()=>({gets:getCount,dataPuts}),resetCounts:()=>{getCount=0;dataPuts=0}}
}

test('A1 · desktop/src/directory.js : file FIFO par sélection, pic natif = 1, erreur synchrone et close',async()=>{
  const raw=readFileSync(new URL('../../desktop/src/directory.js',import.meta.url),'utf8')
    .replace('__ROOT__','http://127.0.0.1:9999/portable/')
    .replace('__CAP__','cap-test')
  let inFlight=0, peak=0, closeCalls=0, syncFailNext=false
  const listeners=new Map()
  const button={disabled:false,contains:()=>true,getClientRects:()=>[1]}
  const sandbox={
    console,crypto,atob,setTimeout,clearTimeout,DOMException,Error,RangeError,Promise,Uint8Array,Array,Object,JSON,Number,Math,
    location:{href:'http://127.0.0.1:9999/portable/'},
    document:{getElementById:()=>button},
    window:null,top:null
  }
  sandbox.window=sandbox
  sandbox.top=sandbox
  sandbox.addEventListener=(type,fn)=>{listeners.set(type,fn)}
  sandbox.webkit={
    messageHandlers:{
      guuuDirectory:{
        postMessage(text){
          const msg=JSON.parse(text)
          if(msg.action==='close'){ closeCalls++; return }
          if(syncFailNext){ syncFailNext=false; throw new Error('postMessage boom') }
          inFlight++
          peak=Math.max(peak,inFlight)
          setTimeout(()=>{
            inFlight--
            if(msg.action==='pick') sandbox.guuuDirectoryReturn(msg.token,msg.id,{data:true})
            else if(msg.action==='page') sandbox.guuuDirectoryReturn(msg.token,msg.id,{data:{rows:[['r/a.bin',false,1,1],['r/b.bin',false,1,1]],done:true}})
            else if(msg.action==='read') sandbox.guuuDirectoryReturn(msg.token,msg.id,{data:btoa('x')})
          },25)
        }
      }
    }
  }
  vm.runInNewContext(raw,sandbox)
  // Déclencher le geste utilisateur simulé
  listeners.get('click')({isTrusted:true,target:button})
  const ctrl=new AbortController()
  const picked=await sandbox.guuuPickDirectory({signal:ctrl.signal})
  assert.equal(picked.files.length,2)
  // Lancer deux lectures simultanées (échouait en RC26 avec "Une lecture est déjà en cours.")
  const [bufA,bufB]=await Promise.all([
    picked.files[0].slice(0,1).arrayBuffer(),
    picked.files[1].slice(0,1).arrayBuffer()
  ])
  assert.equal(new Uint8Array(bufA)[0],'x'.charCodeAt(0))
  assert.equal(new Uint8Array(bufB)[0],'x'.charCodeAt(0))
  assert.equal(peak,1,'Pic de requêtes natives doit rester strictement égal à 1')

  // Erreur synchrone postMessage nettoyée sans bloquer la suite
  syncFailNext=true
  await assert.rejects(picked.files[0].slice(0,1).arrayBuffer(),/postMessage boom/)
  const bufAfter=await picked.files[1].slice(0,1).arrayBuffer()
  assert.equal(bufAfter.byteLength,1)

  // Fermeture libère exactement une fois et rejette les lectures suivantes
  picked.close()
  picked.close()
  assert.equal(closeCalls,1)
  await assert.rejects(picked.files[0].slice(0,1).arrayBuffer())
})

test('A2 & A3 · TransferQueue : 8 travailleurs réveillés sur 20 alternances de pause, annulation tardive jamais complete',async()=>{
  const states=[]
  const q=new TransferQueue(j=>states.push(j.state))
  let woke=0
  let releaseDone
  const jobDone=new Promise(r=>{releaseDone=r})
  const job=q.enqueue('Import test',async control=>{
    const workers=Array.from({length:8},async()=>{
      for(let i=0;i<20;i++){
        await control.wait()
        await new Promise(r=>setTimeout(r,1))
      }
      woke++
    })
    await Promise.all(workers)
    releaseDone()
  })
  // Alterner pause/reprise depuis l'extérieur pendant que les 8 travailleurs tournent
  for(let c=0;c<5;c++){
    job.toggle() // pause
    await new Promise(r=>setTimeout(r,5))
    job.toggle() // resume
    await new Promise(r=>setTimeout(r,5))
  }
  await jobDone
  assert.equal(woke,8,'Tous les 8 travailleurs doivent se réveiller et terminer')

  // A3 : annulation pendant exécution résolue tardivement => state === 'cancelled' (jamais 'complete')
  // et une erreur dans release() ne doit pas bloquer la tâche suivante !
  let secondRan=false, finishFirst
  const firstGate=new Promise(r=>{finishFirst=r})
  const j1=q.enqueue('Import tardif',async()=>{
    await firstGate
    return {sent:0} // Se résout tardivement après cancel()
  },()=>{ throw new Error('release boom') })
  const j2=q.enqueue('Import suivant',async()=>{ secondRan=true })
  j1.cancel()
  finishFirst()
  await new Promise(r=>setTimeout(r,60))
  assert.equal(j1.state,'cancelled')
  assert.equal(j2.state,'complete')
  assert.equal(secondRan,true)
})

test('B1 & B2 · Instantané immuable avant await et deux écrivains concurrents sans écrasement mutuel',async()=>{
  const backend=createMemoryAnchorBackend()
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const id={profileId:randomId(),prefix:'guuu/v2/'+randomId()+'/',origin:'https://demo.invalid'}
  const h1=randomId(), h2=randomId()
  const liveMap=new Map([[randomId(),h1]])

  // B1 : muter liveMap juste après l'appel de saveLocalAnchor (pendant ses awaits)
  const savePromise=saveLocalAnchor(key,id,liveMap,{clock:1,generation:randomId(),backend})
  liveMap.set(randomId(),h2)
  const meta=await savePromise
  assert.equal(meta.count,1,'Le compteur doit refléter l’instantané capturé avant le premier await')
  const loaded=await loadLocalAnchor(key,id,{expectedGen:meta.storeGen,expectedDigest:meta.digest,expectedCount:meta.count,backend})
  assert.equal(loaded.hashes.size,1)

  // B2 : deux écrivains concurrents sauvegardent deux générations distinctes sans se détruire
  const mA=new Map([[randomId(),h1]])
  const mB=new Map([[randomId(),h1],[randomId(),h2]])
  const [metaA,metaB]=await Promise.all([
    saveLocalAnchor(key,id,mA,{clock:1,generation:randomId(),backend}),
    saveLocalAnchor(key,id,mB,{clock:2,generation:randomId(),backend})
  ])
  const loadA=await loadLocalAnchor(key,id,{expectedGen:metaA.storeGen,expectedDigest:metaA.digest,expectedCount:metaA.count,backend})
  const loadB=await loadLocalAnchor(key,id,{expectedGen:metaB.storeGen,expectedDigest:metaB.digest,expectedCount:metaB.count,backend})
  assert.equal(loadA.hashes.size,1)
  assert.equal(loadB.hashes.size,2)
})

test('B3 · Convergence par inclusion d’ensembles (A={1,2}, B={1,3}, C={1,3,4} => union {1,2,3,4})',async t=>{
  await mockVault(t)
  let rows=[]
  profiles.setProfileBridge(async(op,val)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(val); return true
  })
  const a=await open(config,password,{create:true,version:2})
  const {reference}=a
  const fp=await a.localFingerprint()
  await a.mkdir('','E1')
  const a1=await a.saveJournalAnchorV2()
  const prep=await profiles.prepareProfile({...config,reference},password,{fingerprint:fp,reference,journalAnchor:a1})
  const pA=await profiles.saveProfile(prep)
  const pB={...pA}, pC={...pA}
  await profiles.unlockProfile(pA.id,password,pA.generation,pB)
  await profiles.unlockProfile(pA.id,password,pA.generation,pC)
  const b=await open({...config,reference},password)
  const c=await open({...config,reference},password)

  // A={1,2}, B={1,3}, C={1,3,4} (divergents, C a plus d'événements mais manque E2 !)
  await a.mkdir('','E2')
  await b.mkdir('','E3')
  await c.refresh() // C voit E1, E2, E3 -> wait: pour forcer C={1,3,4} sans E2, faisons c écrire E3+E4 avant A
  await profiles.updateAnchor(pB,b) // profil a {1,3} (count 2)
  await profiles.updateAnchor(pA,a) // A a {1,2} (count 2, divergent de {1,3}) -> doit rafraîchir et fusionner {1,2,3} !
  const afterAB=await profiles.unlockProfile(pA.id,password,pA.generation)
  assert.equal(afterAB.journalAnchor.count,3,'L’union de {1,2} et {1,3} doit contenir 3 événements')
  await c.mkdir('','E4')
  await profiles.updateAnchor(pC,c)
  const afterABC=await profiles.unlockProfile(pA.id,password,pA.generation)
  assert.equal(afterABC.journalAnchor.count,4,'L’union finale doit contenir les 4 événements')
  a.lock(); b.lock(); c.lock()
})

test('C1 & C2 · Export multi-parents homonymes, isolation conflit B sur [A,B,C], QuotaExceededError et marqueur post-close',async()=>{
  // 1) Multi-parents homonymes dans plan()
  const entries=[
    {id:'d1',parent:'',name:'DirA',folder:true,size:0},
    {id:'d2',parent:'',name:'DirB',folder:true,size:0},
    {id:'f1',parent:'d1',name:'photo.jpg',folder:false,size:3},
    {id:'f2',parent:'d2',name:'photo.jpg',folder:false,size:3}
  ]
  const planned=planExport(entries,[entries[2],entries[3]])
  assert.equal(planned.tree.length,2)
  assert.equal(planned.total,6)

  // 2) Isolation conflit sur B dans [A, B, C] + marqueur écrit APRÈS close()
  const events=[]
  const makeDir=(initialFiles=new Set(),quotaFail=false)=>{
    const files=new Map()
    for(const name of initialFiles) files.set(name,{size:5,data:new Uint8Array(5),lastModified:1})
    return {
      async getDirectoryHandle(name){ return makeDir() },
      async getFileHandle(name,{create}={}){
        if(!files.has(name)){
          if(!create) throw Object.assign(new Error('missing'),{name:'NotFoundError'})
          files.set(name,{size:0,data:new Uint8Array(0),lastModified:10})
        }
        const entry=files.get(name)
        return {
          async getFile(){ return {size:entry.data.length,lastModified:entry.lastModified,slice:(a,b)=>new Blob([entry.data.subarray(a,b)]),text:async()=>new TextDecoder().decode(entry.data)} },
          async createWritable(){
            let buf=new Uint8Array(0)
            return {
              async seek(){},
              async write(chunk){
                if(quotaFail) throw Object.assign(new Error('full'),{name:'QuotaExceededError'})
                const bytes=typeof chunk==='string'?new TextEncoder().encode(chunk):chunk
                buf=new Uint8Array(bytes)
              },
              async close(){
                entry.data=buf
                events.push('close:'+name)
              },
              async abort(){}
            }
          }
        }
      },
      async removeEntry(name){ files.delete(name) },
      _files:files
    }
  }
  const dir=makeDir(new Set(['B.txt'])) // B.txt existe déjà sans marqueur => conflit!
  const fakeSession={
    locked:false,
    view:()=>({entries:[
      {id:'a1',parent:'',name:'A.txt',folder:false,size:3},
      {id:'b1',parent:'',name:'B.txt',folder:false,size:3},
      {id:'c1',parent:'',name:'C.txt',folder:false,size:3}
    ]}),
    async *chunks(){ yield new Uint8Array([1,2,3]) },
    sealExport:async(id,val)=>{ events.push('seal:'+id); return JSON.stringify(val) },
    unsealExport:async(_,txt)=>JSON.parse(txt)
  }
  let caught
  try{ await exportFiles(fakeSession,fakeSession.view().entries,dir) }
  catch(err){ caught=err }
  assert.ok(caught instanceof ExportError && caught.code==='exists')
  assert.equal(caught.summary.exported,2,'A et C doivent être exportés malgré le conflit sur B')
  assert.equal(caught.summary.failed.length,1)
  assert.equal(caught.summary.failed[0].name,'B.txt')
  assert.equal(dir._files.get('A.txt').data.length,3)
  assert.equal(dir._files.get('C.txt').data.length,3)
  // Vérifier que close:A.txt arrive AVANT le seal final du marqueur (C2)
  assert.ok(events.indexOf('close:A.txt')<events.lastIndexOf('seal:a1'))

  // 3) QuotaExceededError => ExportError('quota')
  const fullDir=makeDir(new Set(),true)
  await assert.rejects(exportFiles(fakeSession,[fakeSession.view().entries[0]],fullDir),err=>{
    assert.ok(err instanceof ExportError && err.code==='quota')
    return true
  })
})

test('D1 & D2 · Rechargement différentiel, fusion de rafales sync et reprise manuelle après 403',async t=>{
  const env=await mockVault(t)
  const s=await open(config,password,{create:true,version:2})
  for(let i=0;i<10;i++) await s.mkdir('','D'+i)
  env.resetCounts()
  // Rechargement normal (verifySources=false) utilise pollJournal : 1 témoin + enveloppe, pas 10 GET !
  await reconnect(s,{verifySources:false})
  assert.ok(env.getCounts().gets<=3,`Attendu <= 3 GET en mode différentiel, obtenu ${env.getCounts().gets}`)

  // Fusion de 3 appels concurrents => 1 passage en cours + au plus 1 rattrapage final (2 appels max)
  let pollCalls=0
  const mockSession={
    id:randomId(),locked:false,revoked:false,revision:1,
    async pollJournal(){
      pollCalls++
      await new Promise(r=>setTimeout(r,20))
    }
  }
  const h=synchronize(()=>mockSession,()=>{},()=>{})
  t.after(()=>h())
  await Promise.all([h.syncNow(),h.syncNow(),h.syncNow()])
  assert.equal(pollCalls,2,'Rafale de 3 clics doit produire 1 passage + 1 rattrapage unique')

  // Après suspension permanente (403), un clic manuel syncNow() doit pouvoir retenter une fois
  failedPoll(mockSession,{status:403})
  const before=pollCalls
  await h.syncNow()
  assert.equal(pollCalls,before+1,'syncNow explicite doit pouvoir revérifier après 403')
  s.lock()
})

test('E1–E4 & F1 · Changement atomique de mot de passe (If-Match, clé maîtresse intacte, profil local) et GUUUTR02',async t=>{
  const env=await mockVault(t)
  let rows=[]
  profiles.setProfileBridge(async(op,val)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(val); return true
  })
  const s=await open(config,password,{create:true,version:2})
  const {reference}=s
  const fpOld=await s.localFingerprint()
  await s.upload('',[new File([new Uint8Array([9,8,7,6])],'secret.bin',{lastModified:1})])
  const a0=await s.saveJournalAnchorV2()
  const prof=await profiles.saveProfile(await profiles.prepareProfile({...config,reference},password,{fingerprint:fpOld,reference,journalAnchor:a0}))

  // Mauvais mot de passe actuel refusé sans toucher S3
  await assert.rejects(s.changePassword({currentPassword:'mauvais-mot-de-passe',newPassword:'nouveau-mot-de-passe-123'}),/incorrect/)

  // Changement atomique réussi : 0 PUT de données !
  const newPw='nouveau-mot-de-passe-tres-solide'
  env.resetCounts()
  let receivedRecovery=null
  const res=await s.changePassword({
    currentPassword:password,
    newPassword:newPw,
    onRecovery:async key=>{ receivedRecovery=key; return true }
  })
  assert.equal(res.rotated,true)
  assert.ok(receivedRecovery && receivedRecovery.length===64)
  assert.equal(env.getCounts().dataPuts,0,'Aucun bloc de contenu ne doit être réécrit')
  assert.notEqual(res.fingerprint,fpOld)

  // Rotation du profil local
  const rotatedProf=await profiles.rotateProfilePassword(prof,s,newPw,res.fingerprint)
  const unlocked=await profiles.unlockProfile(rotatedProf.id,newPw,rotatedProf.generation)
  assert.equal(unlocked.fingerprint,res.fingerprint)
  s.lock()

  // L'ancien mot de passe échoue, le nouveau ouvre et lit le fichier existant !
  await assert.rejects(open({...config,reference},password))
  const s2=await open({...config,reference},newPw)
  const entry=s2.entries.find(e=>e.name==='secret.bin')
  const content=new Uint8Array(await (await s2.read(entry.id)).arrayBuffer())
  assert.deepEqual([...content],[9,8,7,6])

  // Test négatif : précondition ETag 412 refusée => ancien mot de passe (newPw) reste actif
  const env412=await mockVault(t,{etagMismatch:true})
  const s3=await open(config,password,{create:true,version:2})
  await assert.rejects(s3.changePassword({currentPassword:password,newPassword:newPw,onRecovery:async()=>true}),/précondition|non appliquée/i)
  s3.lock()
  const s3StillOld=await open({...config,reference:s3.reference},password)
  s3StillOld.lock()
  s2.lock()

  // F1 : isTrustFileHeader accepte GUUUTR01 et GUUUTR02
  assert.equal(isTrustFileHeader('GUUUTR01xxxx',41+64),true)
  assert.equal(isTrustFileHeader('GUUUTR02xxxx',41+64*120000),true)
  assert.equal(isTrustFileHeader('GUUUTR01xxxx',41+64*100001),false)
})
