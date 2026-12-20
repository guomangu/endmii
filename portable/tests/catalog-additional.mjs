import {test} from 'node:test'
import assert from 'node:assert/strict'
import {frenchIntro,seriesOptions,providerMatrix,wikipediaCredit} from '../catalog-additional.js'

const linked={entities:{Q84:{id:'Q84',sitelinks:{frwiki:{title:'Londres'}}}}}
const page={pageid:123,ns:0,pageprops:{wikibase_item:'Q84'},extract:'Une ville.'}
const result=p=>({query:{pages:[p]}})
test('Les options ponctuelles excluent AniList et MusicBrainz hors GTK',()=>{
  assert.equal(providerMatrix.length,10)
  assert.deepEqual(providerMatrix.filter(p=>p.enabled).map(p=>p.id),['tvmaze','wikidata','wikipedia','itunes','coverart','openopus','openlibrary','bnf'])
})
test('Identité confirmée, origine fixe et conservation interdite sur no-store',async()=>{
  for(const policy of ['no-store','public']){
    let calls=0
    const info=await frenchIntro('Q84',async({url,provider},init)=>{
      assert.equal(init.redirect,'error')
      assert.equal(init.credentials,'omit')
      const u=new URL(url)
      assert.equal(u.host,calls?'fr.wikipedia.org':'www.wikidata.org')
      assert.equal(provider,calls?'wikipedia':'wikidata')
      assert.equal(calls?u.searchParams.get('titles'):u.searchParams.get('ids'),calls?'Londres':'Q84')
      return Response.json(calls++?result(page):linked,{headers:{'Cache-Control':policy}})
    },()=>true)
    assert.equal(info.save,policy==='public')
    assert.equal(calls,2)
    assert.equal(info.fields.biography,page.extract)
    assert.equal(wikipediaCredit({...info.fields,provider:'Wikidata',id:'Q2'}),null)
  }
})
test('Renvoi divergent, homonymie, absence et retrait du consentement',async()=>{
  for(const p of [{...page,pageprops:{wikibase_item:'Q2'}},{...page,pageprops:{...page.pageprops,disambiguation:''}},null]){
    let count=0
    await assert.rejects(frenchIntro('Q84',async()=>Response.json(count++?result(p):linked),()=>true))
  }
  let calls=0
  await assert.rejects(frenchIntro('Q84',async()=>{calls++;return Response.json(linked)},()=>!calls))
  assert.equal(calls,1)
})
test('Alternative ponctuelle sans mélange entre adaptations et films',async()=>{
  let calls=0
  const send=async()=>{calls++;return Response.json({search:[
    {id:'Q42',label:'Nord',description:'série télévisée'},
    {id:'Q21',label:'Nord',description:'film de 1997'}
  ]})}
  for(const name of ['a/b','image.jpg','a'.repeat(48),'01234']) await assert.rejects(seriesOptions(name,send))
  assert.equal(calls,0)
  assert.deepEqual((await seriesOptions('Nord',send)).items.map(item=>item.id),['Q42'])
  assert.equal(calls,1)
})
