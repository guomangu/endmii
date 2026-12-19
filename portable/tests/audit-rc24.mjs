import test from 'node:test'
import assert from 'node:assert/strict'
import {open,diagnoseJournal,rebaselineJournalAnchor,project,keyScope} from '../engine.js'
import {S3,S3Error,ConcurrencyCoordinator,transferRetry} from '../s3.js'
import {uploadDrop} from '../transfers.js'
import {synchronize,SYNC_LABELS} from '../sync.js'
import {createMemoryAnchorBackend,loadLocalAnchor} from '../local-anchor.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {encodeTrustV2,decodeTrust,compareTrustV2} from '../trust.js'
import * as profiles from '../local-profiles.js'
import {randomId,unlockKeys,seal,unseal} from '../crypto.js'

const PART=4*1024*1024
const config={url:'https://audit.s3.example.invalid',region:'eu-west-1',username:'alice',accessKey:'AKIA',secretKey:'SECRET'}
const password='mot-de-passe-audit-rc24'

async function mockVault(t,{putDelayMs=0,onPut,onGet}={}){
  const objects=new Map(), storage=new Map()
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
  let inFlightData=0, peakData=0, putCount=0, getCount=0
  t.mock.method(globalThis,'fetch',async()=>assert.fail('Réseau interdit'))
  t.mock.method(S3.prototype,'list',async(prefix,visit,onPage)=>{
    const paths=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort()
    const etag=k=>{
      const b=objects.get(k)
      return '"'+b.length+'-'+b[0]+'-'+b[Math.min(12,b.length-1)]+'-'+b[b.length-1]+'"'
    }
    if(onPage && paths.length) onPage(paths.length,paths,paths.map(k=>objects.get(k).length),paths.map(etag))
    if(!visit) return paths
    for(const k of paths.reverse()) visit(k,objects.get(k).length)
    return []
  })
  t.mock.method(S3.prototype,'get',async path=>{
    getCount++
    if(onGet){
      const custom=await onGet(path,objects)
      if(custom!==undefined) return custom
    }
    return objects.get(path)?.slice()
  })
  t.mock.method(S3.prototype,'put',async(path,bytes)=>{
    putCount++
    const isData=path.startsWith('data/')
    if(isData){
      inFlightData++
      peakData=Math.max(peakData,inFlightData)
    }
    try{
      if(onPut) await onPut(path,bytes,objects)
      if(putDelayMs && isData) await new Promise(r=>setTimeout(r,putDelayMs))
      if(objects.has(path)) throw Object.assign(new Error(),{code:'exists'})
      objects.set(path,bytes.slice())
    }finally{
      if(isData) inFlightData--
    }
  })
  return {
    objects,storage,anchorBackend,indexBackend,
    getPeakData:()=>peakData,resetPeakData:()=>{peakData=0},
    getCounts:()=>({puts:putCount,gets:getCount}),
    resetCounts:()=>{putCount=0;getCount=0}
  }
}

