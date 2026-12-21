import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {launchFixture} from './launch-fixture.mjs'
import {base,origin,storage,unexpected,objects} from './mock-s3.mjs'

// Real Drive and worker, synthetic journal. Start the loopback server on port 1420.
const browser=await launchFixture({loopback:true})
try{
  const page=await browser.newPage({hasTouch:true,serviceWorkers:'block',viewport:{width:1366,height:900}})
  const attempts=[]
  const bundle=process.env.CATALOG_WEB_DIR
  const uploadGate=Promise.withResolvers()
  let holding=false, guarded=false
  const forbidden=[]
  let watching=false,consented=false
  page.on('pageerror',error=>unexpected.push(error.message))
  // A local block decode can bypass the network monitor. Record attempts
  // independently even during ordinary vault unlock and journal publication.
  await page.addInitScript(()=>{
    window.blockReads=0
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
    if(url.origin!==origin && !req.url().startsWith(base)){
      forbidden.push(url.origin)
      return route.abort()
    }
    if(watching && url.origin===origin){
      // A scan refreshes the journal and exchanges encrypted catalogue pages.
      // Keep blocking Drive writes, content reads and arbitrary vault objects.
      const key=url.searchParams.get('prefix')||url.pathname
      if(req.method()==='GET'&&/\/journal\//.test(key)) return storage(route)
      if(['GET','PUT'].includes(req.method())&&/\/catalog\/(settings-v1|v1)\//.test(key)) return storage(route)
      if(consented&&req.method()==='GET'&&/\/catalog\/knowledge-v1\//.test(key)) return storage(route)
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
  await progress.getByText('Rester hors ligne',{exact:true}).click()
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
  assert.match(await nord.innerText(),/2 épisodes/)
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
  assert.equal(await home.locator('.mc-manage,.mc-proposals').count(),0)
  assert.equal(await home.getByText('Plan et suivi',{exact:true}).count(),0)
  const manage=home.getByRole('button',{name:'Gérer la bibliothèque',exact:true})
  await manage.click()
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
  if(await manage.isVisible()) await manage.click()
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
  await nord.click()
  await home.getByText('Confidentialité du dossier').first().click()
  await home.getByRole('button',{name:'Exclure ce dossier des recherches en ligne'}).first().click()
  await home.getByRole('button',{name:'Autoriser les demandes pour ce dossier',includeHidden:true}).first().waitFor({state:'attached',timeout:5000})
  await home.getByText('← Retour',{exact:true}).click()
  await home.getByText('Identifier mes médias',{exact:true}).click()
  consented=true
  await home.getByText('Autoriser les fiches automatiques',{exact:true}).click()
  await home.locator('.mc-auto').filter({hasText:/0 requête API · 0 fiche/}).waitFor({timeout:15000})
  assert.deepEqual(forbidden,[])
  await home.getByText('Fiches et illustrations en ligne',{exact:true}).click()
  await home.getByRole('button',{name:'Désactiver les associations automatiques'}).click()
  await home.getByText('Identifier mes médias',{exact:true}).waitFor()
  consented=false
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
  await home.getByText(/Saison 1 · 2 source/).waitFor()
  const action=name=>home.getByRole('button',{name,exact:true})
  await action('Ajouter à la file').click()
  await action('Ajouter à la file').click()
  await home.getByText('File de lecture · 2',{exact:true}).click()
  await action('Retirer · '+names[0]).click()
  await home.getByText('File de lecture · 1',{exact:true}).click()
  await action('Vider la file').click()
  assert.equal(await home.getByText(/File de lecture ·/).count(),0)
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
  assert.deepEqual(attempts,[])
  assert.equal(await page.evaluate(()=>window.blockReads),0)
  assert.deepEqual(forbidden,[])
  assert.deepEqual(unexpected,[])
  console.log('Catalogue Chromium — témoin intercepté, 0 lecture source pendant analyse et navigation, 5 largeurs, tactile hors ligne à 200 %, retour clavier, désactivation et réactivation, 6 originaux avec import concurrent, mode hors ligne, verrouillage et réouverture.')
}finally{await browser.close()}
