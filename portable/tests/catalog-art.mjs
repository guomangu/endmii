import test from 'node:test'
import assert from 'node:assert/strict'
import {createArtCache} from '../catalog-art.js'
import {createMemoryIndexBackend} from '../local-index.js'
import {provider} from '../catalog-online.js'

const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const identity={profileId:'device',prefix:'prefix',origin:'localhost'}
const jpg=new Blob([Uint8Array.of(255,216,255,194,0,8,8,1,39,0,210,3)],{type:'image/jpeg'})
const ref=id=>({id,provider:'TVmaze'})
function fixture(){
  const controller=new AbortController(), ids=new Set(['a'])
  const session={access:'owner',signal:controller.signal,hasEntry:id=>ids.has(id)}
  const db=createMemoryIndexBackend()
  return {controller,db,ids,open:(scope=identity)=>createArtCache(session,key,scope,db,2)}
}
test('T01 T08 — cache chiffré plafonné, éviction et relecture hors réseau',async()=>{
  const {open,controller,db,ids}=fixture()
  const a=await open()
  assert.equal(await a.save('a',ref(1),jpg),true)
  const b=await open()
  assert.equal((await b.read('a',ref(1))).size,jpg.size)
  assert.equal(await (await open({...identity,profileId:'other'})).read('a',ref(1)),undefined)
  await b.save('a',ref(2),jpg)
  await b.save('a',ref(3),jpg)
  assert.equal(await a.read('a',ref(1)),undefined)
  assert.equal(db._raw.size,3)
  for(const [id,item] of db._raw){
    assert.match(id,/^guuu\.index\.v1\.[a-f0-9]{64}$/)
    assert.ok(!Buffer.from(item.active.cipher).includes('tvmaze'))
    assert.ok(!Buffer.from(item.active.cipher).includes(Buffer.from(await jpg.arrayBuffer())))
  }
  ids.clear()
  await assert.rejects(a.read('a',ref(3)))
  ids.add('a')
  controller.abort()
  await assert.rejects(a.save('a',ref(4),jpg))
})
test('Cache facultatif — quota, retrait en vol et mauvais format',async()=>{
  const {open,db}=fixture()
  const cache=await open()
  assert.equal(await cache.save('a',ref(1),jpg,()=>false),false)
  assert.equal(await cache.save('a',ref(2),new Blob(['bad'])),false)
  assert.equal(db._raw.size,0)
  await cache.save('a',ref(1),jpg)
  db.set=async()=>{throw new DOMException('quota','QuotaExceededError')}
  await assert.rejects(cache.save('a',ref(2),jpg),{name:'QuotaExceededError'})
  assert.equal(db._raw.size,0)
})
test('Détails série — requête groupée, validation de la série et des épisodes',async()=>{
  let calls=0
  const p=provider(async url=>{
    calls++
    assert.match(url,/\/shows\/23\?embed/)
    return Response.json({id:23,name:'Ciel',language:'French',genres:['Drama'],_embedded:{
      cast:[{person:{name:'A'},character:{name:'B'}}],
      episodes:[{number:2,season:0,name:'Retour'},{number:-1,season:1,name:'Invalide'}]}})
  },async()=>{})
  const [a,b]=await Promise.all([p.details(ref(23)),p.details(ref(23))])
  assert.equal(calls,1)
  assert.deepEqual(a,b)
  assert.equal(a.cast[0].role,'B')
  assert.deepEqual(a.episodes,[{season:0,number:2,title:'Retour',date:''}])
  await assert.rejects(p.details(ref(-1)),{code:'invalid'})
})
test('Wikidata — une seule requête complémentaire pour les crédits et la saga',async()=>{
  const calls=[]
  const claim=id=>[{mainsnak:{datavalue:{value:{id}}}}]
  const p=provider(async url=>{
    const ids=new URL(url).searchParams.get('ids')
    calls.push(ids)
    if(ids==='Q1') return Response.json({entities:{Q1:{id:'Q1',labels:{fr:{value:'Ciel'}},
      claims:{P18:[{mainsnak:{datavalue:{value:'Ciel.jpg'}}}],P179:claim('Q2'),P161:claim('Q3'),P175:claim('https://localhost/')}}}})
    return Response.json({entities:{Q2:{labels:{fr:{value:'Saga'}}},Q3:{labels:{en:{value:'Lily'}},descriptions:{fr:{value:'Comédienne'}}}}})
  },async()=>{})
  const result=await p.details({provider:'Wikidata',id:'Q1'})
  assert.deepEqual(calls,['Q1','Q2|Q3'])
  assert.equal(result.commonsTitle,'Ciel.jpg')
  assert.equal(result.saga,'Saga')
  assert.equal(result.cast[0].bio,'Comédienne')
  assert.equal(result.cast[0].name,'Lily')
})
test('Segments GTK séparés et lecture compatible avec la révision 28',async()=>{
  const {catalogBackend,createNativeStateBackend}=await import('../local-index.js')
  const entries=new Map()
  const bridge=async(op,k,v)=>{
    if(op==='set') entries.set(k,v)
    if(op==='remove') entries.delete(k)
    if(op==='get') return entries.get(k)
  }
  const id='a'.repeat(64), k='guuu.index.v1.'+'b'.repeat(64)
  const native=catalogBackend({profileId:id},bridge,true)
  const previous={schema:1,active:{cipher:new Uint8Array(50).fill(1)}}
  await createNativeStateBackend(bridge).set(k,previous)
  assert.deepEqual((await native.get(k)).active,previous.active)
  const next={schema:1,active:{cipher:new Uint8Array(76).fill(1)}}
  await native.compareSet(k,await native.get(k),next)
  assert.deepEqual(await native.get(k),next)
  assert.ok(entries.has('guuu.catalog.v1.'+id+'.'+'b'.repeat(64)))
  await assert.rejects(native.get('../escape'))
})
test('Illustrations Wikimedia — refus des origines et licences incompatibles, aucun traceur',async()=>{
  for(const [origin,license,ok] of [['https://upload.wikimedia.org','CC0',true],['https://invalid.example','CC0',false],['https://upload.wikimedia.org','inconnu',false]]){
    const paths=[]
    const api=provider(async url=>{
      paths.push(url)
      if(paths.length===1) return Response.json({entities:{Q84:{id:'Q84',claims:{P18:[{mainsnak:{datavalue:{value:'Exemple.jpg'}}}]}}}})
      if(paths.length===2) return Response.json({query:{pages:[{imageinfo:[{
        thumburl:origin+'/wikipedia/commons/a/a9/Exemple.jpg?utm_source=tracking',thumbwidth:330,thumbheight:350,
        extmetadata:{LicenseShortName:{value:license}}}]}]}})
      assert.equal(url,'https://upload.wikimedia.org/wikipedia/commons/a/a9/Exemple.jpg')
      return new Response(jpg)
    },async()=>{})
    if(ok) assert.equal((await api.illustration('Q84')).size,jpg.size)
    else await assert.rejects(api.illustration('Q84'),{code:'invalid'})
    assert.equal(paths.length,ok?3:2)
  }
})
test('La purge explicite conserve le catalogue et les autres profils',async()=>{
  const {db,open}=fixture()
  const a=await open(),b=await open({...identity,profileId:'b'})
  await a.save('a',ref(1),jpg)
  await b.save('a',ref(1),jpg)
  db._raw.set('witness',42)
  await a.purge()
  assert.equal(await a.read('a',ref(1)),undefined)
  assert.equal((await b.read('a',ref(1))).size,jpg.size)
  assert.equal(db._raw.get('witness'),42)
})

