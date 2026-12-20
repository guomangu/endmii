import assert from 'node:assert/strict'
import {readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {launchFixture} from './launch-fixture.mjs'

const dir=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const names=await readdir(dir)
const modules=['catalog-additional.js','catalog-transport.js'].map(name=>names.find(n=>n===name||n.endsWith('-'+name)))
assert.ok(modules.every(Boolean))
const origin='http://127.0.0.1:1420'
const destination='https://music.apple.com/fr/album/mozart-best-of/591841148'
const mbid='b8f1b3cd-315a-4af6-bf5d-85afa84953a2'
const album={wrapperType:'collection',collectionType:'Album',collectionName:'Mozart',collectionId:591841148,
  collectionViewUrl:destination+'?uo=4'}
const sent=[],unexpected=[]
const browser=await launchFixture({loopback:true})
try{
  const context=await browser.newContext({serviceWorkers:'block'})
  await context.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url()), name=url.pathname.slice(1)
    if(url.origin===origin){
      if(!name) return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Boutique</title>'})
      if(/^[a-z0-9-]+\.js$/.test(name)&&names.includes(name)) return route.fulfill({path:dir+'/'+name})
    }
    if(url.origin==='https://itunes.apple.com'&&url.pathname==='/search'&&req.method()==='GET'){
      sent.push(req.url())
      const result=sent.length===1?album:{...album,collectionViewUrl:'https://music.apple.com.invalid/fr/album/mozart/591841148',
        artworkUrl100:'https://invalid.invalid/cover.jpg',previewUrl:'https://invalid.invalid/sample.mp3'}
      return route.fulfill({headers:{'access-control-allow-origin':'*'},contentType:'text/javascript',
        body:JSON.stringify({resultCount:1,results:[result]})})
    }
    unexpected.push(req.url())
    return route.abort()
  })
  const page=await context.newPage()
  page.on('pageerror',error=>unexpected.push(error.message))
  await page.goto(origin)
  await page.evaluate(async({modules,mbid})=>{
    const [{additionalPanel,providerMatrix},{configureOnline,onlineRequest,enabled}]=await Promise.all(modules.map(name=>import('/'+name)))
    const ctrl=new AbortController()
    window.saved=0
    const session={id:'shop-test',signal:ctrl.signal,access:'owner',
      openCatalogKnowledge(){window.saved++;throw Error('Persistent response forbidden')}}
    const request=spec=>onlineRequest(session,{...spec,taskId:'shop',groupId:'album'})
    const allow=()=>true
    window.show=(providers,id=mbid)=>{
      window.dispose?.()
      document.body.replaceChildren()
      configureOnline(session,{enabled:providers.length>0,profile:'standard',providers})
      window.dispose=additionalPanel(document.body,{kind:'music',title:'Mozart',signal:ctrl.signal,
        allowed:allow,enabled:name=>enabled(session,name),request,accept:()=>window.saved++,
        existing:{provider:'MusicBrainz',id,coverArt:{front:true,back:false,count:1}}})
    }
    window.revoke=()=>ctrl.abort()
    if(providerMatrix.find(p=>p.id==='anilist')?.enabled!==false) throw Error('AniList must be disabled')
    show([])
  },{modules,mbid})
  const button=name=>page.getByRole('button',{name,exact:true})
  const launch=button('Consulter iTunes France'), consent=button('Autoriser cette recherche iTunes')
  const clear=button('Arrêter et effacer')
  assert.equal(await page.locator('a,button').count(),0)
  await page.evaluate(()=>show(['anilist','coverart'],'../../unsafe'))
  assert.equal(await page.locator('a,button').count(),0)
  await page.evaluate(()=>show(['itunes','coverart']))
  await page.getByText('Cover Art Archive · 1 image(s) · Recto · oui · Verso · non',{exact:true}).waitFor()
  const covers=page.getByText('Voir les pochettes sur MusicBrainz',{exact:true})
  assert.equal(await covers.getAttribute('href'),'https://musicbrainz.org/release/'+mbid+'/cover-art')
  assert.equal(await covers.getAttribute('referrerpolicy'),'no-referrer')
  await launch.click()
  await clear.click()
  await launch.click()
  assert.deepEqual(sent,[])
  await consent.click()
  const link=page.locator('a').filter({hasText:'Mozart'})
  await link.waitFor({timeout:8000})
  assert.equal(await link.getAttribute('href'),destination)
  assert.equal(await link.getAttribute('rel'),'noopener noreferrer')
  assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer')
  assert.equal(await page.locator('img,video,audio,source').count(),0)
  const expected='https://itunes.apple.com/search?term=Mozart&media=music&entity=album&country=FR&limit=5'
  assert.deepEqual(sent,[expected])
  await clear.click()
  assert.equal(await link.count(),0)
  // Repeating the explicit lookup must not reuse a stored result. The second
  // fixture returns a similar-looking host and untrusted promotional assets.
  await launch.click()
  await consent.click()
  await page.getByText('Aucun résultat compatible.',{exact:true}).waitFor({timeout:12000})
  assert.deepEqual(sent,[expected,expected])
  assert.equal(await page.locator('img,video,audio,source').count(),0)
  assert.equal(await page.locator('a').count(),1)
  await page.evaluate(()=>revoke())
  assert.equal(await page.locator('a,button').count(),0)
  assert.equal(await page.evaluate(()=>saved),0)
  assert.deepEqual(unexpected,[])
  console.log('iTunes simulé · deux consentements, liens temporaires, destination hostile refusée, zéro image ou extrait. MusicBrainz sans requête.')
}finally{await browser.close()}
