import test from 'node:test'
import assert from 'node:assert/strict'
import {createCatalog,openCatalog} from '../catalog-store.js'
import {createMemoryIndexBackend} from '../local-index.js'
const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
const identity={profileId:'device',prefix:'vault',origin:'localhost'}
function fixture(remote=null,db=createMemoryIndexBackend(),profile=identity){
  const controller=new AbortController(), ids=new Set(['a','b'])
  const session={access:'owner',signal:controller.signal,hasEntry:id=>ids.has(id),
    openMediaCatalog:()=>createCatalog(session,key,profile,remote,db)}
  return {open:()=>openCatalog(session),controller,db,ids}
}
const film={id:'a',title:'Private Title',manual:true}
test('encrypted resume, scoping, revocation and closure',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film],{cursor:1})
  await c.save([],{cursor:2})
  assert.equal((await f.db.keys()).length,3)
  for(const [k,value] of f.db._raw){
    assert.match(k,/^guuu.index.v1.[a-f0-9]{64}$/)
    assert.ok(!Buffer.from(value.active.cipher).includes(film.title))
  }
  c.close()
  const restored=await f.open()
  assert.deepEqual(await restored.load(),{rows:[film],state:{cursor:2}})
  const other=await fixture(null,f.db,{...identity,profileId:'other'}).open()
  assert.deepEqual((await other.load()).rows,[])
  f.ids.clear()
  assert.deepEqual((await restored.load()).rows,[])
  await assert.rejects(restored.save([film],{}))
  f.controller.abort()
  await assert.rejects(restored.load())
})
test('atomic publication and stale tabs',async()=>{
  const f=fixture(), a=await f.open(), b=await f.open()
  await b.load()
  await a.save([film],{cursor:1})
  await assert.rejects(b.save([],{cursor:0}),/ailleurs/)
  const set=f.db.set
  f.db.set=async(k,v)=>{if(f.db._raw.has(k)) throw Error('quota');await set(k,v)}
  await assert.rejects(a.save([{id:'b'}],{cursor:2}),/Espace local/)
  assert.deepEqual(await b.load(),{rows:[film],state:{cursor:1}})
  for(const r of f.db._raw.values()) r.active.cipher[14]^=1
  await assert.rejects(a.load())
})
test('explicit sync, divergent choices, resolution and private cursor',async()=>{
  const map=new Map(), remote={put:(k,v)=>map.set(k,v),get:k=>map.get(k),
    list:p=>{assert.equal(p,'catalog/v1/');return [...map.keys()].reverse()}}
  const a=await fixture(remote).open(), b=await fixture(remote).open()
  await a.save([film],{cursor:'local'})
  assert.equal(map.size,0)
  await a.sync()
  assert.deepEqual(await b.sync(),{rows:[film],state:{}})
  await a.save([{...film,title:'A'}])
  await b.save([{...film,title:'B'}])
  await b.sync()
  const conflict=(await a.sync()).rows[0]
  assert.equal(conflict.conflicts.length,1)
  await a.save([film])
  await a.sync()
  assert.deepEqual((await b.sync()).rows,[film])
  await b.save([{id:'a',removed:true}])
  await b.sync()
  assert.equal((await a.sync()).rows[0].removed,true)
})
test('previous validated generation is read-only after damaged publication',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film],{cursor:1})
  const head=(await f.db.keys()).at(-1)
  await c.save([{id:'b'}],{cursor:2})
  f.db._raw.get(head).active.cipher[14]^=1
  assert.deepEqual(await c.load(),{recovered:true,rows:[film],state:{cursor:1}})
  await assert.rejects(c.save([],{}),/lecture seule/)
})
test('quota restores staged space and retains last checkpoint until retry',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film],{cursor:1})
  const head=(await f.db.keys()).at(-1)
  await c.save([],{cursor:2})
  const keys=await f.db.keys(), set=f.db.set
  f.db.set=async(k,v)=>{
    if(k===head) throw new DOMException('Full','QuotaExceededError')
    return set(k,v)
  }
  await assert.rejects(c.save([{id:'b'}],{cursor:3}),{code:'CATALOG_QUOTA'})
  assert.deepEqual(await f.db.keys(),keys)
  assert.deepEqual(await c.load(),{rows:[film],state:{cursor:2}})
  f.db.set=set
  await c.save([{id:'b'}],{cursor:3})
  assert.deepEqual(await c.load(),{rows:[film,{id:'b'}],state:{cursor:3}})
})
test('manual decisions survive partial views and stale automatic batches',async()=>{
  const f=fixture(), c=await f.open()
  await c.save([film])
  f.ids.delete('a')
  assert.deepEqual((await c.load()).rows,[])
  await c.save([{id:'b'}])
  f.ids.add('a')
  await assert.rejects(c.save([{...film,title:'stale'}],{}, {automatic:true}),/protégée/)
  await assert.rejects(c.save([{...film,parent:'other'}],{}, {automatic:true,revision:1}),/Index modifié/)
  assert.deepEqual((await c.load()).rows,[film,{id:'b'}])
  await c.save([{...film,parent:'other'}],{}, {automatic:true})
  assert.deepEqual((await c.load()).rows[0],{...film,parent:'other'})
})
function exchange(){
  const pages=new Map()
  return {pages,put:(k,v)=>pages.set(k,v),get:k=>pages.get(k),list:()=>[...pages.keys()].reverse()}
}
test('siblings reconcile independent decisions and expose divergent fields',async()=>{
  const remote=exchange()
  const a=await fixture(remote).open(), b=await fixture(remote).open()
  const start={...film,season:1}
  await a.save([start])
  await a.sync()
  await b.sync()
  await a.save([{...start,title:'A'}])
  await b.save([{...start,season:2}])
  await b.sync()
  const merged={...film,title:'A',season:2}
  assert.deepEqual((await a.sync()).rows,[merged])
  assert.deepEqual((await b.sync()).rows,[merged])
  assert.deepEqual((await a.load()).rows,[merged])
  await a.save([{...merged,name:'new'}],{}, {automatic:true})
  await a.sync()
  assert.deepEqual((await b.sync()).rows,[{...merged,name:'new'}])
})
test('compaction keeps the checkpoint and never replays old remote rows',async()=>{
  const remote=exchange(), f=fixture(remote), a=await f.open()
  for(let i=0;i<10;i++) await a.save([{...film,season:i}],{checkpoint:{processed:i}})
  await a.sync()
  await a.sync()
  assert.equal((await f.db.keys()).length,3)
  assert.equal(remote.pages.size,10)
  const expected={rows:[{...film,season:9}],state:{checkpoint:{processed:9}}}
  assert.deepEqual(await a.load(),expected)
  assert.deepEqual(await a.sync(),expected)
  const b=await fixture(remote).open()
  assert.deepEqual((await b.sync()).rows,expected.rows)
})
test('compaction keeps the tombstones needed by mixed pages',async()=>{
  const remote=exchange(), a=await fixture(remote).open()
  await a.save([film,{id:'b'}])
  await a.save([{...film,title:'Old'}])
  await a.save([{id:'a',removed:true}])
  await a.sync()
  await a.sync()
  assert.deepEqual((await a.load()).rows,[{id:'a',removed:true},{id:'b'}])
})
test('sync holds pending segments if rights cannot be revalidated',async()=>{
  const remote=exchange(), f=fixture(remote), a=await f.open()
  await a.save([film])
  f.ids.clear()
  await assert.rejects(a.sync(),/en attente/)
  assert.equal(remote.pages.size,0)
  f.ids.add(film.id)
  assert.deepEqual((await a.sync()).rows,[film])
})
test('immutable rows are shared safely and lookup rechecks permissions on each call',async()=>{
  const f=fixture(), c=await f.open()
  const row={...film,rejectedGroups:['old'],relations:[{group:'other',edition:'Live'}]}
  const batch=[row,{id:'b',removed:true}]
  await c.save(batch,{}, {immutable:true})
  batch.length=0
  assert.throws(()=>{row.relations[0].edition='Lost'})
  assert.equal(c.lookup(['a'],{immutable:true})[0],row)
  f.ids.clear()
  assert.deepEqual((await c.load({immutable:true})).rows,[])
  f.ids.add('b')
  assert.deepEqual(c.lookup(['a','b']),[{id:'b',removed:true}])
  f.ids.add('a')
  const [copy]=c.lookup(['a'])
  copy.rejectedGroups.length=0
  assert.deepEqual(c.lookup(['a']),[row])
  await assert.rejects(c.save([copy],{}, {automatic:true}),/protégée/)
  const read=await c.load({immutable:true})
  assert.ok(Object.isFrozen(read.rows[0].relations))
  c.close()
  assert.throws(()=>c.lookup(['a']))
})
test('concurrent refusal and reattachment cannot silently agree',async()=>{
  const remote=exchange(), a=await fixture(remote).open(), b=await fixture(remote).open()
  await a.save([{...film,group:'X'}])
  await a.sync()
  await b.sync()
  await a.save([{...film,group:'a',rejectedGroups:['X']}])
  await b.save([{...film,group:'X',relations:[{group:'Y'}]}])
  await b.sync()
  assert.equal((await a.sync()).rows[0].conflicts.length,1)
})
test('Publication conditionnelle quand deux fenêtres ont validé la même tête',async()=>{
  const f=fixture()
  const a=await f.open(),b=await f.open()
  const db=f.db
  let writes=0
  db.compareSet=async(k,expected,record)=>{
    const seen=db._raw.get(k)
    if(seen!==(expected??undefined)) throw Error('Catalogue modifié ailleurs.')
    db._raw.set(k,record)
    writes++
  }
  await Promise.all([a.load(),b.load()])
  const result=await Promise.allSettled([a.save([film]),b.save([{id:'b',manual:true}])])
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1)
  assert.equal(writes,1)
  assert.equal((await a.load()).rows.length,1)
})
test('paged load awaits each callback and revalidates visibility before delivery',async()=>{
  const f=fixture(), c=await f.open()
  const rows=Array.from({length:260},(_,i)=>({id:String(i)}))
  for(const {id} of rows) f.ids.add(id)
  await c.save(rows,{checkpoint:{processed:260}})
  const pages=[]
  const result=await c.load({immutable:true,onPage:async page=>{
    await Promise.resolve()
    assert.ok(Object.isFrozen(page[0]))
    pages.push(page)
    f.ids.delete('257')
  }})
  assert.deepEqual(pages.map(page=>page.length),[256,3])
  assert.deepEqual(result,{rows:[],state:{checkpoint:{processed:260}}})
  await assert.rejects(c.load({onPage:()=>f.controller.abort()}),/fermé/)
})
test('unlisted ancestor pages are verified before changing the local head',async()=>{
  const remote=exchange()
  const a=await fixture(remote).open(), b=await fixture(remote).open()
  await a.save([film,{id:'b'}])
  await a.save([{...film,season:2}])
  await a.save([{...film,season:3}])
  await a.sync()
  const paths=remote.list()
  remote.list=()=>[paths[0]]
  const get=remote.get
  remote.get=k=>k===paths[1]?null:get(k)
  await assert.rejects(b.sync(),/incomplet/)
  assert.deepEqual((await b.load()).rows,[])
  remote.get=get
  const expected=[{...film,season:3},{id:'b'}]
  assert.deepEqual((await b.sync()).rows,expected)
  remote.list=()=>[]
  assert.deepEqual((await b.sync()).rows,expected)
})
test('segment budget uses encoded bytes and a rejected row preserves the checkpoint',async()=>{
  const f=fixture(), c=await f.open()
  const note='é'.repeat(1100000)
  await c.save([{id:'a',note},{id:'b',note}],{cursor:2})
  assert.equal((await f.db.keys()).length,3)
  await assert.rejects(c.save([{id:'b',note:note+note}],{cursor:3}),{code:'CATALOG_ROW_TOO_LARGE'})
  const result=await c.load()
  assert.equal(result.state.cursor,2)
  assert.equal(result.rows[1].note.length,note.length)
})

