import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateOrigin,setLinkOrigin,resetLinkOrigin,linkOriginPersistent,linkOrigin,incomingOrigin} from '../link-origin.js'

test('Choix HTTPS relu, stockage refusé et absence de redirection implicite',t=>{
  const location=Object.getOwnPropertyDescriptor(globalThis,'location')
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const site='https://web.example.org',first='https://liens.example.org',second='https://autre.example.org'
  let blocked=false
  const values=new Map()
  const mock={getItem:k=>values.get(k)??null,setItem:(k,v)=>{if(!blocked)values.set(k,v)},removeItem:k=>{if(!blocked)values.delete(k)}}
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
  const saved=values.get('guuu:link-route:v3')
  values.set('guuu:link-route:v3','http://invalid.local')
  assert.throws(linkOrigin)
  values.set('guuu:link-route:v3',saved)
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

test('Interface et relais indépendants, préférence héritée et confirmation explicite',async t=>{
  const {defaultLinkRoute,newLinkRoute,creationOrigin,setLinkRoute,resetLinkOrigin,parseLink}=await import('../link-origin.js?static-test')
  const original=Object.getOwnPropertyDescriptor(globalThis,'location')
  const stored=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const chosen='https://site.example.org',origin='https://guuu.fr'
  const legacy='guuu:public-origin:v1'
  const prefs=new Map()
  const storage={getItem:k=>prefs.get(k)??null,setItem:(k,v)=>prefs.set(k,v),removeItem:k=>prefs.delete(k)}
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:chosen,pathname:'/'}})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage})
  t.after(()=>{
    for(const [name,descriptor] of [['location',original],['localStorage',stored]]){
      if(descriptor) Object.defineProperty(globalThis,name,descriptor)
      else delete globalThis[name]
    }
  })
  const route=newLinkRoute()
  assert.deepEqual(route,{chosen,webBase:chosen+'/',launchBase:chosen+'/',origin:'',requiresConsent:true})
  assert.ok(Object.isFrozen(route))
  assert.throws(()=>creationOrigin(route.origin))
  assert.equal(incomingOrigin(),chosen)
  assert.throws(()=>creationOrigin())
  assert.throws(()=>creationOrigin(null))
  for(const custom of ['https://guuv.fr','https://other.example.org']){
    prefs.clear()
    prefs.set(legacy,custom)
    assert.equal(newLinkRoute().chosen,custom)
    assert.equal(newLinkRoute().origin,'')
    assert.throws(()=>creationOrigin())
    assert.equal(prefs.size,1)
  }
  for(const optional of [undefined,'']){
    const siteOnly=setLinkRoute(chosen+'/portable/',optional)
    assert.equal(siteOnly.requiresConsent,true)
    assert.deepEqual(newLinkRoute(),siteOnly)
    assert.equal(JSON.parse(prefs.get('guuu:link-route:v3')).origin,'')
    assert.throws(()=>creationOrigin())
  }
  const relay='https://relay.example.org'
  const configured=setLinkRoute(chosen+'/portable/',relay)
  assert.deepEqual(newLinkRoute(),configured)
  assert.equal(creationOrigin(),relay)
  assert.equal(configured.webBase,chosen+'/portable/')
  assert.equal(prefs.has(legacy),false)
  assert.throws(()=>parseLink('https://evil.example.org/#pair=wrong'))
  assert.deepEqual(newLinkRoute(),configured)
  resetLinkOrigin()
  assert.equal(prefs.size,0)
  assert.deepEqual(newLinkRoute(),route)
  location.pathname='/portable/index.html'
  assert.equal(defaultLinkRoute().webBase,chosen+'/portable/')
  location.origin='https://guuu.fr'
  assert.equal(defaultLinkRoute().webBase,origin+'/s/')
})

