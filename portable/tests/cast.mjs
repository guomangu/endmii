import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyCastSource,
  diagnoseCastCapabilities,
  createRelayLease,
  groupReceivers,
  volumeToPercent,
  normalizeNativeBatch,
  createNativeCastAdapter,
  createCastCoordinator
} from '../cast.js'

test('U01 : classification des sources Blob, __media/ sous plusieurs préfixes, loopback et réseau',()=>{
  assert.equal(classifyCastSource('').compatible,false)
  assert.equal(classifyCastSource('blob:https://guuu.fr/1234').compatible,false)
  assert.equal(classifyCastSource('blob:https://guuu.fr/1234').kind,'blob')
  // Real service worker path __media/ under root, /portable/, and custom prefixes
  for(const url of [
    'https://guuu.fr/__media/abc123',
    'https://guuu.fr/portable/__media/abc123',
    'https://drive.example/apps/drive/__media/tok'
  ]){
    const res=classifyCastSource(url)
    assert.equal(res.compatible,false,`URL privée ne doit pas être classée compatible : ${url}`)
    assert.equal(res.kind,'service-worker')
  }
  assert.equal(classifyCastSource('http://127.0.0.1:43210/video.mp4').compatible,false)
  assert.equal(classifyCastSource('http://localhost:43210/video.mp4').kind,'loopback')
  assert.equal(classifyCastSource('http://192.168.1.42:8080/relay/media').compatible,true)
})

test('U02 : regroupement par identité physique confirmée uniquement, homonymes conservés séparés',()=>{
  const future=Date.now()+60000
  const routes=[
    {routeId:'r-cast',protocol:'cast',label:'TV du salon',physicalId:'hw-tv-1',capabilities:{video:'yes',audio:'yes'},expiresAt:future},
    {routeId:'r-dlna',protocol:'dlna',label:'TV du salon',physicalId:'hw-tv-1',capabilities:{video:'yes',audio:'yes'},expiresAt:future},
    {routeId:'r-air',protocol:'airplay',label:'TV du salon',physicalId:'hw-tv-1',capabilities:{video:'yes',audio:'yes'},expiresAt:future},
    // Homonymous TV without shared physicalId -> MUST stay separate!
    {routeId:'r-tv2',protocol:'dlna',label:'TV du salon',capabilities:{video:'yes',audio:'yes'},expiresAt:future},
    // Audio-only speaker -> separate
    {routeId:'r-spk',protocol:'airplay',label:'Enceinte cuisine',capabilities:{video:'no',audio:'yes'},expiresAt:future}
  ]
  const grouped=groupReceivers(routes)
  assert.equal(grouped.length,3)
  const salon=grouped.find(d=>d.deviceId==='hw-tv-1')
  assert.equal(salon.routes.length,3)
  assert.deepEqual(salon.routes.map(r=>r.protocol).sort(),['airplay','cast','dlna'])
})

test('U03 : isolation des erreurs par moteur (missing, timeout, denied) et annulation des arrivées tardives',async()=>{
  const future=Date.now()+60000
  let resolveLate
  const adapter={
    async discover(proto){
      if(proto==='cast') return {status:'ok',routes:[{routeId:'c1',protocol:'cast',label:'Chromecast',capabilities:{video:'yes'},expiresAt:future}]}
      if(proto==='dlna') throw Object.assign(new Error('timeout'),{code:'timeout'})
      if(proto==='airplay') throw Object.assign(new Error('missing'),{code:'missing'})
    }
  }
  const coord=createCastCoordinator({adapter})
  const res=await coord.discover()
  assert.equal(res.receivers.length,1)
  assert.equal(res.engineStates.cast,'ok')
  assert.equal(res.engineStates.dlna,'timeout')
  assert.equal(res.engineStates.airplay,'missing')

  // Late arrival after cancelDiscovery() must be ignored
  const slowCoord=createCastCoordinator({
    adapter:{
      discover:()=>new Promise(r=>{ resolveLate=r })
    }
  })
  const p=slowCoord.discover(['cast'])
  slowCoord.cancelDiscovery()
  resolveLate({status:'ok',routes:[{routeId:'late',protocol:'cast',label:'Late',expiresAt:future}]})
  const cancelled=await p
  assert.equal(cancelled.cancelled,true)
  assert.equal(cancelled.receivers.length,0)
})