test('Les décisions de groupe résistent au reclassement et aux refus concurrents',async()=>{
  const remote=exchange(), a=await fixture(remote).open(), b=await fixture(remote).open()
  const original={id:'a',title:'Orbite'}
  await a.save([original])
  await a.sync()
  await b.sync()
  await a.save([{...original,tags:{genre:['SF']}}])
  await assert.rejects(a.save([original],{}, {automatic:true}),/protégée/)
  await b.save([{...original,exclusions:{genre:['SF']}}])
  await b.sync()
  assert.equal((await a.sync()).rows[0].conflicts.length,1)
})

test('Projection chiffrée par œuvre, panne de migration et reprise sans perte de décision',async()=>{
  const f=fixture(), c=await f.open()
  const rows=['a','b'].map((id,i)=>({id,group:'Orbite',type:'series',manual:true,
    editorial:{provider:'tvmaze',id:10,poster:'private',episodes:[{number:i+1}],title:'Orbite'}}))
  await c.save(rows,{cursor:2})
  const before=await f.db.keys(), write=f.db.set
  f.db.set=async()=>{throw new DOMException('Full','QuotaExceededError')}
  assert.deepEqual((await c.load()).rows,rows)
  assert.deepEqual(await f.db.keys(),before)
  f.db.set=write
  assert.deepEqual((await c.load()).rows,rows)
  const caches=(await f.db.keys()).filter(id=>!before.includes(id))
  assert.equal(caches.length,1)
  const cipher=f.db._raw.get(caches[0]).active.cipher
  assert.ok(!Buffer.from(cipher).includes('Orbite'))
  assert.deepEqual((await c.load()).rows,rows)
  const correction={...rows[1],title:'Mon titre'}
  await c.save([correction])
  cipher[14]^=1
  assert.deepEqual((await c.load()).rows,[rows[0],correction])
  assert.deepEqual((await c.load()).rows,[rows[0],correction])
})
test('Titre manuel, identité stable et refus concurrent sont protégés',async()=>{
  const remote=exchange(), a=await fixture(remote).open(), b=await fixture(remote).open()
  const editorial={automatic:true,provider:'tvmaze',id:10}
  const row={...film,editorial}
  await a.save([row])
  await a.save([{...row,editorial:{...editorial,genres:['SF']}}],{}, {automatic:true})
  await assert.rejects(a.save([{...row,editorial:{...editorial,id:11}}],{}, {automatic:true}),/protégée/)
  await a.sync()
  await b.sync()
  await a.save([{...row,searchRefused:true}])
  await b.save([{...row,title:'Correction'}])
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.equal(result.searchRefused,true)
  await assert.rejects(a.save([row],{}, {automatic:true}),/protégée/)
})
test('Deux enrichissements concurrents contradictoires restent visibles après réouverture',async()=>{
  const remote=exchange(), fa=fixture(remote), a=await fa.open(), b=await fixture(remote).open()
  const row={id:'a',type:'series',group:'Orbite',editorial:{automatic:true,provider:'tvmaze',id:10}}
  await a.save([row])
  await a.sync()
  await b.sync()
  for(const [client,summary] of [[a,'alpha'],[b,'beta']])
    await client.save([{...row,editorial:{...row.editorial,summary}}],{}, {automatic:true})
  await b.sync()
  await a.sync()
  a.close()
  const restored=await fa.open()
  const [result]=(await restored.load()).rows
  assert.equal(result.review,true)
  assert.deepEqual([result,...result.conflicts].map(r=>r.editorial.summary).sort(),['alpha','beta'])
  assert.deepEqual((await b.sync()).rows,[result])
  await assert.rejects(restored.save([row],{},{automatic:true}),/protégée/)
})

