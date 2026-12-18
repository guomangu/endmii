import {test} from 'node:test'
import {setLinkOrigin as selectFixtureRelay} from '../link-origin.js'
// Historical relay exercises opt in explicitly, even without a web location.
test.beforeEach(()=>{selectFixtureRelay('https://guuu.fr')})
import assert from 'node:assert/strict'
import {createAccessLink,openAccessLink,LinkError} from '../links.js'
import {sendPairing,receivePairing} from '../pairing.js'
import {createKeys,randomId,sha256} from '../crypto.js'
import {encodeKit} from '../account-codec.js'
import {encodeInvitation,invitationEnvelope} from './legacy-invitation.mjs'
import {accountId} from '../engine.js'

const api='https://guuu.fr/portable/links'
const coords={url:'https://demo.s3.eu-west-4.idrivee2.com',region:'eu-west-4',username:'demo'}
const config={...coords,accessKey:randomId(),secretKey:randomId()}
const phrase=randomId(),password=randomId()
const hash=link=>new URL(link.url).hash

test('Kit et invitation scellés : confirmation préalable, retrait unique et rôle limité',async t=>{
  const scope='guuu-portable-v1/'+await accountId(coords)+'/'
  const {envelope}=await createKeys(password,scope)
  const kit=await encodeKit(config,phrase)
  const invitation=await encodeInvitation({
    role:'reader',url:coords.url,region:coords.region,inbox:null,
    space:{username:coords.username,envelope:await invitationEnvelope(envelope,password,scope,phrase),
      fingerprint:await sha256(envelope)}
  },phrase)
  let box,keys,reads=0,unexpected=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const data=JSON.parse(body)
    if(url===api && data.once===true && data.ttl===3600){
      keys={id:randomId(),readKey:randomId(),token:randomId()}
      box=data.box
      return Response.json(keys)
    }
    if(url===api+'/read' && data.confirm===true && data.id===keys.id && data.readKey===keys.readKey){
      if(!box) return new Response('',{status:404})
      const response=Response.json({box})
      box=null
      reads++
      return response
    }
    unexpected++
    return new Response('',{status:403})
  })
  for(const [blob,kind,role] of [[kit,'kit','kit'],[invitation,'invitation','reader']]){
    const options={...coords,kind,role,ttl:3600}
    await assert.rejects(createAccessLink(blob,{...options,role:'owner'}),LinkError)
    await assert.rejects(createAccessLink(blob,{...options,kind:kind==='kit'?'invitation':'kit'}),LinkError)
    const link=await createAccessLink(blob,options)
    const fragment=hash(link)
    const before=reads
    await assert.rejects(openAccessLink(fragment),LinkError)
    assert.equal(reads,before)
    const result=await openAccessLink(fragment,{confirm:true})
    assert.equal(result.kind,kind)
    assert.equal(result.role,role)
    assert.ok(result.url===coords.url && result.username===coords.username)
    assert.ok(Buffer.from(await result.blob.arrayBuffer()).equals(Buffer.from(await blob.arrayBuffer())))
    await assert.rejects(openAccessLink(fragment,{confirm:true}),LinkError)
  }
  assert.equal(reads,2)
  assert.equal(unexpected,0)
})

function relay(t,api='https://guuu.fr/portable/links'){
  const events=[],state={},auth={id:randomId(),sender:randomId(),receiver:randomId()}
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    events.push(body)
    const {id,key,offer,box}=JSON.parse(body)
    if(url===api+'/pair'){
      state.offer=offer
      return Response.json(auth)
    }
    if(id===auth.id && [auth.receiver,auth.sender].includes(key) && !state.closed){
      const sender=key===auth.sender
      if(url===api+'/pair/poll') return Response.json(sender?
        {answer:state.answer,accept:state.accept}:{offer:state.offer,box:state.box})
      if(url===api+'/pair/answer' && !sender && !state.answer) state.answer=box
      else if(url===api+'/pair/accept' && !sender && !state.accept) state.accept=box
      else if(url===api+'/pair/deliver' && sender && state.accept) state.box=box
      else if(url===api+'/pair/cancel') state.closed=true
      else return new Response('',{status:409})
      return Response.json({ok:true})
    }
    return new Response('',{status:403})
  })
  return {state,events,auth}
}

