import assert from 'node:assert/strict'
import {readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launchFixture} from './launch-fixture.mjs'

const dir=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const names=await readdir(dir)
const asset=name=>names.find(n=>n===name||n.endsWith('-'+name))
const modules=[asset('catalog-store.js'),asset('local-index.js')]
assert.ok(modules.every(Boolean))
const browser=await launchFixture({loopback:true})
try{
  const context=await browser.newContext({serviceWorkers:'block'})
  const origin='http://127.0.0.1:1420'
  await context.route('**/*',route=>{
    const url=new URL(route.request().url()), name=url.pathname.slice(1)
    if(url.origin!==origin) return route.abort()
    if(!name) return route.fulfill({contentType:'text/html',body:'<!doctype html><title>IDB</title>'})
    if(!/^[a-z0-9-]+\.js$/.test(name)) return route.abort()
    return route.fulfill({path:dir+'/'+name})
  })
  const sent=[]
  await context.route(/^https:\/\//,route=>{
    const url=new URL(route.request().url())
    sent.push(url.host)
    const headers={'access-control-allow-origin':'*'}
    if(url.host==='catalogue.bnf.fr') return route.fulfill({headers,contentType:'text/xml',body:
      '<searchRetrieveResponse><numberOfRecords>1</numberOfRecords><records><record><recordData><dc>'+
      '<identifier>http://catalogue.bnf.fr/ark:/12148/cb12345678g</identifier><title>Le Nord</title>'+
      '<creator>Test</creator><date>2020</date></dc></recordData></record></records></searchRetrieveResponse>'})
    if(url.host==='openlibrary.org') return route.fulfill({headers,json:{numFound:1,docs:[
      {key:'/works/OL12W',title:'Le Nord',first_publish_year:2020}]}})
    if(url.host==='api.openopus.org') return route.fulfill({headers,json:{status:{success:'true'},composers:[
      {id:'196',complete_name:'Wolfgang Amadeus Mozart',birth:'1756-01-01',portrait:'https://invalid.invalid/'}]}})
    if(url.host==='musicbrainz.org'&&url.searchParams.get('inc')==='recordings')
      return route.fulfill({headers,json:{id:'00000000-0000-0000-0000-000000000001',title:'Album',
        media:[{position:1,tracks:[{position:1,title:'Prélude'}]}]}})
    if(url.host==='musicbrainz.org') return route.fulfill({headers,json:{releases:[
      {id:'00000000-0000-0000-0000-000000000001',title:'Album',country:'FR'}]}})
    return route.abort()
  })
  const page=await context.newPage()
  await page.goto(origin)
  await page.evaluate(async files=>{
    const [special,transport,knowledge,backend]=await Promise.all(files.map(name=>import('/'+name)))
    const {configureOnline,onlineRequest}=transport
    const ctrl=new AbortController()
    const identity={origin:location.origin,prefix:'test',profileId:'synthetic'}
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const db=backend.createMemoryIndexBackend()
    const session={id:'synthetic',signal:ctrl.signal,access:'owner',
      openCatalogKnowledge:()=>knowledge.createKnowledge(session,key,identity,db)}
    const providers=['openlibrary','bnf','openopus','musicbrainz']
    configureOnline(session,{enabled:true,profile:'standard',providers})
    const request=spec=>onlineRequest(session,{...spec,taskId:'task',groupId:spec.provider})
    window.chosen=[]
    window.show=kind=>{
      document.body.replaceChildren()
      const save=item=>window.chosen.push(item)
      special.specialistPanel(document.body,{kind,title:'Le Nord',composer:'Mozart',accept:save,acceptComposer:save,
        signal:ctrl.signal,enabled:id=>providers.includes(id),request,allowed:()=>true})
    }
    for(const bad of ['<!DOCTYPE x><x/>','<x/>','<searchRetrieveResponse><diagnostic/></searchRetrieveResponse>']){
      let blocked=false
      try{special.parseSru(bad)}catch{blocked=true}
      if(!blocked) throw Error('XML accepted')
    }
    window.show('audiobook')
  },['catalog-specialists.js','catalog-transport.js','catalog-knowledge.js','local-index.js'].map(asset))
  async function pick(name,composer=false){
    await page.locator('summary').filter({hasText:name}).click()
    await page.getByText('Autoriser cette recherche sur '+name,{exact:true}).click()
    if(name==='MusicBrainz'){
      await page.getByText('Demander les pistes de cette édition à MusicBrainz').click()
      await page.getByText('1.1 · Prélude',{exact:true}).waitFor({timeout:5000})
    }
    await page.getByRole('button',{name:composer?'Confirmer le compositeur':'Associer cette notice',exact:true}).click({timeout:6000})
  }
  assert.equal(sent.length,0)
  await pick('BnF')
  await pick('Open Library')
  await page.evaluate(()=>show('music'))
  assert.equal(await page.locator('summary').filter({hasText:'MusicBrainz'}).count(),0)
  await pick('Open Opus',true)
  await page.evaluate(()=>{
    // Simulate only the GTK capability. The real GTK identification is tested in Rust.
    window.guuuCatalogSegments=true
    Object.defineProperty(navigator,'userAgent',{value:'Endmii/0.1.0 (https://github.com/guomangu/endmii)'})
    show('music')
  })
  await pick('MusicBrainz')
  await page.evaluate(()=>show('audiobook'))
  await pick('BnF')
  assert.deepEqual(sent,['catalogue.bnf.fr','openlibrary.org','api.openopus.org','musicbrainz.org','musicbrainz.org'])
  assert.deepEqual(await page.evaluate(()=>chosen[3].tracks),['1.1 · Prélude'])
  assert.deepEqual(await page.evaluate(()=>chosen.map(x=>x.provider)),['BnF','Open Library','Open Opus','MusicBrainz','BnF'])
  console.log('Quatre connecteurs simulés, zéro appel au rendu, seconde consultation BnF locale.')
}finally{await browser.close()}