test('Un lot identique ne republie pas la génération et détecte toujours un autre onglet',async()=>{
  const f=fixture(), a=await f.open(), b=await f.open()
  await a.save([film],{cursor:1})
  const snapshot=structuredClone(f.db._raw)
  await a.save([film],{cursor:1},{automatic:true})
  assert.deepEqual(f.db._raw,snapshot)
  await b.load()
  await b.save([],{cursor:2})
  await assert.rejects(a.save([film],{cursor:1},{automatic:true}),/ailleurs/)
})

test('Le stockage revalide les verrous de champ et l’année manuelle avant publication',async()=>{
  const f=fixture(), a=await f.open()
  const editorial={automatic:true,provider:'tvmaze',id:10,summary:'Personnel',fields:{summary:{locked:true}}}
  const row={...film,year:2020,editorial}
  await a.save([row])
  for(const patch of [{year:2021},{editorial:{...editorial,summary:'Autre'}},{editorial:{...editorial,fields:{}}}])
    await assert.rejects(a.save([{...row,...patch}],{},{automatic:true}),/protégée/)
  const enriched={...row,editorial:{...editorial,genres:['SF']}}
  await a.save([enriched],{},{automatic:true})
  assert.deepEqual((await a.load()).rows,[enriched])
})

test('Une réponse simultanée ne rejoint pas automatiquement un épisode réaffecté',async()=>{
  const remote=exchange(), a=await fixture(remote).open(), b=await fixture(remote).open()
  const row={id:'a',type:'series',group:'Orbite',season:1,episodes:[1]}
  await a.save([row])
  await a.sync()
  await b.sync()
  const card={automatic:true,provider:'tvmaze',id:10,episodes:[{season:1,number:1}]}
  await a.save([{...row,editorial:card}],{},{automatic:true})
  await b.save([{...row,manual:true,episodes:[2]}])
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.deepEqual(result.episodes,[2])
  assert.equal(result.editorial,undefined)
  assert.deepEqual(result.conflicts[0].editorial,card)
})