test('G03 · cinq apparitions, une lecture et une URL, retrait en cours de chargement',async t=>{
  const {artworkView}=await import('../catalog-art.js')
  const seen=[], controller=new AbortController()
  let reads=0
  globalThis.Image=class {style={};async decode(){}}
  t.after(()=>{delete globalThis.Image;controller.abort()})
  const allowed=new Set(['a','b'])
  const art=artworkView({signal:controller.signal,hasEntry:id=>allowed.has(id),
    openCatalogArt:async()=>({read:async()=>{reads++;allowed.delete('b');return jpg}})})
  const card={isConnected:true,prepend:image=>seen.push(image.src)}
  for(const id of ['a','b','a','a','a','a']) art.show(card,{id,editorial:ref(1)},'work')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(reads,1)
  assert.equal(seen.length,5)
  assert.equal(new Set(seen).size,1)
  controller.abort()
  await assert.rejects(fetch(seen[0]))
})

test('V3 · seconde visite des 84 cartes, quota réduit et révocation avant éviction',async t=>{
  const {db,controller}=fixture()
  const session={access:'owner',signal:controller.signal,hasEntry:()=>true}
  const cache=await createArtCache(session,key,identity,db)
  const thumb=new Blob([jpg,new Uint8Array(32000-jpg.size)],{type:'image/jpeg'})
  for(let i=1;i<=84;i++) assert.ok(await cache.save('a',ref(i),thumb))
  const hits=async()=> {
    let count=0
    for(let i=1;i<=84;i++) if(await cache.read('a',ref(i))) count++
    return count
  }
  assert.equal(await hits(),84)
  Object.defineProperty(navigator,'storage',{configurable:true,value:{estimate:async()=>({quota:4000000,usage:3900000})}})
  t.after(()=>{delete navigator.storage})
  const limited=await createArtCache(session,key,identity,db)
  assert.equal(await limited.save('a',ref(85),thumb,()=>false),false)
  assert.equal(await hits(),84)
  assert.equal(await limited.save('a',ref(85),thumb),false)
  assert.equal(await hits(),84)
  await cache.purge()
  assert.equal(db._raw.size,0)
})