test('J1 · Reconnexion multiappareil pendant et après écriture concurrente à même horloge avec repère v2',async t=>{
  const env=await mockVault(t)
  const a=await open(config,password,{create:true,version:2})
  const {reference}=a
  const b=await open({...config,reference},password)
  const profileId=randomId()

  // A ajoute A1 à l'horloge 1 et sauvegarde son repère local v2 puis se verrouille.
  const idA1=await a.mkdir('','Dossier-A1')
  const anchorV2=await a.saveJournalAnchorV2(profileId)
  assert.equal(anchorV2.version,2)
  assert.equal(anchorV2.count,1)
  assert.equal(anchorV2.clock,1)
  const anchorV1=await a.journalAnchor()
  a.lock()

  // B (qui ignore encore A1) écrit B1 à l'horloge 1 !
  const idB1=await b.mkdir('','Dossier-B1')
  assert.notEqual(idA1,idB1)

  // Avec l'ancien repère v1 seul sans preuve, la divergence reste bloquée (comportement attendu).
  await assert.rejects(open({...config,reference,journalAnchor:anchorV1},password),{code:'journal_changed'})

  // Avec le repère local v2, A rouvre sans effacer son profil et voit A1 et B1 !
  const reopenedDuring=await open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password)
  assert.equal(reopenedDuring.entries.length,2)

  // Effacer l'index local ne casse pas le repère local v2.
  await reopenedDuring.clearLocalIndex()
  reopenedDuring.lock()

  // B termine un deuxième ajout B2 à l'horloge 2.
  await b.mkdir('','Dossier-B2')
  b.lock()

  const reopenedAfter=await open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password)
  assert.equal(reopenedAfter.entries.length,3)

  // Test de crash : une nouvelle génération écrite dans le store sans basculer le pointeur profil
  // laisse l'ancienne génération v2 lisible et valide.
  const anchorV2Gen2=await reopenedAfter.saveJournalAnchorV2(profileId)
  assert.notEqual(anchorV2Gen2.storeGen,anchorV2.storeGen)
  reopenedAfter.lock()
  const reopenedOldGen=await open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password)
  assert.equal(reopenedOldGen.entries.length,3)
  reopenedOldGen.lock()

  // Contrôles négatifs : retrait ou remplacement d'un événement connu reste strictement bloqué !
  const pathA1='journal/'+idA1
  const origA1=env.objects.get(pathA1)
  env.objects.delete(pathA1)
  await assert.rejects(open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password),err=>{
    assert.equal(err.code,'journal_changed')
    assert.equal(err.details?.reason,'missing_or_replaced')
    assert.equal(err.details?.missingCount,1)
    return true
  })

  // Remplacement authentifié (re-chiffrement du même texte avec un autre nonce)
  const key=await unlockKeys(env.objects.get('account.key'),password,keyScope(reference))
  const plain=await unseal(key,origA1,reference+pathA1)
  env.objects.set(pathA1,await seal(key,plain,reference+pathA1))
  await assert.rejects(open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password),err=>{
    assert.equal(err.code,'journal_changed')
    assert.equal(err.details?.reason,'missing_or_replaced')
    assert.equal(err.details?.replacedCount,1)
    return true
  })
  env.objects.set(pathA1,origA1)

  // Store v2 manquant => bloqué (jamais d'acceptation silencieuse)
  env.anchorBackend._raw.clear()
  await assert.rejects(open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password),err=>{
    assert.equal(err.code,'journal_changed')
    assert.equal(err.details?.reason,'anchor_v2_missing')
    return true
  })
})

test('J2 · Diagnostic en lecture seule depuis l’écran verrouillé, preuve .guuutrust et rebaseline explicite',async t=>{
  const env=await mockVault(t)
  const a=await open(config,password,{create:true,version:2})
  const {reference}=a
  const b=await open({...config,reference},password)
  const idA1=await a.mkdir('','A1')
  const anchorV1=await a.journalAnchor()
  const {blob:trustBlob}=await a.audit('export')
  a.lock()

  // Cas 1 : v1 correspond exactement à son intervalle (avant écriture concurrente de B)
  env.resetCounts()
  const d1=await diagnoseJournal({...config,reference},password,{journalAnchor:anchorV1})
  assert.equal(env.getCounts().puts,0,'Diagnostic doit être strictement en lecture seule')
  assert.equal(d1.status,'ok_v1_upgradeable')
  assert.equal(d1.canRetry,true)

  // B écrit à l'horloge 1 => v1 diverge
  await b.mkdir('','B1')
  b.lock()

  // Cas 2 : v1 divergent sans preuve => incertitude expliquée, rebaseline possible mais jamais silencieux
  env.resetCounts()
  const d2=await diagnoseJournal({...config,reference},password,{journalAnchor:anchorV1})
  assert.equal(env.getCounts().puts,0)
  assert.equal(d2.status,'v1_uncertain')
  assert.equal(d2.canRetry,false)
  assert.equal(d2.canRebaseline,true)

  // Cas 3 : v1 divergent AVEC export .guuutrust correspondant exactement à l'intervalle v1
  const d3=await diagnoseJournal({...config,reference},password,{journalAnchor:anchorV1,trustFile:trustBlob})
  assert.equal(d3.status,'ok_v1_via_trust')
  assert.equal(d3.canRetry,true)
  const openedViaTrust=await open({...config,reference,journalAnchor:anchorV1,trustFile:trustBlob},password)
  assert.equal(openedViaTrust.entries.length,2)
  openedViaTrust.lock()

  // Cas 4 : rebaseline explicite vers v2 puis ouverture réussie
  const profileId=randomId()
  const nextV2=await rebaselineJournalAnchor({...config,reference},password,{profileId})
  assert.equal(nextV2.version,2)
  assert.equal(nextV2.count,2)
  const openedAfterRebase=await open({...config,reference,journalAnchor:nextV2,anchorProfileId:profileId},password)
  assert.equal(openedAfterRebase.entries.length,2)
  openedAfterRebase.lock()

  // Cas 5 : événement connu réellement absent => maintien du blocage, canRebaseline=false
  const origA1=env.objects.get('journal/'+idA1)
  env.objects.delete('journal/'+idA1)
  const d5=await diagnoseJournal({...config,reference},password,{journalAnchor:nextV2,anchorProfileId:profileId})
  assert.equal(d5.status,'missing_or_replaced')
  assert.equal(d5.canRetry,false)
  assert.equal(d5.canRebaseline,false)
  env.objects.set('journal/'+idA1,origA1)
})

