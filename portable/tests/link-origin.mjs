import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateOrigin,setLinkOrigin,resetLinkOrigin,linkOriginPersistent,linkOrigin,incomingOrigin} from '../link-origin.js'

test('Choix HTTPS relu, stockage refusé et absence de redirection implicite',t=>{
  const location=Object.getOwnPropertyDescriptor(globalThis,'location')
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const site='https://web.example.org',first='https://liens.example.org',second='https://autre.example.org'
  let value=null,blocked=false
  const mock={getItem:()=>value,setItem:(_,v)=>{if(!blocked)value=v},removeItem:()=>{if(!blocked)value=null}}
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:site}})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:mock})
  t.after(()=>{
    blocked=false
    resetLinkOrigin()
    for(const [name,descriptor] of [['location',location],['localStorage',storage]]){
      if(descriptor) Object.defineProperty(globalThis,name,descriptor)
      else delete globalThis[name]
    }
  })
  setLinkOrigin(first.toUpperCase()+'/')
  assert.equal(linkOriginPersistent(),true)
  assert.equal(linkOrigin(),first)
  assert.equal(incomingOrigin(),site)
  value='http://invalid.local'
  assert.throws(linkOrigin)
  value=first
  blocked=true
  setLinkOrigin(second)
  assert.equal(linkOriginPersistent(),false)
  assert.equal(linkOrigin(),second)
  resetLinkOrigin()
  assert.equal(linkOriginPersistent(),false)
  assert.equal(linkOrigin(),site)
  assert.equal(incomingOrigin({origin:first,confirmed:true}),first)
  for(const unsafe of [site+'/s/',site+':443',site+'?redirect',site+'#secret','https://127.0.0.1','https://user@liens.example.org'])
    assert.throws(()=>validateOrigin(unsafe))
})

test('Le site statique propose le relais officiel sans réécrire les liens entrants',async t=>{
  const {newLinkRoute,creationOrigin}=await import('../link-origin.js?static-test')
  const original=Object.getOwnPropertyDescriptor(globalThis,'location')
  const stored=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const chosen='https://guuv.fr',origin='https://guuu.fr'
  let reads=0
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:chosen}})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem(){reads++;return null}}})
  t.after(()=>{
    for(const [name,descriptor] of [['location',original],['localStorage',stored]]){
      if(descriptor) Object.defineProperty(globalThis,name,descriptor)
      else delete globalThis[name]
    }
  })
  const route=newLinkRoute()
  assert.deepEqual(route,{chosen,origin,requiresConsent:true})
  assert.ok(Object.isFrozen(route))
  assert.equal(creationOrigin(route.origin),origin)
  assert.equal(reads,1)
  assert.equal(incomingOrigin(),chosen)
  assert.throws(()=>creationOrigin())
  assert.throws(()=>creationOrigin(null))
  for(const custom of [origin,'https://private.guuv.fr','https://guuv.fr.example.org']){
    assert.deepEqual(newLinkRoute(custom),{chosen:custom,origin:custom,requiresConsent:false})
  }
})