test('Deux vérifications simultanées du même contenu ne créent pas de conflit de date',async()=>{
  const remote=exchange(), a=await fixture(remote).open(), b=await fixture(remote).open()
  const row={id:'a',type:'series',group:'Orbite'}
  await a.save([row])
  await a.sync()
  await b.sync()
  for(const [client,at] of [[a,100],[b,200]]){
    const editorial={automatic:true,provider:'tvmaze',id:10,summary:'Orbite',checkedAt:at,
      fields:{summary:{state:'present',at}}}
    await client.save([{...row,editorial}],{},{automatic:true})
  }
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.equal(result.conflicts,undefined)
  assert.equal(result.editorial.summary,'Orbite')
  assert.deepEqual((await b.sync()).rows,[result])
})

test('T04 · les ajouts complémentaires convergent sur A, B, C hors ordre, même après réouverture',async()=>{
  for(const order of [false,true]){
    const remote=exchange()
    const fa=fixture(remote),a=await fa.open(),b=await fixture(remote).open(),c=await fixture(remote).open()
    const row={id:'a',group:'Orbite',type:'series',editorial:{id:123,provider:'TVmaze',automatic:true}}
    const options={shared:true}
    await a.save([row],{onlineConfig:{automatic:true},savedViews:[{title:'Privé'},{title:'Films',shared:true}]})
    await a.sync(options)
    const received=await b.sync({receiveOnly:true})
    assert.equal(received.sync.shared,true)
    assert.equal(received.state.onlineConfig,undefined)
    assert.deepEqual(received.state.savedViews,[{title:'Films',shared:true}])
    for(const [client,extra] of [[a,{summary:'Nouvelle',cast:[{name:'Ada',role:'Jo'}]}],[b,{genres:['Drame'],cast:[{name:'Ada',role:'Jo',bio:'Née en mai'}]}]])
      await client.save([{...row,editorial:{...row.editorial,...extra}}],{}, {automatic:true})
    for(const client of order?[a,b]:[b,a]) await client.sync(options)
    const [result]=(await a.sync(options)).rows
    assert.deepEqual(result.editorial.genres,['Drame'])
    assert.equal(result.editorial.summary,'Nouvelle')
    assert.deepEqual(result.editorial.cast,[{name:'Ada',role:'Jo',bio:'Née en mai'}])
    assert.equal(result.conflicts,undefined)
    a.close()
    assert.deepEqual((await (await fa.open()).load()).rows,[result])
    assert.deepEqual((await b.sync(options)).rows,[result])
    assert.deepEqual((await c.sync({receiveOnly:true})).rows,[result])
    const count=remote.pages.size
    assert.equal((await c.sync({receiveOnly:true})).sync.unchanged,true)
    assert.equal(remote.pages.size,count)
  }
})
test('T05 · une révocation isole le segment et ses descendants sans bloquer la source autorisée',async()=>{
  const remote=exchange(),fa=fixture(remote),a=await fa.open(),c=await fixture(remote).open()
  await a.save([film,{...film,id:'b'}])
  await a.save([{...film,watched:true},{...film,id:'b',watched:true}])
  const forbidden=a.snapshot()
  fa.ids.delete('b')
  const result=await a.sync({shared:true})
  assert.equal(result.sync.blocked,2)
  assert.equal(result.sync.published,2)
  assert.equal((await a.sync({shared:true})).sync.published,0)
  for(const id of forbidden) assert.ok(!remote.pages.has('catalog/v1/'+id))
  assert.deepEqual((await c.sync({receiveOnly:true})).rows,[{...film,watched:true}])
  fa.ids.add('b')
  await a.sync({shared:true})
  assert.equal((await c.sync({receiveOnly:true})).rows.length,2)
})
test('T02 · changement de tête locale et refus distant sans publication involontaire',async()=>{
  const remote=exchange(), local=fixture(remote),a=await local.open(),b=await local.open(),c=await fixture(remote).open()
  await b.load()
  await a.save([film])
  await a.sync({shared:true})
  const result=await b.sync({receiveOnly:true})
  assert.deepEqual(result.rows,[film])
  assert.equal(result.sync.unchanged,false)
  await c.sync({shared:false})
  assert.equal((await a.sync({shared:true})).sync.shared,false)
  assert.equal((await b.sync({receiveOnly:true})).sync.shared,false)
})