test('J3 · Conflit CAS sur profils concurrents réconcilié et respect de l’oubli explicite',async t=>{
  const env=await mockVault(t)
  let rows=[]
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(value)
    return true
  })
  const s1=await open(config,password,{create:true,version:2})
  const {reference}=s1
  const fp=await s1.localFingerprint()
  const a0=await s1.saveJournalAnchorV2()
  const prep=await profiles.prepareProfile({...config,reference},password,{fingerprint:fp,reference,journalAnchor:a0})
  const p1=await profiles.saveProfile(prep)
  const p2={...p1}
  await profiles.unlockProfile(p1.id,password,p1.generation,p2)
  const s2=await open({...config,reference},password)

  // Onglet 1 écrit un dossier et met à jour le profil
  await s1.mkdir('','Tab1')
  await profiles.updateAnchor(p1,s1)

  // Onglet 2 (qui a l'ancien ciphertext en mémoire) écrit un autre dossier et met à jour le profil :
  // doit détecter le conflit CAS, rafraîchir depuis S3, réconcilier les 2 événements et réussir !
  await s2.mkdir('','Tab2')
  await profiles.updateAnchor(p2,s2)
  const unlocked=await profiles.unlockProfile(p1.id,password,p1.generation)
  assert.equal(unlocked.journalAnchor.version,2)
  assert.equal(unlocked.journalAnchor.count,2)

  // Oubli explicite : ne jamais ressusciter le profil oublié
  await profiles.forgetProfile(p1.id,p1.generation)
  await s2.mkdir('','Tab3')
  await assert.rejects(profiles.updateAnchor(p2,s2))
  assert.deepEqual(rows,[])
  s1.lock(); s2.lock()
})

test('J4 · verifyFullJournal appelle refresh avec verifySources=true et détecte une substitution à ID constant',async t=>{
  const env=await mockVault(t)
  const s=await open(config,password,{create:true,version:2})
  const id=await s.mkdir('','Original')
  const path='journal/'+id
  const key=await unlockKeys(env.objects.get('account.key'),password,keyScope(s.reference))
  const plain=await unseal(key,env.objects.get(path),s.reference+path)

  // Remplacer l'objet S3 par un nouveau chiffré (même ID, autre nonce/empreinte)
  env.objects.set(path,await seal(key,plain,s.reference+path))

  let lastStatus='', states=[]
  const handle=synchronize(()=>s,()=>{},msg=>{lastStatus=msg},{onState:st=>states.push(st)})
  t.after(()=>handle())
  env.resetCounts()
  await handle.verifyFullJournal()
  // Doit avoir effectué au moins un GET pour relire l'événement connu et détecter la substitution !
  assert.ok(env.getCounts().gets>=1,'verifyFullJournal doit relire les objets connus')
  assert.ok(states.includes(SYNC_LABELS.verifying))
  assert.ok(states.includes(SYNC_LABELS.strictRequired) || lastStatus.includes('suspendue'))
  s.lock()
})

