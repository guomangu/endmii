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
