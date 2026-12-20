import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {launchFixture} from './launch-fixture.mjs'
import {base,origin,storage,unexpected,objects} from './mock-s3.mjs'

// Real Drive and worker, synthetic journal. Start the loopback server on port 1420.
const browser=await launchFixture({loopback:true})
try{
  const page=await browser.newPage({hasTouch:true,serviceWorkers:'block',viewport:{width:1366,height:900}})
  const poster='https://static.tvmaze.com/uploads/images/medium_portrait/1/10.jpg'
  const jpeg=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=48
    canvas.height=72
    return canvas.toDataURL('image/jpeg').split(',')[1]
  }),'base64')
  let images=0
  const attempts=[], external=[], sync=[]
  const bundle=process.env.CATALOG_WEB_DIR
  const uploadGate=Promise.withResolvers()
  let holding=false, guarded=false
  const forbidden=[]
  let syncing=false, syncingKnowledge=false
  const knowledgeRequests=[]
  let watching=false
  page.on('pageerror',error=>unexpected.push(error.message))
  // A local block decode can bypass the network monitor. Record attempts
  // independently even during ordinary vault unlock and journal publication.
  await page.addInitScript(()=>{
    window.blockReads=0
    // Observe only the number of encrypted outbox commits in this document.
    window.queueCommits=0
    const encrypt=SubtleCrypto.prototype.encrypt
    SubtleCrypto.prototype.encrypt=async function(algorithm,...args){
      const result=await encrypt.call(this,algorithm,...args)
      if(algorithm.additionalData && new TextDecoder().decode(algorithm.additionalData).includes('GUUU-resume-v1|'))
        window.queueCommits++
      return result
    }
    const decrypt=SubtleCrypto.prototype.decrypt
    SubtleCrypto.prototype.decrypt=async function(algorithm,...args){
      if(algorithm.additionalData && /(?:^|\/)data\//.test(new TextDecoder().decode(algorithm.additionalData))){
        window.blockReads++
        throw new Error('Déchiffrement de contenu interdit')
      }
      return decrypt.call(this,algorithm,...args)
    }
  })
  await page.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin===origin && url.pathname.includes('/data/')){
      if(holding && req.method()==='PUT'){
        await uploadGate.promise
        return storage(route)
      }
      if(guarded && req.method()!=='PUT'){
        forbidden.push(req.method())
        return route.abort()
      }
    }
    if(bundle && req.url().startsWith(base)){
      const name=url.pathname.slice('/portable/'.length)||'index.html'
      if(!/^[a-zA-Z0-9._-]+$/.test(name) || name.includes('..')) return route.abort()
      return route.fulfill({path:bundle+'/'+name})
    }
    if(url.origin==='https://www.wikidata.org'){
      external.push(req.url())
      return route.fulfill({json:{search:[{label:'Orbite',id:'Q42',description:'film de 2020'}]},
        headers:{'access-control-allow-origin':'*'}})
    }
    if(req.url()===poster){
      images++
      return route.fulfill({body:jpeg,contentType:'image/jpeg',headers:{'access-control-allow-origin':'*'}})
    }
    if(url.origin==='https://api.tvmaze.com'){
      external.push(req.url())
      return route.fulfill({json:[{show:{id:123,name:'Nord',image:{medium:poster},summary:'<p>Synopsis fictif</p>'}}],headers:{'access-control-allow-origin':'*'}})
    }
    if(watching && url.origin===origin){
      if(syncingKnowledge && (url.searchParams.get('prefix')||url.pathname).includes('/catalog/knowledge-v1/')){
        knowledgeRequests.push(req.method())
        return storage(route)
      }
      if(syncing && (url.searchParams.get('prefix')||url.pathname).includes('/catalog/v1/')){
        sync.push(req.method())
        return storage(route)
      }
      attempts.push(req.method())
      return route.abort()
    }
    return storage(route)
  })
  await page.goto(base)
  async function connect(mode){
    await page.selectOption('#mode',mode)
    for(const [id,value] of Object.entries({url:origin,region:'eu-west-4',username:'demo',
      password:'fictional-secret',accessKey:'example',secretKey:'example-secret'})) await page.fill('#'+id,value)
    await page.click('#connect')
  }
  await connect('create')
  await page.check('#ack')
  await page.click('#continue')
  await page.waitForSelector('#drive')
  const names=['Nord.S01E02.mkv','Nord.S01E01.mkv','Nord.S01E01.fr.srt','Orbite.2020.720p.mkv','Orbite.2020.2160p.mkv']
  await page.click('#import-toggle')
  const picker=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  await (await picker).setFiles(names.map(name=>({name,mimeType:'application/octet-stream',buffer:Buffer.from('test')})))
  for(const name of names) await page.locator('#entries .entry').filter({hasText:name}).first().waitFor()
  assert.ok([...objects.keys()].some(key=>key.includes('/data/')))
  watching=true
  // Isolated positive control. The route aborts before the mocked bucket can respond.
  await page.evaluate(url=>fetch(url).catch(()=>{}),origin+'/data/control')
  assert.deepEqual(attempts.splice(0),['GET'])
  assert.equal(await page.evaluate(async()=>{
    const aad=new TextEncoder().encode('vault/data/test/0')
    await crypto.subtle.decrypt({name:'AES-GCM',additionalData:aad},null,new Uint8Array()).catch(()=>{})
    const n=window.blockReads
    window.blockReads=0
    return n
  }),1)
  // T07: hold only the encrypted PUT, not its queue. Analysis must finish
  // independently and must not include the uncommitted sidecar.
  watching=false
  guarded=true
  holding=true
  if(await page.locator('#upload-files').isHidden()) await page.click('#import-toggle')
  const concurrent=page.waitForEvent('filechooser')
  await page.click('#upload-files')
  const pendingPut=page.waitForRequest(r=>r.method()==='PUT' && r.url().startsWith(origin+'/') && r.url().includes('/data/'))
  const extra='Nord.S01E02.fr.srt'
  await (await concurrent).setFiles({name:extra,mimeType:'application/octet-stream',buffer:Buffer.from('additional')})
  await pendingPut
  await page.waitForSelector('#transfer-list [data-state="running"]',{state:'attached'})
  watching=true
  await page.click('#catalog-start')
  const progress=page.locator('#catalog-progress')
  await progress.getByText(/Analyse terminée/).waitFor()
  await progress.getByText(/\b1 annexe/).waitFor()
  assert.equal(await page.locator('#entries .entry').filter({hasText:extra}).count(),0)
  assert.deepEqual(attempts,[])
  holding=false
  watching=false
  // Wait for the Drive's post-upload journal poll, which is independent
  // of the catalogue and can finish after the new row first appears.
  // Source GET/HEAD/decrypt are still forbidden throughout this interval.
  await page.evaluate(()=>{
    const label=document.getElementById('perf-index-status')
    window.afterUpload=new Promise(resolve=>{
      const observer=new MutationObserver(()=>{
        if(/À jour|Contrôle complet requis/.test(label.textContent)){
          observer.disconnect()
          resolve()
        }
      })
      observer.observe(label,{childList:true})
    })
  })
  uploadGate.resolve()
  await page.locator('#entries .entry').filter({hasText:extra}).first().waitFor()
  await page.waitForFunction(()=>window.afterUpload.then(()=>true),null,{timeout:10000})
  names.push(extra)
  watching=true
  await progress.getByText('Voir dans Médias').click()
  const home=page.locator('#catalog-home')
  const nord=home.locator('.mc-card').filter({hasText:'Nord'})
  await nord.waitFor()
  assert.equal(await home.locator('.mc-card').count(),2)
  assert.match(await nord.innerText(),/2 fichiers/)
  await progress.getByText('Fermer',{exact:true}).click()
  await mkdir('target/catalog',{recursive:true})
  for(const width of [1366,1920,768,390,360]){
    await page.setViewportSize({width,height:width<500?800:900})
    await nord.hover()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'Débordement à '+width)
    if([1366,360].includes(width)){
      await home.evaluate(el=>el.scrollIntoView({block:'start'}))
      await page.screenshot({path:'target/catalog/media-'+width+'.png'})
    }
  }
  await nord.focus()
  await page.keyboard.press('Enter')
  await home.getByText(/Saison 1 · 2 source/).waitFor()
  await home.getByText('← Retour',{exact:true}).click()
  assert.ok(await nord.evaluate(el=>el===document.activeElement))
  await home.getByRole('button',{name:'Bibliothèque'}).click()
  await home.locator('summary').filter({hasText:'Sélectionner plusieurs fichiers'}).click()
  for(const name of names.slice(0,2)) await home.getByLabel(name).check()
  await home.getByText('Corriger la sélection (2)').click()
  await home.getByLabel('Titre',{exact:true}).fill('Nord corrigé')
  const shift=home.getByLabel('Décaler les épisodes ou pistes')
  await shift.fill('-1')
  await home.getByText('Prévisualiser').click()
  const preview=home.locator('.mc-preview')
  assert.equal(await preview.locator('input:disabled').count(),1)
  await preview.getByText(/Numéro hors limites/).waitFor()
  await shift.fill('10')
  await home.getByText('Prévisualiser').click()
  assert.equal(await preview.locator('input:checked').count(),2)
  for(const episode of [1,2]){
    const label=preview.locator('label').filter({hasText:'S01E0'+episode})
    assert.ok((await label.innerText()).includes('Ép. '+episode+' → Nord corrigé · S1 · Ép. '+(episode+10)))
  }
  await home.getByText('Valider le classement').click()
  await home.locator('.mc-card').filter({hasText:'Nord corrigé'}).waitFor()
  await home.getByText('Annuler la modification').click()
  await nord.waitFor()
  await nord.click()
  page.once('dialog',dialog=>dialog.accept())
  await home.getByText('Retirer de Médias',{exact:true}).first().click()
  await home.getByText('Retraits de Médias · 1',{exact:true}).click()
  const restore=home.getByRole('button',{name:/^Rétablir · Nord/})
  assert.ok(names.slice(0,2).includes((await restore.innerText()).replace('Rétablir · ','')))
  await restore.click()
  await home.getByText('Retraits de Médias · 1',{exact:true}).waitFor({state:'detached'})
  await nord.waitFor()
  assert.match(await nord.innerText(),/2 fichiers/)
  for(const enable of [false,true]){
    await page.click('#nav-settings')
    const category=page.locator('#category-appearance')
    if(!await category.evaluate(el=>el.open)) await category.locator('summary').click()
    await page.locator('#catalog-enable').setChecked(enable)
    await page.click('#nav-media')
    if(enable) await nord.waitFor()
    else {
      assert.ok(await home.isHidden())
      await page.locator("#catalog-turn-on").waitFor()
      await page.click("#catalog-files")
      await page.locator("#entries .entry").first().waitFor()
    }
  }
  assert.deepEqual(external,[])
  // A01/A06: local filtering cannot turn a name hint into a measured resolution.
  await home.getByText('Filtres de bibliothèque',{exact:true}).click()
  const byFile=home.getByLabel('Par fichier',{exact:true})
  await byFile.check()
  const measured=home.getByLabel('Résolution mesurée',{exact:true})
  await measured.fill('4K')
  await home.getByText('Aucun résultat dans cette rubrique.',{exact:true}).waitFor()
  await measured.fill('')
  await home.locator('.mc-card').filter({hasText:names[0]}).first().waitFor()
  await byFile.uncheck()
  await home.getByText('Filtres de bibliothèque',{exact:true}).click()
  await nord.waitFor()
  const plan=home.locator('details.mc-config').filter({has:page.getByText('Plan et suivi',{exact:true})})
  const togglePlan=plan.getByText('Plan et suivi',{exact:true})
  await togglePlan.click()
  await plan.getByText(/De 0 à 0 appels de métadonnées/).waitFor()
  await plan.getByText('TVmaze · mode local',{exact:true}).waitFor()
  await plan.getByText('AniList · indisponible',{exact:true}).waitFor()
  await plan.getByText('MusicBrainz · indisponible',{exact:true}).waitFor()
  await plan.getByRole('button',{name:'Gérer les sources'}).click()
  assert.deepEqual(external,[])
  assert.equal(images,0)
  assert.ok(await home.getByText('Proposer les recherches en ligne').isVisible())
  await home.getByText('Proposer les recherches en ligne').click()
  await home.getByText('Fiches et illustrations en ligne',{exact:true}).waitFor()
  await page.setViewportSize({width:1366,height:900})
  await togglePlan.click()
  await plan.getByText('TVmaze · autorisé',{exact:true}).waitFor()
  await plan.getByText('Wikidata · autorisé',{exact:true}).waitFor()
  await plan.getByText('BnF SRU · non autorisé',{exact:true}).waitFor()
  await plan.getByRole('button',{name:'Gérer les sources'}).click()
  await home.getByLabel(/^BnF SRU ·/).check()
  await home.getByText('Appliquer les limites et autorisations').click()
  await home.locator('details[open] > summary').filter({hasText:'Fiches et illustrations en ligne'}).waitFor({state:'hidden'})
  await togglePlan.click()
  await plan.getByText('BnF SRU · autorisé',{exact:true}).waitFor()
  await plan.getByText(/4 fichiers · 2 groupes/).waitFor()
  // Two groups at the standard profile ceiling of three calls each.
  await plan.getByText(/De 0 à 6 appels de métadonnées/).waitFor()
  await plan.getByText('Départs HTTP',{exact:true}).waitFor()
  await plan.screenshot({path:'target/catalog/plan.png'})
  assert.deepEqual(external,[])
  const selected=plan.getByLabel(/TVmaze · Nord · 2 fichier/)
  await selected.check()
  assert.ok(!await plan.getByLabel(/Wikidata · Orbite · 2 fichier/).isChecked())
  await plan.getByText('Autoriser les demandes cochées',{exact:true}).click()
  await plan.getByText('Demandes traitées · 1 / 1').waitFor()
  await plan.getByText('Synopsis fictif').waitFor()
  await plan.getByText('Associer à ce groupe').waitFor()
  assert.deepEqual(external,['https://api.tvmaze.com/search/shows?q=Nord'])
  await togglePlan.click()
  // Explicitly permit an offline retry. A cached candidate is not a decision.
  const queue=plan.locator('details.mc-deferred')
  async function showQueue(){
    if(!await plan.evaluate(node=>node.open)) await togglePlan.click()
    if(!await queue.evaluate(node=>node.open)) await queue.getByText('Recherches différées',{exact:true}).click()
  }
  await page.context().setOffline(true)
  await page.waitForFunction(()=>!navigator.onLine)
  for(const cancellation of ['Annuler cette recherche','Annuler toutes les recherches',null]){
    await nord.click()
    await home.getByText('Compléter en ligne',{exact:true}).click()
    await home.getByText('Autoriser avec reprise automatique',{exact:true}).click()
    await home.getByText('Recherche enregistrée dans Plan et suivi.',{exact:true}).waitFor()
    await showQueue()
    await queue.getByText('En attente',{exact:true}).waitFor()
    await queue.getByText(/Nord · tvmaze/i).waitFor()
    assert.equal(external.length,1)
    if(cancellation){
      await queue.getByText(cancellation,{exact:true}).click()
      await queue.getByText(/^0 demande/).waitFor()
      await togglePlan.click()
      await home.getByText('← Retour',{exact:true}).click()
    }
  }
  await page.click('#lock')
  await page.waitForSelector('#access')
  assert.equal(await home.textContent(),'')
  assert.deepEqual(attempts,[])
  assert.equal(await page.evaluate(()=>window.blockReads),0)
  watching=false
  await page.context().setOffline(false)
  await page.reload()
  await connect('login')
  await page.waitForSelector('#drive')
  watching=true
  // Running and done must both be committed before opening the Media view.
  await page.waitForFunction(()=>window.queueCommits>=2,null,{timeout:10000})
  await page.click('#nav-media')
  await nord.waitFor()
  await showQueue()
  await plan.getByText('BnF SRU · autorisé',{exact:true}).waitFor()
  await plan.getByText('TVmaze · autorisé',{exact:true}).waitFor()
  await queue.getByText('Terminée',{exact:true}).waitFor()
  await queue.getByRole('button',{name:'Associer ce résultat',exact:true}).waitFor()
  assert.deepEqual(external,['https://api.tvmaze.com/search/shows?q=Nord'])
  await queue.getByText('Effacer cette recherche',{exact:true}).click()
  await queue.getByText(/^0 demande/).waitFor()
  await togglePlan.click()
  await nord.click()
  assert.equal(await home.getByText('Synopsis fictif').count(),0)
  await home.getByText('Compléter en ligne').click()
  assert.equal(external.length,1)
  await home.getByText('Autoriser cette recherche').click()
  await home.getByText('Associer cette fiche à la série').waitFor()
  await home.getByText('Retirer l’autorisation').click()
  assert.equal(await home.getByText('Synopsis fictif').count(),0)
  await home.getByText('Compléter en ligne').click()
  await home.getByText('Autoriser cette recherche').click()
  assert.equal(images,0)
  await home.getByText('Charger cette affiche depuis TVmaze').click()
  await home.getByText('Affiche enregistrée sur cet appareil.',{exact:true}).waitFor()
  assert.equal(images,1)
  await home.getByText('Associer cette fiche à la série').click()
  await nord.click()
  await home.getByText('Synopsis fictif').waitFor()
  assert.deepEqual(external,['https://api.tvmaze.com/search/shows?q=Nord'])
  await home.getByText('← Retour',{exact:true}).click()
  const manage=home.locator('details.mc-manage')
  const openManagement=async()=>{if(!await manage.evaluate(node=>node.open)) await manage.locator('summary').first().click()}
  await openManagement()
  syncingKnowledge=true
  await home.getByRole('button',{name:'Partager les fiches téléchargées entre mes appareils',exact:true}).click()
  await home.getByText(/importées · [1-9]\d* exportées · \d+ purgées/).waitFor()
  syncingKnowledge=false
  assert.ok(knowledgeRequests.includes('GET') && knowledgeRequests.includes('PUT'))
  const segments=[...objects].filter(([name])=>name.includes('/catalog/knowledge-v1/'))
  assert.ok(segments.length>0)
  for(const [name,data] of segments){
    assert.match(name,/catalog\/knowledge-v1\/\d+\/[a-f0-9]{64}$/)
    assert.ok(!data.includes('Synopsis fictif')&&!data.includes('Nord')&&!data.includes('api.tvmaze.com'))
  }
  assert.equal(external.length,1)
  await openManagement()
  syncing=true
  await home.getByText('Synchroniser mes classements',{exact:true}).click()
  await home.getByText('Synchronisation terminée').waitFor()
  syncing=false
  assert.ok(sync.includes('PUT'))
  for(const [name,data] of objects) if(name.includes('/catalog/v1/')){
    assert.match(name,/catalog\/v1\/[a-f0-9]{64}$/)
    assert.ok(!data.includes('Synopsis fictif')&&!data.includes('Nord'))
  }
  await page.click('#nav-files')
  for(const name of names) await page.locator('#entries .entry').filter({hasText:name}).first().waitFor()
  assert.deepEqual(attempts,[])
  await page.click('#lock')
  await page.waitForSelector('#access')
  assert.equal(await home.textContent(),'')
  assert.equal(await progress.textContent(),'')
  watching=false
  assert.equal(await page.evaluate(()=>window.blockReads),0)
  await page.reload()
  await connect('login')
  await page.waitForSelector('#drive')
  watching=true
  await page.click('#nav-media')
  await nord.click()
  await home.getByText('Synopsis fictif').waitFor()
  assert.equal(external.length,1)
  const cached=home.locator('.mc-feature img')
  await cached.waitFor()
  assert.equal(await cached.evaluate(img=>img.naturalWidth),48)
  assert.equal(images,1)
  const feature=home.locator('.mc-feature')
  const sources=feature.getByText('Informations et sources',{exact:true})
  await sources.click()
  await feature.locator('dd').filter({hasText:/^TVmaze$/i}).waitFor()
  await feature.screenshot({path:'target/catalog/fiche.png'})
  await sources.click()
  await page.setViewportSize({width:360,height:800})
  // A reidentification preview must not silently overwrite validated metadata.
  const action=name=>home.getByRole('button',{name,exact:true})
  await action('Réidentifier').click()
  await home.getByText('Réidentifier · 2 proposition(s)',{exact:true}).waitFor()
  assert.equal(await home.locator('.mc-proposals input:checked').count(),0)
  assert.ok(await action('Remplacer les associations (0)').isDisabled())
  await home.locator('.mc-proposals input').first().check()
  assert.ok(await action('Remplacer les associations (1)').isEnabled())
  await action('Annuler').click()
  await home.getByText('Synopsis fictif').waitFor()
  await action('Ajouter à la file').click()
  await action('Ajouter à la file').click()
  await home.getByText('File de lecture · 2',{exact:true}).click()
  await action('Retirer · '+names[0]).click()
  await home.getByText('File de lecture · 1',{exact:true}).click()
  await action('Vider la file').click()
  assert.equal(await home.getByText(/File de lecture ·/).count(),0)
  await home.getByText('Confidentialité du dossier').first().click()
  await action('Exclure ce dossier des recherches en ligne').click()
  await home.getByText('Recherche en ligne désactivée pour ce dossier.').waitFor()
  assert.equal(await action('Compléter en ligne').count(),0)
  await home.getByText('Confidentialité du dossier').first().click()
  await action('Autoriser les demandes pour ce dossier').click()
  await action('Compléter en ligne').waitFor()
  assert.equal(external.length,1)
  await home.getByText('← Retour',{exact:true}).click()
  const film=home.locator('.mc-card').filter({hasText:'Orbite'})
  await film.click()
  await home.getByText('Compléter en ligne').click()
  assert.equal(external.length,1)
  await home.getByText('Autoriser cette recherche').click()
  await home.getByText('Associer cette fiche',{exact:true}).click()
  await film.click()
  await home.getByText('Wikidata · CC0',{exact:true}).waitFor()
  assert.equal(external.length,2)
  assert.equal(new URL(external[1]).searchParams.get('search'),'Orbite')
  assert.deepEqual(attempts,[])
  await action('← Retour').click()
  // T11: real touch events and visual-viewport zoom, not physical hardware.
  // Loaded app only: this does not assert offline installation or a cold start.
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride',{mobile:true,width:360,height:800,deviceScaleFactor:2})
  assert.ok(await page.evaluate(()=>navigator.maxTouchPoints>0 && matchMedia('(pointer:coarse)').matches))
  await page.context().setOffline(true)
  await page.waitForFunction(()=>!navigator.onLine)
  await nord.tap()
  await home.getByText(/Saison 1 · 2 source/).waitFor()
  await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:2})
  await page.waitForFunction(()=>Math.abs(visualViewport.scale-2)<0.01)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const back=home.getByText('← Retour',{exact:true})
  // Bring the target into the magnified visual viewport before tapping.
  await back.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
  assert.ok(await back.evaluate(el=>{
    const r=el.getBoundingClientRect()
    return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el
  }))
  const tap=await back.evaluate(el=>{
    const rect=el.getBoundingClientRect()
    const {offsetLeft,offsetTop,width,height}=visualViewport
    const x=rect.x+rect.width/2-offsetLeft, y=rect.y+rect.height/2-offsetTop
    return {x,y,width,height}
  })
  assert.ok(tap.x>0&&tap.y>0&&tap.x<tap.width&&tap.y<tap.height)
  await page.touchscreen.tap(tap.x,tap.y)
  await nord.waitFor()
  await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:1})
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await cdp.detach()
  await page.setViewportSize({width:360,height:800})
  assert.equal(external.length,2)
  assert.deepEqual(attempts,[])
  assert.equal(await page.evaluate(()=>window.blockReads),0)
  assert.deepEqual(forbidden,[])
  assert.deepEqual(unexpected,[])
  console.log('Catalogue Chromium — témoin intercepté, 0 lecture source pendant analyse et navigation, 5 largeurs, tactile hors ligne à 200 %, retour clavier, correction collective annulée, désactivation et réactivation, 6 originaux avec import concurrent, retrait du consentement, verrouillage et réouverture.')
}finally{await browser.close()}