test('Routes canoniques, fragments historiques et relais DNS encodé sans redirection',async()=>{
  const {validateWebBase,parseLink}=await import('../link-origin.js')
  const official='https://guuu.fr',site='https://web.example.org',relay='https://relay.example.org'
  const hex='a'.repeat(64),box='AQ'+'A'.repeat(80),tag='c'.repeat(32)
  const base64=value=>Buffer.from(value).toString('base64url')
  assert.equal(validateWebBase(official),official+'/s/')
  assert.equal(validateWebBase(site),site+'/')
  assert.equal(validateWebBase(site+'/portable/'),site+'/portable/')
  for(const path of ['/other/','/drive_1/app-v2/']) assert.equal(validateWebBase(site+path),site+path)
  for(const invalid of [site+'/s/',site+'/portable',site+'/./',site+'/a/../',site+'/%2e/',site+'/a//b/',site+'//',site+'?a',official+'/portable/'])
    assert.throws(()=>validateWebBase(invalid))
  for(const kind of ['pair','access','link']){
    const flag=kind==='link'?'.1':''
    const old='#'+kind+'='+[hex,hex,hex].join('.')+flag
    assert.deepEqual(parseLink(official+'/s/'+old),{fragment:old,origin:official})
    assert.throws(()=>parseLink(site+'/s/'+old))
    const legacy='#'+kind+'='+[hex,box,hex].join('.')+flag+'.'+tag
    assert.deepEqual(parseLink(site+'/s/'+legacy),{fragment:legacy,origin:site})
    const prefix=legacy+'.v2.'
    const fragment=prefix+base64(relay.slice(8))
    for(const webBase of [site+'/',site+'/portable/',site+'/drive_1/app-v2/',official+'/s/'])
      assert.deepEqual(parseLink(webBase+fragment),{fragment,origin:relay,webBase})
    for(const bad of [site+'/s/',official+'/',site+'//',site+'/../',site+'/%2f',site+'/?redirect=x'])
      assert.throws(()=>parseLink(bad+fragment))
    for(const host of ['foo.local','127.0.0.1','a.example.org/','USER@example.org','EXAMPLE.ORG',
      'appassets.androidplatform.net','client.example.org:443','relay.example.org?redirect=x'])
      assert.throws(()=>parseLink(site+'/'+prefix+base64(host)))
    assert.throws(()=>parseLink(site+'/'+fragment+'='))
  }
})

test('Le lien direct ne porte que le GET de l’offre et vérifie le site et le chemin',async()=>{
  const {directPairUrl,parseDirectPair,parseLink}=await import('../link-origin.js')
  const id='a'.repeat(64),seed='b'.repeat(64),signatures=['c','d','e','f'].map(s=>s.repeat(64))
  const fields={url:'https://bucket.s3.eu-west-3.amazonaws.com',region:'eu-west-3',
    accessKey:'public',prefix:'guuu/v2/'+'1'.repeat(64)+'/',issued:1700000000000,id}
  for(const webBase of ['https://guuu.fr/s/','https://drive.example.org/','https://drive.example.org/portable/']){
    const url=await directPairUrl(webBase,id,seed,{...fields,signatures,secretKey:'forbidden'})
    const {fragment,origin,direct}=parseLink(url)
    assert.equal(origin,fields.url)
    assert.equal(direct,true)
    assert.deepEqual(await parseDirectPair(fragment,webBase),{id,seed,descriptor:{...fields,signature:signatures[0]}})
    const data=JSON.parse(Buffer.from(fragment.split('.')[3],'base64url'))
    assert.deepEqual(data,[fields.url,fields.region,fields.accessKey,fields.prefix,fields.issued,signatures[0]])
    await assert.rejects(parseDirectPair(fragment,'https://other.example.org/'))
    await assert.rejects(parseDirectPair(fragment.replace(seed,id),webBase))
    await assert.rejects(parseDirectPair(fragment+'.',webBase))
    assert.throws(()=>parseLink(url.replace('#','?q=1#')))
  }
  for(const bad of [{url:'https://127.0.0.1'},{url:'http://bucket.s3.example.org'},
    {prefix:'../'}, {region:'bad/'},{accessKey:'a/b'},{id:seed},{issued:1001}]){
    await assert.rejects(directPairUrl('https://drive.example.org/',id,seed,{...fields,signatures,...bad}))
  }
})

test('Partage S3 lié au site de lecture et à la destination du manifeste',async()=>{
  const {parseLink,directShareUrl,parseDirectShare}=await import('../link-origin.js')
  const id='a'.repeat(64),seed='b'.repeat(64),url='https://bucket.s3.example.org'
  const descriptor={url,region:'eu-west-1',accessKey:'demo',prefix:'guuu/v2/'+'d'.repeat(64)+'/',
    id,issued:1700000000000,ttl:604800,signature:'c'.repeat(64)}
  for(const webBase of ['https://guuu.fr/s/','https://demo.example.org/','https://demo.example.org/portable/','https://demo.example.org/drive_1/app-v2/']){
    const text=await directShareUrl(webBase,id,seed,descriptor,'1')
    const fragment=new URL(text).hash
    assert.deepEqual(parseLink(text),{fragment,webBase,origin:url,direct:true})
    assert.deepEqual(await parseDirectShare(fragment,webBase),{id,seed,flag:'1',descriptor})
    await assert.rejects(parseDirectShare(fragment,'https://other.example.org/'))
    await assert.rejects(parseDirectShare(fragment.replace('.1.','.0.'),webBase))
    const payload=fragment.split('.')[4]
    const changed=Buffer.from(Buffer.from(payload,'base64url').toString().replace('bucket','other')).toString('base64url')
    await assert.rejects(parseDirectShare(fragment.replace(payload,changed),webBase))
    assert.throws(()=>parseLink(text+'.'))
    assert.throws(()=>parseLink(text.replace('#link=','#access=')))
    await assert.rejects(directShareUrl(webBase,id,seed,{...descriptor,prefix:'data/'},'1'))
  }
})