test('Une source sans miniature ne consulte jamais l’affiche de l’œuvre, même déjà affichée',async t=>{
  const {artworkView}=await import('../catalog-art.js')
  const seen=[], controller=new AbortController(), local=[]
  let reads=0
  globalThis.Image=class {style={};async decode(){}}
  t.after(()=>{delete globalThis.Image;controller.abort()})
  const art=artworkView({signal:controller.signal,hasEntry:()=>true,
    openCatalogArt:async()=>({read:async()=>{reads++;return jpg}})},null,
    row=>async()=>{local.push(row.id);return row.id==='a'?jpg:null})
  const card={isConnected:true,prepend:image=>seen.push(image.src)}
  const row={id:'a',editorial:ref(1)}
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  art.show(card,row,'source')
  art.show(card,{...row,id:'b'},'source')
  await tick()
  assert.equal(reads,0)
  assert.deepEqual(local,['a','b'])
  assert.equal(seen.length,1)
  art.show(card,row,'work')
  await tick()
  assert.equal(reads,1)
  assert.notEqual(seen[0],seen[1])
  art.show(card,{...row,id:'b'},'source')
  await tick()
  assert.equal(seen.length,2)
  assert.deepEqual(local,['a','b','b'])
})

test('Une nouvelle illustration de la même œuvre ne réutilise pas l’ancienne variante',async()=>{
  const cache=await fixture().open()
  await cache.save('a',{...ref(1),poster:'a'},jpg)
  assert.equal(await cache.read('a',{...ref(1),poster:'b'}),undefined)
})

test('Une image TVmaze d’épisode ne partage aucun emplacement avec la série ou un autre épisode',async()=>{
  const {open}=fixture(),cache=await open()
  const item={...ref(21),episodeId:101,poster:'https://static.tvmaze.com/uploads/images/medium_landscape/1/1.jpg'}
  await cache.save('a',ref(21),jpg)
  assert.equal(await cache.read('a',item),undefined)
  await cache.save('a',item,jpg)
  assert.equal((await cache.read('a',item)).size,jpg.size)
  assert.equal(await cache.read('a',{...item,episodeId:102}),undefined)
  assert.equal(await cache.read('a',{...item,id:22}),undefined)
})

test('Une carte Wikidata sans image déclarée ne relance pas la recherche en défilant',async t=>{
  const {artworkView}=await import('../catalog-art.js')
  const controller=new AbortController(),requests=[],shown=[]
  globalThis.Image=class {style={};async decode(){}}
  t.after(()=>{controller.abort();delete globalThis.Image})
  const art=artworkView({signal:controller.signal,hasEntry:()=>true,
    openCatalogArt:async()=>({read:async id=>id==='old'?jpg:null})},
    async row=>{requests.push(row.id);return {blob:jpg,active:()=>true}})
  const show=(id,commonsTitle)=>art.show({isConnected:true,prepend:()=>shown.push(id)},
    {id,editorial:{id:id==='old'?'Q2':'Q1',provider:'Wikidata',commonsTitle}},'work')
  for(let i=0;i<3;i++){
    art.clear()
    show('none')
    await new Promise(resolve=>setImmediate(resolve))
  }
  show('old')
  show('declared','Exemple.jpg')
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(requests,['declared'])
  assert.deepEqual(shown.sort(),['declared','old'])
})