test('U04 & U05 : enceinte audio seule rejetée pour vidéo, volume non supporté rejeté, repli borné et respect du choix forcé',async()=>{
  const future=Date.now()+60000
  const attempts=[]
  const adapter={
    async start(routeId){
      attempts.push(routeId)
      if(routeId==='r-cast') throw Object.assign(new Error('unreachable'),{code:'connect-failed'})
      return {sessionId:'s-dlna'}
    },
    async control(sessionId,action,value){ return {sessionId,action,value} },
    async stop(){}
  }
  const coord=createCastCoordinator({adapter})
  const receiver={
    deviceId:'tv-1',
    label:'TV du salon',
    routes:[
      {routeId:'r-cast',protocol:'cast',capabilities:{video:'yes',audio:'yes',volume:'yes'},expiresAt:future},
      {routeId:'r-dlna',protocol:'dlna',capabilities:{video:'yes',audio:'yes',volume:'no'},expiresAt:future}
    ]
  }
  // Auto mode falls back from r-cast to r-dlna cleanly
  const sess=await coord.startSession({receiver,mediaDescriptor:{kind:'video'},mediaId:'m1',consentGiven:true})
  assert.deepEqual(attempts,['r-cast','r-dlna'])
  assert.equal(sess.route.routeId,'r-dlna')

  // Volume unsupported on r-dlna must reject before network call (U04)
  await assert.rejects(coord.control(sess.sessionId,'volume',0.5),err=>err.code==='unsupported-command')
  assert.equal(volumeToPercent(0.75),75)

  // Forced protocol must NOT fall back (U05)
  attempts.length=0
  await assert.rejects(
    coord.startSession({receiver,mediaDescriptor:{kind:'video'},mediaId:'m1',consentGiven:true,forcedProtocol:'cast'}),
    err=>err.code==='connect-failed'
  )
  assert.deepEqual(attempts,['r-cast'])

  // Audio-only speaker rejected for video (U04)
  const speaker={deviceId:'spk',label:'Enceinte',routes:[{routeId:'s1',protocol:'airplay',capabilities:{video:'no',audio:'yes'},expiresAt:future}]}
  await assert.rejects(
    coord.startSession({receiver:speaker,mediaDescriptor:{kind:'video'},mediaId:'m1',consentGiven:true}),
    err=>err.code==='no-compatible-route'
  )
})

test('U07 & U10 : bail de relais E2EE exige consentement, révoqué à l’arrêt, et diagnostic capacités',async()=>{
  assert.throws(()=>createRelayLease({mediaId:'m1',consentGiven:false}),err=>err.code==='consent-required')
  const lease=createRelayLease({mediaId:'m1',ttlMs:5000,consentGiven:true})
  assert.equal(lease.isValid(lease.token,'m1'),true)
  assert.equal(lease.isValid(lease.token,'m2'),false)
  assert.equal(lease.isValid(lease.token,'m1',lease.expiresAt+1),false)
  lease.revoke()
  assert.equal(lease.isValid(lease.token,'m1'),false)

  const swPlayer={currentSrc:'https://guuu.fr/portable/__media/abc',remote:{state:'disconnected',prompt:async()=>{}}}
  const diag=diagnoseCastCapabilities(swPlayer)
  assert.equal(diag.hasRemoteApi,true)
  assert.equal(diag.canNativePrompt,false)
  assert.equal(diag.tabCastFallback,true)
})

