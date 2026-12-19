import test from 'node:test'
import assert from 'node:assert/strict'
import {classifyCastSource,diagnoseCastCapabilities,createRelayLease} from '../cast.js'

test('Cast : classification des sources Blob, Service Worker, loopback et réseau',()=>{
  assert.equal(classifyCastSource('blob:https://guuu.fr/1234').compatible,false)
  assert.equal(classifyCastSource('blob:https://guuu.fr/1234').kind,'blob')
  assert.equal(classifyCastSource('https://guuu.fr/portable/guuu-media/abc').compatible,false)
  assert.equal(classifyCastSource('https://guuu.fr/portable/guuu-media/abc').kind,'service-worker')
  assert.equal(classifyCastSource('http://127.0.0.1:43210/video.mp4').compatible,false)
  assert.equal(classifyCastSource('http://127.0.0.1:43210/video.mp4').kind,'loopback')
  assert.equal(classifyCastSource('http://192.168.1.42:8080/relay/media').compatible,true)
})

test('Cast : diagnostic des capacités et séparation onglet vs lecture distante native',()=>{
  const blobPlayer={currentSrc:'blob:https://guuu.fr/x',remote:{state:'disconnected',prompt:async()=>{}}}
  const d1=diagnoseCastCapabilities(blobPlayer)
  assert.equal(d1.hasRemoteApi,true)
  assert.equal(d1.canNativePrompt,false)
  assert.equal(d1.tabCastFallback,true)

  const netPlayer={currentSrc:'http://192.168.1.42:8080/m',remote:{state:'disconnected',prompt:async()=>{}}}
  const d2=diagnoseCastCapabilities(netPlayer)
  assert.equal(d2.canNativePrompt,true)
  assert.equal(d2.tabCastFallback,false)
})

test('Cast : bail de relais local E2EE exige un consentement explicite, expire et se révoque',()=>{
  assert.throws(()=>createRelayLease({mediaId:'m1',consentGiven:false}),err=>err.code==='consent-required')
  const lease=createRelayLease({mediaId:'m1',ttlMs:5000,consentGiven:true})
  assert.equal(lease.isValid(lease.token,'m1'),true)
  assert.equal(lease.isValid(lease.token,'m2'),false)
  assert.equal(lease.isValid('wrong','m1'),false)
  assert.equal(lease.isValid(lease.token,'m1',lease.expiresAt+1),false)
  lease.revoke()
  assert.equal(lease.isValid(lease.token,'m1'),false)
})