test('Shared settings follow edits and deletions without republishing stale local snapshots',async()=>{
  const remote=exchange(),a=await fixture(remote).open(),b=await fixture(remote).open()
  const view={title:'Films',shared:true,term:'Alpha'}
  await a.save([],{savedViews:[view],excludedFolders:['a']})
  const first=await a.sync({shared:true})
  await b.sync({receiveOnly:true})
  await a.save([],{...first.state,savedViews:[{...view,term:'Beta'}],excludedFolders:[]})
  const second=await a.sync({shared:true})
  const changed=await b.sync({shared:true})
  assert.equal(changed.state.savedViews[0].term,'Beta')
  assert.deepEqual(changed.state.excludedFolders,[])
  await a.save([],{...second.state,savedViews:[]})
  await a.sync({shared:true})
  const count=remote.pages.size
  assert.deepEqual((await b.sync({shared:true})).state.savedViews,[])
  assert.equal(remote.pages.size,count)
})

test('Manual saga order survives a concurrent unrelated edit',async()=>{
  const remote=exchange(),a=await fixture(remote).open(),b=await fixture(remote).open()
  await a.save([film],{})
  await a.sync()
  await b.sync()
  await a.save([{...film,collectionIndex:3}],{})
  await b.save([{...film,watched:true}],{})
  await a.sync()
  assert.deepEqual((await b.sync()).rows,[{...film,collectionIndex:3,watched:true}])
})