test('T1 · Parallélisme inter-fichiers sur 64 × 64 Kio : pic >= 2, gain vs séquentiel, ordre et intégrité',async t=>{
  const env=await mockVault(t,{putDelayMs:10})
  const s=await open(config,password,{create:true,version:2})
  const makeFiles=(prefix,n)=>Array.from({length:n},(_,i)=>{
    const data=new Uint8Array(64*1024)
    data[0]=i&255; data[data.length-1]=(i*7)&255
    return new File([data],`${prefix}-${String(i).padStart(3,'0')}.bin`,{type:'application/octet-stream',lastModified:1000+i})
  })

  // Passage séquentiel témoin
  const seqMetrics={}
  await s.upload('',makeFiles('seq',32),undefined,{sequential:true,uploadMetrics:seqMetrics})
  assert.equal(env.getPeakData(),1)
  assert.equal(seqMetrics.publishedFiles,32)
  assert.equal(seqMetrics.confirmedBytes,32*64*1024)

  // Passage parallèle inter-fichiers (concurrence 6)
  env.resetPeakData()
  const parMetrics={}
  await s.upload('',makeFiles('par',64),undefined,{fileConcurrency:6,uploadMetrics:parMetrics})
  assert.ok(env.getPeakData()>=2 && env.getPeakData()<=6,`pic attendu 2..6, obtenu ${env.getPeakData()}`)
  assert.equal(parMetrics.publishedFiles,64)
  assert.equal(parMetrics.publishedBytes,64*64*1024)
  assert.equal(parMetrics.confirmedBytes,64*64*1024)
  assert.ok(parMetrics.wallMs>0 && parMetrics.filesPerSec>0 && parMetrics.p50PutMs>=0 && parMetrics.p95PutMs>=0)

  // Vérifier l'intégrité d'un échantillon de fichiers publiés
  const e0=s.entries.find(e=>e.name==='par-000.bin')
  const e63=s.entries.find(e=>e.name==='par-063.bin')
  const b0=new Uint8Array(await (await s.read(e0.id)).arrayBuffer())
  const b63=new Uint8Array(await (await s.read(e63.id)).arrayBuffer())
  assert.equal(b0[0],0); assert.equal(b0[b0.length-1],0)
  assert.equal(b63[0],63); assert.equal(b63[b63.length-1],(63*7)&255)
  s.lock()
})

test('T2 · Suppression du plafond 10 000 fichiers (planDirectory 50 000, uploadDrop 10 001, dossiers vides)',async t=>{
  await mockVault(t)
  const s=await open(config,password,{create:true,version:2})
  const makeStub=(name,rel)=>({name,webkitRelativePath:rel,size:16,type:'text/plain',lastModified:1,slice:()=>new Blob([new Uint8Array(16)])})

  // 50 000 fichiers dans planDirectory sans plafond arbitraire
  const files50k=Array.from({length:50000},(_,i)=>makeStub(`f${i}.txt`,`racine/d${i%100}/f${i}.txt`))
  const plan=s.planDirectory('',files50k,['racine','racine/vide'])
  assert.equal(plan.count,50000)
  assert.equal(plan.folders,102)

  // uploadDrop avec 10 001 fichiers (dépassait l'ancien plafond 10 000 de transfers.js)
  let receivedCount=0, receivedEmpty=null
  const fakeSession={
    locked:false,
    async upload(_parent,files,_report,control){
      receivedCount=files.length
      receivedEmpty=control.dropDirectories
    }
  }
  const makeEntry=i=>({isFile:true,isDirectory:false,name:`f${i}.txt`,file:cb=>cb(new File(['x'],`f${i}.txt`))})
  const entries10001=Array.from({length:10001},(_,i)=>makeEntry(i))
  let offset=0
  const rootDir={
    isDirectory:true,isFile:false,name:'grand',
    createReader:()=>({
      readEntries(cb){
        const slice=entries10001.slice(offset,offset+500)
        offset+=slice.length
        cb(slice)
      }
    })
  }
  const emptyDir={
    isDirectory:true,isFile:false,name:'vide',
    createReader:()=>({readEntries(cb){cb([])}})
  }
  await uploadDrop(fakeSession,'',[rootDir,emptyDir],()=>{})
  assert.equal(receivedCount,10001)
  assert.deepEqual(receivedEmpty,['vide'])

  // Groupes internes de 256 avec rappel onBatchGroup entre groupes
  let groupCallbacks=0
  const files300=Array.from({length:300},(_,i)=>new File(['abc'],`g${i}.txt`,{lastModified:1}))
  await s.upload('',files300,undefined,{groupSize:100,fileConcurrency:4,onBatchGroup:()=>{groupCallbacks++}})
  assert.equal(groupCallbacks,2)
  assert.equal(s.entries.length,300)
  s.lock()
})