test('V2-03 & V2-07 : contrat Rust→JS en un seul lot natif, schéma invalide rejeté et réponse vide jamais playing',async()=>{
  const raw={
    devices:[
      {id:'a',name:'Salon',protocol:'Cast'},
      {id:'b',name:'Cuisine',protocol:'DLNA'},
      {id:'c',name:'Chambre',protocol:'AirPlay'},
      {id:'',name:'Invalide',protocol:'Cast'}
    ],
    states:{Cast:'ok',DLNA:'ok',AirPlay:'missing'}
  }
  let nativeCalls=0
  const bridge=async(op)=>{
    if(op==='discover'){ nativeCalls++; return raw }
    if(op==='capabilities') return {embedded:true,python:true}
    return true
  }
  const adapter=createNativeCastAdapter(bridge)
  const coord=createCastCoordinator({adapter})
  const res=await coord.discover()
  assert.equal(nativeCalls,1,'Une seule recherche native doit être exécutée par scanId')
  assert.equal(res.receivers.length,3)
  assert.equal(res.diagnostics.received,4)
  assert.equal(res.diagnostics.rejected,1)
  assert.equal(res.diagnostics.translated,3)
  assert.equal(res.engineStates.airplay,'missing')

  // Malformed schema must NOT return empty success
  assert.throws(()=>normalizeNativeBatch({}),err=>err.code==='contract-error')
  assert.throws(()=>normalizeNativeBatch({devices:[],states:{Cast:'invalid',DLNA:'ok',AirPlay:'ok'}}),err=>err.code==='contract-error')

  // F08 / V2-07: Empty/unconfirmed start response must NEVER declare 'playing'
  const unconfirmedCoord=createCastCoordinator({adapter:{start:async()=>undefined}})
  const sess=await unconfirmedCoord.startSession({
    receiver:{routes:[{routeId:'a',protocol:'cast',capabilities:{video:'unknown'},expiresAt:Date.now()+60000}]},
    mediaId:'test',
    consentGiven:true
  })
  assert.equal(sess.state,'command-sent')
  assert.notEqual(sess.state,'playing')
})

test('Lecture native à 5 Gio après trois heures, remplacement et révocation',async t=>{
  const calls=[],reads=[],readers=new Map()
  globalThis.guuuCastReader=(id,fn)=>fn?readers.set(id,fn):readers.delete(id)
  t.after(()=>{delete globalThis.guuuCastReader})
  let clock=Date.now()
  const offset=5*1024**3,size=offset+256*1024
  const adapter=createNativeCastAdapter(async(op,p)=>{
    calls.push([op,p])
    if(op==='start') return {state:'loading',sessionId:p.id}
  })
  const coord=createCastCoordinator({adapter,now:()=>clock})
  const options={receiver:{routes:[{routeId:'tv',protocol:'cast',expiresAt:clock+60000}]},
    mediaId:'identifiant-privé',mediaDescriptor:{kind:'video',mime:'video/mp4',size,readRange(start,length,signal){
      reads.push([start,length,signal])
      return new Uint8Array(length).fill(42)
    }},consentGiven:true}
  const [a,b]=await Promise.all([coord.startSession(options),coord.startSession(options)])
  assert.equal(a.lease.isValid(a.lease.token,options.mediaId),false)
  assert.equal(b.state,'loading')
  assert.deepEqual(calls.map(c=>c[0]),['start','stop','start'])
  assert.equal(calls[2][1].size,size)
  assert.ok(!JSON.stringify(calls).includes(options.mediaId))
  assert.deepEqual([...readers.keys()],[b.sessionId])
  assert.equal(reads.length,0)
  clock+=3*3600000
  assert.ok(b.lease.isValid(b.lease.token,options.mediaId))
  const read=readers.get(b.sessionId)
  for(const [start,length] of [[-1,1],[0,0],[0,262145],[size,1],[1.5,4]]){
    await assert.rejects(read(start,length),RangeError)
  }
  assert.equal(reads.length,0)
  const bytes=await read(offset,262144)
  assert.deepEqual(reads[0].slice(0,2),[offset,262144])
  assert.equal(bytes.length,262144)
  assert.equal(bytes.at(-1),42)
  await coord.stopSession()
  assert.equal(readers.size,0)
  assert.ok(reads[0][2].aborted)
  await assert.rejects(read(0,1),{name:'AbortError'})
  assert.equal(b.lease.isValid(b.lease.token,options.mediaId),false)
})

test('Un verrouillage pendant le démarrage empêche une session tardive',async()=>{
  let complete,entered
  const started=new Promise(resolve=>{entered=resolve})
  let stopped=false
  const coord=createCastCoordinator({adapter:{
    async start(){entered();return new Promise(resolve=>{complete=resolve})},
    async stop(){stopped=true}
  }})
  const attempt=coord.startSession({receiver:{routes:[{routeId:'tv',protocol:'cast',expiresAt:Date.now()+60000}]},
    mediaId:'item',mediaDescriptor:{kind:'video'},consentGiven:true})
  await started
  await coord.stopSession()
  complete({sessionId:'late'})
  await assert.rejects(attempt,{code:'cancelled'})
  assert.equal(stopped,true)
  assert.equal(coord.getActiveSession(),null)
})
