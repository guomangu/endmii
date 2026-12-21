import test from 'node:test'
import assert from 'node:assert/strict'
import {provider,queryTitle} from '../catalog-online.js'

const ok=()=>Response.json([{show:{id:3,name:'Nord',summary:'<p>Fiction</p>',image:{medium:'https://example.org/a.jpg'}}}])
const skip=async()=>{}
test('T02 — silence local, requête minimale, déduplication et retrait',async()=>{
  let count=0
  const p=provider(async(url,opts)=>{
    count++
    assert.equal(url,'https://api.tvmaze.com/search/shows?q=Nord')
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    assert.equal(opts.referrerPolicy,'no-referrer')
    assert.equal(opts.cache,'no-store')
    return ok()
  },skip)
  for(const name of ['A/B','img0001','https://foo','Nord.mkv','a@b','01234','a'.repeat(121)]) assert.equal(queryTitle(name),'')
  await assert.rejects(p.search('x/y'),{code:'title'})
  assert.equal(count,0)
  const [results]=await Promise.all([p.search('Nord'),p.search('Nord')])
  assert.equal(results[0].poster,null)
  assert.equal(results[0].summary,'Fiction')
  await p.search('Nord')
  assert.equal(count,1)
  p.close()
  await assert.rejects(p.search('Nord'),{code:'cancelled'})
})
test('T08 — retrait pendant une requête et avant la suivante',async()=>{
  let started,count=0
  const ready=new Promise(resolve=>started=resolve)
  const p=provider(async(_,opts)=>{
    count++
    started()
    return new Promise((_,reject)=>opts.signal.onabort=()=>reject(new Error()))
  },skip)
  const tasks=Promise.allSettled([p.search('Nord'),p.search('Sud')])
  await ready
  p.close()
  assert.deepEqual((await tasks).map(x=>x.status),['rejected','rejected'])
  assert.equal(count,1)
})
test('T06 — erreurs bornées et réponse vide',async()=>{
  for(const [status,code,n] of [[429,'limit',1],[403,'denied',1],[503,'network',3],[200,'invalid',1]]){
    let count=0
    const p=provider(async()=>{count++;return new Response('{',{status,headers:{'Content-Type':'application/json','Retry-After':'60'}})},skip)
    await assert.rejects(p.search('Nord'),{code})
    if(status===429||status===403) await assert.rejects(p.search('Sud'),{code})
    assert.equal(count,n)
  }
  assert.deepEqual(await provider(async()=>Response.json([]),skip).search('Nord'),[])
})
test('T06 — origine et taille des affiches',async()=>{
  let calls=0
  const p=provider(async()=>{calls++;return new Response(new Uint8Array(512001),{headers:{'Content-Type':'image/jpeg'}})},skip)
  await assert.rejects(p.poster('https://localhost/a.jpg'),{code:'invalid'})
  await assert.rejects(p.poster('https://static.tvmaze.com/uploads/images/medium_portrait/1/2.jpg'),{code:'invalid'})
  assert.equal(calls,1)
})
test('T06 — dimensions JPEG contrôlées avant décodage',async()=>{
  const {validJpeg}=await import('../catalog-online.js')
  const header=[255,216,255,194,0,8,8,1,39,0,210,3]
  assert.ok(validJpeg(header))
  header[7]=120
  assert.ok(!validJpeg(header))
  assert.ok(!validJpeg(header.slice(0,5)))
})
test('Wikidata — discriminants locaux, crédits bornés, aucun chemin',async()=>{
  const {creditUrl}=await import('../catalog-online.js')
  const api=provider(async(url,{headers})=>{
    const params=new URL(url)
    assert.equal(params.origin,'https://www.wikidata.org')
    assert.match(headers['Api-User-Agent'],/^Endmii\//)
    assert.equal(params.searchParams.get('search'),'Les dunes')
    return Response.json({search:[
      {label:'Les dunes',id:'Q42',description:'film de 1991'},
      {label:'Les dunes',id:'Q52',description:'album de 2020'},
      {label:'Les dunes',id:'Q62',description:'commune française'}
    ]})
  },skip)
  const films=await api.search('Les dunes','film')
  assert.deepEqual(films.map(r=>r.year),['1991'])
  assert.deepEqual((await api.search('Les dunes','music')).map(r=>r.year),['2020'])
  assert.equal(creditUrl({provider:'Wikidata',id:'Q42'}),'https://www.wikidata.org/wiki/Q42')
  assert.equal(creditUrl({provider:'Wikidata',id:'Q42?private'}),'')
})
test('T06 — fermer une fiche ne contourne pas Retry-After',async()=>{
  let calls=0
  const request=async()=>{
    calls++
    return new Response('',{status:429,headers:{'Retry-After':'60'}})
  }
  for(const name of ['Nord','Sud']){
    const api=provider(request,skip)
    await assert.rejects(api.search(name),{code:'limit'})
    api.close()
  }
  assert.equal(calls,1)
})

test('Le choix automatique examine aussi les homonymes au-delà des cinq suggestions',async()=>{
  const results=Array.from({length:7},(_,i)=>({show:{id:i+1,name:i%6?'Voisin '+i:'Rivages'}}))
  const api=provider(async()=>Response.json(results),async()=>{})
  assert.equal((await api.search('Rivages')).length,5)
  const all=await api.search('Rivages','series',{all:true})
  assert.equal(all.filter(item=>item.name==='Rivages').length,2)
  api.close()
})

test('Wikidata · candidat sans libellé, limites et rejet par étape',async()=>{
  const entry={id:'Q42',label:'Orbites',description:'film de 2010'}
  const api=data=>provider(async()=>Response.json(data),skip)
  const items=await api({search:[{id:'Q1'},entry]}).search('Orbites','film')
  assert.deepEqual(items.map(i=>i.id),['Q42'])
  for(const search of [[{id:'bad'},entry],[{id:'Q1',label:2}],Array(21).fill(entry)])
    await assert.rejects(api({search}).search('Orbites','film'),{code:'invalid',stage:'invalidSearch'})
  for(const code of ['ratelimited','maxlag'])
    await assert.rejects(api({error:{code}}).search('Orbites','film'),e=>e.code==='limit'&&e.retryAt>Date.now())
  const film={id:'Q42',provider:'Wikidata'}
  await assert.rejects(api({entities:null}).details(film),{code:'invalid',stage:'invalidEntity'})
  const root={id:'Q42',claims:{P57:[{mainsnak:{datavalue:{value:{id:'Q2'}}}}]}}
  const p=provider(async url=>Response.json(url.includes('claims')?{entities:{Q42:root}}:{}),skip)
  await assert.rejects(p.details(film),{code:'invalid',stage:'invalidLabels'})
})