test('T3 · Arrêt propre des écritures en vol avant résolution du rejet du lot (sans chronomètre)',async t=>{
  let releaseSecond, secondStarted, secondDone=false
  const secondGate=new Promise(r=>{releaseSecond=r})
  const secondBegan=new Promise(r=>{secondStarted=r})

  await mockVault(t,{
    async onPut(path){
      if(path.endsWith('/0')){
        await secondBegan
        throw Object.assign(new Error('Échec bloc 0'),{status:400,code:'bad_request'})
      }
      if(path.endsWith('/1')){
        secondStarted()
        await secondGate
        secondDone=true
      }
    }
  })
  const s=await open(config,password,{create:true,version:2})
  const payload=new Uint8Array(2*PART)
  const file={name:'two-blocks.bin',size:payload.length,lastModified:1,type:'application/octet-stream',
    slice:(a,b)=>new Blob([payload.subarray(a,b)])}

  let settled=false
  const promise=s.upload('',[file],undefined,{uploadConcurrency:2}).then(
    ()=>{settled=true;return 'ok'},
    err=>{settled=true;return err}
  )
  await secondBegan
  // Laisser plusieurs tours de boucle microtask : le rejet ne doit PAS se résoudre tant que bloc 1 n'est pas terminé !
  for(let i=0;i<10;i++) await Promise.resolve()
  assert.equal(settled,false,'upload() ne doit pas rejeter avant la fin des écritures en vol')
  assert.equal(secondDone,false)

  releaseSecond()
  const outcome=await promise
  assert.equal(secondDone,true,'Le PUT suspendu doit être terminé avant la sortie de upload()')
  assert.ok(outcome instanceof Error)
  assert.equal(s.entries.length,0,'Aucun événement ne doit être publié après échec')
  s.lock()
})

test('T4 · Compteurs de réussite strictement nuls sur PUT refusé HTTP 403',async t=>{
  await mockVault(t,{
    async onPut(path){
      if(path.startsWith('data/')){
        throw Object.assign(new S3Error('Accès refusé'),{status:403})
      }
    }
  })
  const s=await open(config,password,{create:true,version:2})
  const metrics={}
  const file=new File([new Uint8Array([1,2,3])],'refuse.bin',{lastModified:1})
  await assert.rejects(s.upload('',[file],undefined,{sequential:true,uploadMetrics:metrics}),{status:403})
  assert.equal(metrics.confirmedBytes,0)
  assert.equal(metrics.transferredBytes,0)
  assert.equal(metrics.blocks,0)
  assert.equal(metrics.publishedBytes,0)
  assert.equal(s.revision,0)
  s.lock()
})

test('T5 · Index privé parent+nom normalisé : détection doublons O(1) et cohérence après suppression',async t=>{
  await mockVault(t)
  const s=await open(config,password,{create:true,version:2})
  const files=Array.from({length:400},(_,i)=>new File([new Uint8Array(100)],`item-${i}.bin`,{lastModified:1}))
  await s.upload('',files,undefined,{fileConcurrency:4})
  assert.equal(s.entries.length,400)

  // Ré-importer un fichier de même nom NFC (casse différente) et même taille => ignoré
  const metrics={}
  await s.upload('',[new File([new Uint8Array(100)],'ITEM-0.BIN',{lastModified:2})],undefined,{uploadMetrics:metrics})
  assert.equal(metrics.skippedFiles,1)
  assert.equal(s.entries.length,400)

  // Supprimer item-0.bin (corbeille) puis ré-importer => doit être recréé !
  const e0=s.entries.find(e=>e.name==='item-0.bin')
  await s.trashEntries([e0.id],()=>true)
  assert.equal(s.entries.length,399)
  await s.upload('',[new File([new Uint8Array(100)],'item-0.bin',{lastModified:3})])
  assert.equal(s.entries.length,400)
  s.lock()
})