test('ECDH : mauvais fragment, second destinataire, double consentement et rejeu',async t=>{
  const {state,events}=relay(t)
  const sender=await sendPairing({...config,password,recovery:randomId()})
  const fragment=hash(sender)
  await assert.rejects(receivePairing(fragment.slice(0,-64)+randomId()),LinkError)
  const receiver=await receivePairing(fragment)
  await assert.rejects(receivePairing(fragment),LinkError)
  assert.ok(receiver.code===await sender.waitCode() && /^\d{4} \d{4} \d{4}$/.test(receiver.code))
  await assert.rejects(sender.deliver(false),LinkError)
  await assert.rejects(receiver.accept(false),LinkError)
  assert.ok(!state.box && !state.accept)
  const [delivered]=await Promise.all([receiver.accept(true),sender.deliver(true)])
  assert.ok(Object.keys(delivered).sort().join()===Object.keys(config).sort().join())
  for(const key of Object.keys(config)) assert.ok(delivered[key]===config[key])
  for(const value of [password,config.accessKey,config.secretKey,receiver.code,fragment.split('.')[2]])
    assert.ok(!events.join('').includes(value))
  await assert.rejects(sender.deliver(true),LinkError)
  await assert.rejects(receiver.accept(true),LinkError)
})

test('Un faux accord du relais ne déclenche pas la remise des clés',async t=>{
  const {state}=relay(t)
  const sender=await sendPairing(config)
  const receiver=await receivePairing(hash(sender))
  await sender.waitCode()
  state.accept=state.answer
  await assert.rejects(sender.deliver(true),LinkError)
  assert.ok(!state.box)
  await receiver.cancel()
})

test('Appairage expiré après deux minutes',async t=>{
  const {state}=relay(t)
  const sender=await sendPairing(config)
  t.mock.method(Date,'now',()=>sender.expires)
  await assert.rejects(receivePairing(hash(sender)),/expiré/)
  await assert.rejects(sender.waitCode(),/expiré/)
  assert.ok(!state.answer && !state.box)
  await sender.cancel()
})

test('Association sur origine choisie, domaine figé et aucun repli sur le domaine suivant',async t=>{
  const {setLinkOrigin,resetLinkOrigin,parseLink}=await import('../link-origin.js')
  const site='https://liens.example.org'
  const {events}=relay(t,site+'/portable/links')
  t.after(resetLinkOrigin)
  setLinkOrigin(site)
  const input={...config,reference:'guuu/v2/'+randomId()+'/'}
  const pending=sendPairing(input)
  input.secretKey=randomId()
  setLinkOrigin('https://autre.example.org')
  const sender=await pending
  assert.equal(sender.origin,site)
  const {fragment,origin}=parseLink(sender.url)
  assert.equal(origin,site)
  await assert.rejects(receivePairing(fragment,undefined,{origin}),LinkError)
  await assert.rejects(receivePairing(fragment,undefined,{origin:'https://autre.example.org',confirmed:true}),{code:'domain'})
  assert.equal(events.length,1)
  const receiver=await receivePairing(fragment,undefined,{origin,confirmed:true})
  assert.equal(receiver.origin,site)
  resetLinkOrigin()
  assert.equal(await sender.waitCode(),receiver.code)
  const [delivered]=await Promise.all([receiver.accept(true),sender.deliver(true)])
  assert.deepEqual(delivered,{...config,reference:input.reference})
})

test('Un échec de passerelle ou de CORS ne transmet rien à un autre domaine',async t=>{
  const {setLinkOrigin,resetLinkOrigin}=await import('../link-origin.js')
  const origin='https://liens.example.org'
  setLinkOrigin(origin)
  t.after(resetLinkOrigin)
  const seen=[]
  const failures=[()=>{throw new TypeError(config.secretKey)},()=>new Response('',{status:403}),
    ()=>new Response('',{status:501}),()=>new Response('<html>')]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    seen.push([url,options.redirect,options.credentials])
    return failures.shift()()
  })
  for(let i=0;i<4;i++){
    await assert.rejects(sendPairing(config),error=>error.code==='relay' && error.message.includes(origin) &&
      !error.message.includes(config.secretKey))
  }
  assert.deepEqual(seen,Array(4).fill([origin+'/portable/links/pair','error','omit']))
})

test('Ancienne association sans empreinte uniquement sur guuu.fr',async t=>{
  const {auth,events}=relay(t)
  const sender=await sendPairing(config)
  const seed=hash(sender).split('.')[2]
  const fragment='#pair='+[auth.id,auth.receiver,seed].join('.')
  await assert.rejects(receivePairing(fragment,undefined,{origin:'https://liens.example.org',confirmed:true}),{code:'domain'})
  assert.equal(events.length,1)
  const receiver=await receivePairing(fragment)
  assert.equal(receiver.code,await sender.waitCode())
  await receiver.cancel()
  await sender.cancel()
})

