import {test} from 'node:test'
import assert from 'node:assert/strict'
import {encodeTicket,unwrap,maxCode,maxEnvelope} from '../access-code.js'
import {validateLaunchBase,validateOrigin,parseLink,accessCode} from '../link-origin.js'
import {inspectIncoming} from '../access-file.js'
const host='https://drive.example.org'
const base=host+':8443/s/'
const direct='https://guuu.fr/s/#pair='+['a','b','c'].map(c=>c.repeat(64)).join('.')

test('L03–L06 · vecteurs Base64url, plafonds, ambiguïtés et absence de réseau',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('Pas de réseau durant l’analyse'))
  assert.equal(encodeTicket('https://a.fr/#link=a'),'GUUU1.aHR0cHM6Ly9hLmZyLyNsaW5rPWE')
  assert.equal(encodeTicket('#pair=a',true),'GUUU2.I3BhaXI9YQ')
  const code=accessCode(direct)
  const link=base+'#code='+code
  assert.deepEqual(await inspectIncoming(code),await inspectIncoming(link))
  assert.deepEqual(parseLink(link),parseLink(direct))
  const max=encodeTicket('#link='+'a'.repeat(1794),true)
  assert.equal(max.length,maxCode)
  assert.equal(maxEnvelope,300+6+maxCode)
  assert.equal(unwrap(max).ticket.length,1800)
  for(const bad of [code+'=',code+'\n',link+'#code='+code,code.replace('1.','3.'),code.replace('1.','2.'),
    code+'é',link+'?secret',link.replace('/s/','/../'),link.replace('/s/','/%2e/'),link.replace('https://','https://user@'),
    '#code='+code,'GUUU1.'+Buffer.from(link).toString('base64url'),'GUUU2.I3BhaXI9YR',max+'a']){
    assert.throws(()=>unwrap(bad))
  }
  assert.equal(fetch.mock.callCount(),0)
})

test('L09 · lancement distinct du relais, intranet administré seulement',async t=>{
  assert.equal(validateLaunchBase(host+':443/s/'),host+'/s/')
  for(const text of [host+'/',base,host+'/s/',host+'/drive/v3/']) assert.equal(validateLaunchBase(text),text)
  for(const text of [base,host+':8443',host+'/s/']) assert.throws(()=>validateOrigin(text))
  for(const text of ['http://drive.example.org/','https://127.0.0.1/','https://localhost/','https://service.local/',host+'//',host+'/#',host+':65536/'])
    assert.throws(()=>validateLaunchBase(text))
  const meta=new Map([['guuu-launch-host','service.local'],['guuu-launch-base','https://service.local:8443/drive/']])
  globalThis.document={querySelector:q=>({content:meta.get(q.split('"')[1])})}
  t.after(()=>delete globalThis.document)
  const api=await import('../link-origin.js?static-instance')
  assert.equal(api.defaultLinkRoute().launchBase,meta.get('guuu-launch-base'))
  assert.equal(api.defaultLinkRoute().webBase,null)
  assert.equal(api.defaultLinkRoute().origin,'')
  assert.throws(()=>api.validateRelayOrigin('https://service.local'))
  meta.set('guuu-code-emission','disabled')
  assert.throws(()=>api.ticketText(null,'#link=a'))
  assert.deepEqual(api.parseLink(accessCode(direct)),parseLink(direct))
})

test('L10 · migration vérifiée, corruption, profil, quota et purge',async t=>{
  const api=await import('../link-origin.js?migration')
  const old='guuu:link-route:v2',current='guuu:link-route:v3'
  const original=JSON.stringify({webBase:host+'/',origin:''})
  const map=new Map([[old,original]])
  let quota=true
  globalThis.location=new URL(host+'/app/')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>map.get(k)??null,setItem:(k,v)=>{if(quota) throw Error();map.set(k,v)},removeItem:k=>map.delete(k)}})
  t.after(()=>{delete globalThis.location;delete globalThis.localStorage})
  assert.equal(api.newLinkRoute().origin,'')
  assert.equal(map.get(old),original)
  assert.equal(api.linkOriginPersistent(),false)
  quota=false
  const fresh=await import('../link-origin.js?second')
  assert.equal(fresh.newLinkRoute().origin,'')
  assert.ok(map.has(current) && !map.has(old))
  const id='a'.repeat(64)
  await fresh.useLinkProfile(id)
  fresh.setLinkRoute(base,'https://relay.example.org')
  assert.equal(fresh.newLinkRoute().launchBase,base)
  await fresh.useLinkProfile('b'.repeat(64))
  assert.equal(fresh.newLinkRoute().launchBase,host+'/')
  await fresh.forgetLinkProfile(id)
  assert.ok(!map.has(current+':'+id))
  map.set(current,'{}')
  assert.throws(()=>fresh.newLinkRoute())
})

test('L10 · pont local, ports éphémères, changement de profil et retrait',async t=>{
  const map=new Map(), id='a'.repeat(64)
  async function bridge(op,key,value){
    if(op==='get') return map.get(key)??null
    if(op==='clearProfile') return map.delete('guuu.routes.v3.'+key)
    if(op==='set') map.set(key,value)
    else map.delete(key)
  }
  t.after(()=>delete globalThis.location)
  for(const port of [1234,5678]){
    globalThis.location=new URL('http://127.0.0.1:'+port+'/portable/')
    const api=await import('../link-origin.js?port='+port)
    await api.bindLinkStorage(bridge)
    assert.equal(api.newLinkRoute().launchBase,'')
    await api.useLinkProfile(id)
    if(port===1234){
      api.setLinkRoute(base)
      await api.persistLinkRoute(false)
      assert.ok(api.linkOriginPersistent())
    }
    assert.equal(api.newLinkRoute().launchBase,base)
    if(port===5678) await api.forgetLinkProfile(id)
  }
  assert.equal(map.size,0)
})