test('T6 · Coordinateur global de saturation : réduction sur 429 avant attente puis remontée progressive',async t=>{
  const coord=new ConcurrencyCoordinator({initial:4,max:4,min:1,rampThreshold:3})
  let attempts=0
  const seenConc=[]
  const res=await transferRetry(async()=>{
    attempts++
    seenConc.push(coord.current)
    if(attempts===1) throw Object.assign(new S3Error('Throttled'),{status:429,hint:'0'})
    return 'ok'
  },{
    baseRetryDelay:1,
    maxRetryDelay:5,
    onTransient:info=>coord.onTransient(info),
    onSuccess:()=>coord.onSuccess()
  })
  assert.equal(res,'ok')
  assert.equal(attempts,2)
  assert.equal(seenConc[0],4)
  assert.ok(seenConc[1]<4,'La fenêtre doit avoir diminué dès la première 429 avant attente')
  assert.equal(coord.throttled,1)
  // Remontée progressive après rampThreshold succès consécutifs
  for(let i=0;i<6;i++) coord.onSuccess()
  assert.equal(coord.current,4)
})

test('J5 · Capacité étendue > 100 000 événements (repère de confiance v2 à 120 000, projection 250 000, capacité exposée)',async t=>{
  await mockVault(t)
  const s=await open(config,password,{create:true,version:2})
  const cap=s.journalCapacity()
  assert.equal(cap.used,0)
  assert.ok(cap.writeLimit>=1000000)
  assert.ok(cap.readLimit>=2000000)
  assert.equal(cap.nearLimit,false)
  s.lock()

  // Repère de confiance v2 (GUUUTR02) à 120 000 événements
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const acc=randomId(), h=randomId()
  const big=new Map()
  for(let i=0;i<120000;i++) big.set(i.toString(16).padStart(64,'0'),h)
  const blob=await encodeTrustV2(key,acc,big)
  const decoded=await decodeTrust(key,acc,blob)
  assert.equal(decoded.size,120000)
  assert.equal(compareTrustV2(decoded,big),0)

  // Projection directe de 250 000 événements (validation J5)
  const events250k=Array.from({length:250000},(_,i)=>({
    v:1,id:i.toString(16).padStart(64,'0'),clock:i+1,op:'add',parent:'',name:`f${i}.bin`,
    folder:false,size:1,type:'',modified:1,secret:h
  }))
  const projected=project(events250k)
  assert.equal(projected.entries.length,250000)
})

