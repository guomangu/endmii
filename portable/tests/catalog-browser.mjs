import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {launchFixture} from './launch-fixture.mjs'
import {base,origin,storage,unexpected,objects} from './mock-s3.mjs'

// Real Drive and worker, synthetic journal. Start the loopback server on port 1420.
const browser=await launchFixture({loopback:true})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:900}})
  const attempts=[]
  let watching=false
  page.on('pageerror',error=>unexpected.push(error.message))
  await page.route('**/*',route=>{
    const req=route.request()
    if(watching && new URL(req.url()).origin===origin){
      attempts.push(req.method())
      return route.abort()
    }
    return storage(route)
  })
  await page.goto(base)
  await page.selectOption('#mode','create')
  for(const [id,value] of Object.entries({url:origin,region:'eu-west-4',username:'demo',
    password:'fictional-secret',accessKey:'example',secretKey:'example-secret'})) await page.fill('#'+id,value)
  await page.click('#connect')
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
  await page.click('#catalog-start')
  const progress=page.locator('#catalog-progress')
  await progress.getByText(/Analyse terminée/).waitFor()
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
  await home.getByText('Prévisualiser').click()
  await home.getByText('Valider le classement').click()
  await home.locator('.mc-card').filter({hasText:'Nord corrigé'}).waitFor()
  await home.getByText('Annuler la modification').click()
  await nord.waitFor()
  for(const enable of [false,true]){
    await page.click('#nav-settings')
    const category=page.locator('#category-appearance')
    if(!await category.evaluate(el=>el.open)) await category.locator('summary').click()
    await page.locator('#catalog-enable').setChecked(enable)
    await page.click('#nav-media')
    if(enable) await nord.waitFor()
    else assert.ok(await home.isHidden())
  }
  await page.click('#nav-files')
  for(const name of names) await page.locator('#entries .entry').filter({hasText:name}).first().waitFor()
  assert.deepEqual(attempts,[])
  assert.deepEqual(unexpected,[])
  console.log('Catalogue Chromium — témoin intercepté, 0 accès S3 pendant analyse et navigation, 5 largeurs, retour clavier, correction collective annulée, désactivation et réactivation, 5 originaux.')
}finally{await browser.close()}