test('Deux verrous manuels contradictoires sur une fiche automatique restent à arbitrer',async()=>{
  const remote=exchange(),fa=fixture(remote),a=await fa.open(),b=await fixture(remote).open(),c=await fixture(remote).open()
  const row={id:'a',group:'Orbite',type:'series',editorial:{id:123,provider:'TVmaze',automatic:true}}
  await a.save([row])
  await a.sync()
  await b.sync()
  for(const [client,summary] of [[a,'Alpha'],[b,'Bravo']])
    await client.save([{...row,manual:true,editorial:{...row.editorial,summary,fields:{summary:{locked:true}}}}])
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.equal(result.review,true)
  assert.deepEqual([result,...result.conflicts].map(r=>r.editorial.summary).sort(),['Alpha','Bravo'])
  assert.deepEqual((await b.sync()).rows,[result])
  assert.deepEqual((await c.sync()).rows,[result])
  a.close()
  assert.deepEqual((await (await fa.open()).load()).rows,[result])
})

test('Une absence verrouillée résiste à une fiche automatique concurrente',async()=>{
  const remote=exchange(),a=await fixture(remote).open(),b=await fixture(remote).open()
  const row={id:'a',group:'Orbite',type:'series',editorial:{id:123,provider:'TVmaze',automatic:true}}
  await a.save([row])
  await a.sync()
  await b.sync()
  await a.save([{...row,editorial:{...row.editorial,fields:{summary:{locked:true}}}}])
  await b.save([{...row,editorial:{...row.editorial,summary:'Service',genres:['SF']}}],{},{automatic:true})
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.equal(result.conflicts,undefined)
  assert.equal(result.editorial.summary,undefined)
  assert.equal(result.editorial.fields.summary.locked,true)
  assert.deepEqual(result.editorial.genres,['SF'])
  assert.deepEqual((await b.sync()).rows,[result])
})