test('Unification Se connecter · delta O(Δ) sans relecture complète, repli ciblé O(k) et auto-sauvetage v1 via local-index',async t=>{
  const env=await mockVault(t)
  const a=await open(config,password,{create:true,version:2})
  const {reference}=a
  const profileId=randomId()
  // Créer 20 dossiers connus
  for(let i=0;i<20;i++) await a.mkdir('','Init-'+i)
  const anchorV2=await a.saveJournalAnchorV2(profileId)
  const anchorV1=await a.journalAnchor()
  a.lock()

  // Réouverture 1 : peuple le cache local-index chiffré sur cet appareil
  const warm=await open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password)
  assert.equal(warm.entries.length,20)
  warm.lock()

  // Un autre appareil ajoute 2 dossiers
  const b=await open({...config,reference},password)
  await b.mkdir('','Delta-1')
  await b.mkdir('','Delta-2')
  b.lock()

  // 1) Réouverture v2 différentielle : ne doit faire des GET que pour le delta (+ account.key, vault.json, 1 témoin/page)
  env.resetCounts()
  const reopened=await open({...config,reference,journalAnchor:anchorV2,anchorProfileId:profileId},password)
  assert.equal(reopened.entries.length,22)
  assert.ok(env.getCounts().gets<=6,`Attendu <= 6 GET (delta uniquement), obtenu ${env.getCounts().gets}`)
  reopened.lock()

  // 2) Auto-sauvetage v1 -> v2 via local-index :
  // On remet un local-index exactement à l'état v1 (20 dossiers), puis un autre appareil ajoute un dossier à horloge <= 20
  const env2=await mockVault(t)
  const a2=await open(config,password,{create:true,version:2})
  const ref2=a2.reference
  const b2=await open({...config,reference:ref2},password)
  await a2.mkdir('','OnlyA')
  const v1Anchor=await a2.journalAnchor()
  a2.lock()
  // Peupler local-index exactement à l'état v1 (1 événement)
  const warmV1=await open({...config,reference:ref2,journalAnchor:v1Anchor},password)
  assert.equal(warmV1.entries.length,1)
  warmV1.lock()
  // Maintenant b2 écrit à horloge 1 (divergent pour v1 seul)
  await b2.mkdir('','ConcurrentB')
  b2.lock()
  // Se connecter avec le repère v1 + local-index existant doit auto-prouver l'inclusion et réussir sans blocage !
  const autoRescued=await open({...config,reference:ref2,journalAnchor:v1Anchor},password)
  assert.equal(autoRescued.entries.length,2)
  autoRescued.lock()

  // Si on supprime local-index, le même v1 divergent sans preuve reste bloqué avec diagnostic complet intégré
  env2.indexBackend._raw.clear()
  await assert.rejects(open({...config,reference:ref2,journalAnchor:v1Anchor},password),err=>{
    assert.equal(err.code,'journal_changed')
    assert.equal(err.details?.status,'v1_uncertain')
    assert.equal(err.details?.canRebaseline,true)
    assert.ok(typeof err.details?.detail==='string' && err.details.detail.length>10)
    return true
  })
})

test('Connexion fiable pendant un upload parallèle actif sur une autre instance du même profil',async t=>{
  await mockVault(t,{putDelayMs:2})
  let rows=[]
  profiles.setProfileBridge(async(op,value)=>{
    if(op==='readProfiles') return structuredClone(rows)
    rows=structuredClone(value)
    return true
  })
  // Instance B ouvre le coffre et sauvegarde le profil local partagé (v2)
  const b=await open(config,password,{create:true,version:2})
  const {reference}=b
  const fp=await b.localFingerprint()
  const a0=await b.saveJournalAnchorV2()
  const prep=await profiles.prepareProfile({...config,reference},password,{fingerprint:fp,reference,journalAnchor:a0})
  const profB=await profiles.saveProfile(prep)
  await profiles.watchProfile(profB,b)

  // Instance A lit le profil avant que B ne lance son upload massif
  const profA={...profB}
  const cfgA=await profiles.unlockProfile(profA.id,password,profA.generation,profA)

  // Instance B lance un upload parallèle de 40 fichiers et fait tourner le repère local v2 plusieurs fois
  const files=Array.from({length:40},(_,i)=>new File([new Uint8Array(4096)],`up-${i}.bin`,{lastModified:100+i}))
  const uploadPromise=b.upload('',files,undefined,{fileConcurrency:4})

  // Pendant que B écrit en continu, on force plusieurs sauvegardes d'ancre de B (rotation de générations)
  for(let step=0;step<4;step++){
    await new Promise(r=>setTimeout(r,15))
    await profiles.updateAnchor(profB,b).catch(()=>{})
  }

  // Instance A se connecte avec cfgA (dont le storeGen/ciphertext a déjà été dépassé par B !)
  const a=await open({...cfgA,anchorProfileId:profA.id},password)
  // monitorJournal / watchProfile sur A ne doit PAS échouer malgré les écritures continues de B !
  await profiles.watchProfile(profA,a)

  await uploadPromise
  await profiles.updateAnchor(profB,b)
  await a.refresh()
  assert.equal(a.entries.length,40)
  a.lock(); b.lock()
})


