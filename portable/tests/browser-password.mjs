import {test} from 'node:test'
import assert from 'node:assert/strict'
import {browserPasswordAvailable,browserPasswordId,readBrowserPassword,saveBrowserPassword} from '../browser-password.js'

const profile={id:'a'.repeat(64),generation:'b'.repeat(64),username:'private-login',secretKey:'private-key'}
const password='synthetic local password'
function fixture(t){
  const window={}
  window.top=window
  const calls=[]
  class PasswordCredential{
    constructor(fields){Object.assign(this,fields,{type:'password'})}
  }
  const credentials={
    async get(options){calls.push(options);return credentials.selected},
    async store(value){calls.push(value);credentials.selected=value}
  }
  const location=new URL('https://drive.example.org/portable/')
  for(const [key,value] of Object.entries({window,isSecureContext:true,location,navigator:{credentials},PasswordCredential})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  return {calls,credentials}
}

test('identifiant aléatoire du profil, demande explicite et correspondance stricte',async t=>{
  const {calls,credentials}=fixture(t)
  assert.ok(browserPasswordAvailable())
  assert.equal(calls.length,0)
  assert.equal(await saveBrowserPassword(profile,password),undefined)
  assert.equal(calls.length,1)
  assert.deepEqual({...calls[0]},{type:'password',id:'GUUU-'+profile.id,name:'GUUU-aaaaaaaa',password})
  assert.equal(await readBrowserPassword(profile),password)
  assert.deepEqual(calls[1],{password:true,mediation:'required'})
  for(const entry of [null,{...calls[0],type:'public-key'},{...calls[0],id:'GUUU-'+profile.generation},
    {...calls[0],password:''},{...calls[0],password:password+'\udfff'}]){
    credentials.selected=entry
    await assert.rejects(readBrowserPassword(profile),{code:entry?'mismatch':'cancelled'})
  }
})

test('aucune demande dans un cadre, hors HTTPS, sous Android ou sans API',async t=>{
  const {calls}=fixture(t)
  for(const alter of [
    ()=>{window.top={}},()=>{window.top=window;location.protocol='http:'},
    ()=>{location.protocol='https:';location.hostname='appassets.androidplatform.net'},
    ()=>{location.hostname='drive.example.org';globalThis.isSecureContext=false},
    ()=>{globalThis.isSecureContext=true;globalThis.PasswordCredential=undefined}
  ]){
    alter()
    assert.equal(browserPasswordAvailable(),false)
    await assert.rejects(saveBrowserPassword(profile,password))
    await assert.rejects(readBrowserPassword(profile),{code:'unavailable'})
  }
  assert.equal(calls.length,0)
})

test('refus, profil invalide et messages du gestionnaire sans divulgation',async t=>{
  const {credentials,calls}=fixture(t)
  assert.throws(()=>browserPasswordId({id:profile.username}))
  await assert.rejects(saveBrowserPassword({},password))
  for(const value of [null,'short','x'.repeat(4097)]) await assert.rejects(saveBrowserPassword(profile,value))
  assert.equal(calls.length,0)
  credentials.store=credentials.get=async()=>{throw Error(password)}
  for(const pending of [saveBrowserPassword(profile,password),readBrowserPassword(profile)]){
    await assert.rejects(pending,error=>!error.message.includes(password))
  }
})