test('Deux clients complètent chacun la moitié d’un épisode double et le troisième reçoit une fiche complète',async()=>{
  const remote=exchange(),a=await fixture(remote).open(),b=await fixture(remote).open(),c=await fixture(remote).open()
  const row={id:'a',type:'series',group:'Orbite',season:1,episodes:[1,2],
    editorial:{automatic:true,provider:'TVmaze',id:123,name:'Orbite',fieldCoverage:{episodes:false},coverage:'partial'}}
  await a.save([row])
  await a.sync()
  await b.sync()
  for(const [client,number] of [[a,1],[b,2]]){
    const episodes=[{season:1,number,id:number,showId:123,title:'Volet '+number}]
    await client.save([{...row,editorial:{...row.editorial,episodes}}],{},{automatic:true})
  }
  await b.sync()
  await a.sync()
  for(const client of [a,b,c]){
    const [result]=(await client.sync()).rows
    assert.equal(result.conflicts,undefined)
    assert.deepEqual(result.editorial.episodes.map(ep=>ep.number),[1,2])
    assert.equal(result.editorial.fieldCoverage.episodes,true)
    assert.equal(result.editorial.coverage,undefined)
  }
})

test('Un résumé volontairement absent ne figure pas parmi les métadonnées confirmées après synchronisation',async()=>{
  const remote=exchange(),a=await fixture(remote).open(),b=await fixture(remote).open()
  const row={id:'a',type:'film',group:'Orbite',editorial:{automatic:true,provider:'Wikidata',id:'Q42',fieldCoverage:{summary:false}}}
  await a.save([row])
  await a.sync()
  await b.sync()
  await a.save([{...row,editorial:{...row.editorial,fields:{summary:{locked:true}}}}])
  await b.save([{...row,editorial:{...row.editorial,summary:'Service',genres:['SF'],fieldCoverage:{summary:true,genres:true}}}],{},{automatic:true})
  await b.sync()
  const [result]=(await a.sync()).rows
  assert.equal(result.editorial.summary,undefined)
  assert.equal(result.editorial.fieldCoverage.summary,false)
  assert.equal(result.editorial.fieldCoverage.genres,true)
})