test('Une association 404 à la consultation ne signifie pas une panne du service',async t=>{
  const auth={id:randomId(),sender:randomId(),receiver:randomId()}
  t.mock.method(globalThis,'fetch',async(url)=>url===api+'/pair'?Response.json(auth):new Response('',{status:404}))
  const sender=await sendPairing(config)
  await assert.rejects(receivePairing(hash(sender)),{code:'pair_missing'})
  await sender.cancel()
})

test('Association et accès guuv.fr : relais explicite par opération, sans modification de préférence',async t=>{
  const {resetLinkOrigin,linkOrigin,newLinkRoute,parseLink}=await import('../link-origin.js')
  const {createLink}=await import('../links.js')
  const staticSite='https://guuv.fr'
  globalThis.location=new URL(staticSite)
  resetLinkOrigin()
  t.after(()=>{delete globalThis.location;resetLinkOrigin()})
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    calls.push(url)
    const data=JSON.parse(body)
    if(url===api+'/pair') return Response.json({id:randomId(),sender:randomId(),receiver:randomId()})
    if(url===api+'/pair/cancel') return Response.json({ok:true})
    if(url===api && data.box) return Response.json({id:randomId(),token:randomId(),readKey:randomId()})
    throw Error()
  })
  const {webBase,requiresConsent}=newLinkRoute()
  assert.equal(newLinkRoute().origin,'')
  const origin=new URL(api).origin
  assert.equal(requiresConsent,true)
  const kit=await encodeKit(config,phrase)
  const access={...coords,kind:'kit',role:'kit',ttl:3600}
  const item={id:randomId(),parent:'',folder:true,name:'Dossier'}
  const share=origin=>createLink(config,randomId(),[item],[item.id],()=>assert.fail(),{origin,webBase,ttl:3600})
  await assert.rejects(sendPairing(config),LinkError)
  await assert.rejects(createAccessLink(kit,access),LinkError)
  await assert.rejects(share(''),LinkError)
  assert.deepEqual(calls,[])
  const pair=await sendPairing(config,undefined,origin,webBase)
  await pair.cancel()
  for(const link of [pair,await createAccessLink(kit,{...access,origin,webBase}),await share(origin)]){
    assert.equal(link.origin,origin)
    assert.equal(new URL(link.url).origin,staticSite)
    assert.deepEqual(parseLink(link.url),{origin,webBase,fragment:hash(link)})
  }
  assert.equal(linkOrigin(),staticSite)
  assert.deepEqual(calls,[api+'/pair',api+'/pair/cancel',api,api])
  await assert.rejects(sendPairing(config),LinkError)
  assert.equal(calls.length,4)
})

for(const webBase of [null,'https://site.example.org/portable/']) test((webBase?'Site · ':'Code autonome · ')+'Association v2 sur interface et relais distincts, contrôle avant consultation',async t=>{
  const {parseLink}=await import('../link-origin.js')
  const origin='https://relay.example.org'
  const {events}=relay(t,origin+'/portable/links')
  const sender=await sendPairing(config,undefined,origin,webBase)
  const incoming={...parseLink(sender.url),confirmed:true}
  const {fragment}=incoming
  await assert.rejects(receivePairing(fragment,undefined,{...incoming,webBase:'https://site.example.org/'}),LinkError)
  await assert.rejects(receivePairing(fragment,undefined,{...incoming,origin:'https://guuu.fr'}),LinkError)
  assert.equal(events.length,1)
  const receiver=await receivePairing(fragment,undefined,incoming)
  assert.equal(receiver.code,await sender.waitCode())
  const [delivered]=await Promise.all([receiver.accept(true),sender.deliver(true)])
  assert.equal(delivered.secretKey,config.secretKey)
})

for(const webBase of [null,'https://guuv.fr/']) test((webBase?'Site · ':'Code autonome · ')+'Un accès v2 ne peut pas être retiré sur un autre site',async t=>{
  const {parseLink}=await import('../link-origin.js')
  const origin='https://guuu.fr'
  const keys={id:randomId(),readKey:randomId(),token:randomId()}
  let box,reads=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const data=JSON.parse(body)
    if(url===api && data.once){box=data.box;return Response.json(keys)}
    reads++
    assert.equal(url,api+'/read')
    assert.equal(data.readKey,keys.readKey)
    return Response.json({box})
  })
  const link=await createAccessLink(await encodeKit(config,phrase),{...coords,kind:'kit',role:'kit',ttl:3600,origin,webBase})
  const incoming=parseLink(link.url)
  await assert.rejects(openAccessLink(incoming.fragment,{confirm:true,incoming:{...incoming,webBase:origin+'/s/'}}),LinkError)
  assert.equal(reads,0)
  assert.equal((await openAccessLink(incoming.fragment,{confirm:true,incoming})).role,'kit')
  assert.equal(reads,1)
})
