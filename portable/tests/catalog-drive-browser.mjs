import {launchFixture} from './launch-fixture.mjs'
import {manualWeb} from './validated-consent.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {mkdir} from 'node:fs/promises'

const app='https://drive.example.org/portable/'
const root=process.env.CATALOG_WEB_DIR || fileURLToPath(new URL('../',import.meta.url))
const browser=await launchFixture()
const rescan=process.argv.includes('--rescan')
const ambiguous=process.argv.includes('--ambiguous')
await mkdir('target/qa-v4',{recursive:true})
try{
  const page=await browser.newPage({viewport:{width:1366,height:900},serviceWorkers:'block'})
  const errors=[]
  page.setDefaultTimeout(60000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const url=route.request().url(),file=url.slice(app.length)||'index.html'
    if(url.endsWith('.png') || url.endsWith('.webmanifest')) return route.abort()
    if(url.startsWith(app)&&/^[a-zA-Z0-9_-]+\.(js|html|css|png|webmanifest)$/.test(file))
      return route.fulfill({path:root+'/'+file})
    errors.push(new URL(url).origin)
    return route.abort()
  })
  // Only shorten the real journal poll timer, never call render or refresh directly.
  await page.addInitScript(()=>{
    const interval=window.setInterval
    window.setInterval=(callback,ms,...args)=>interval(callback,ms===30000?3500:ms,...args)
  })
  if(rescan) await page.addInitScript(()=>{
    window.rescan=true
    const now=Date.now
    window.offset=0
    Date.now=()=>now()+window.offset
  })
  if(ambiguous) await page.addInitScript(()=>{window.ambiguous=true})
  await page.goto(app)
  await page.waitForSelector('#connect')
  await page.check('#remember-direct')
  const s3=await page.evaluate(async()=>{
    const prefixURL=document.querySelector('script[src$="app.js"]').src.slice(0,-'app.js'.length)
    const {accountId}=await import(prefixURL+'engine.js')
    const {createKeys,randomId,seal}=await import(prefixURL+'crypto.js')
    window.calls=[]
    window.denied=[]
    const origin='https://demo.s3.eu-west-4.example.invalid'
    const config={url:origin,region:'eu-west-4',username:'demo-'+randomId(),accessKey:'example',secretKey:'example'}
    const password=randomId(),prefix='guuu-portable-v1/'+await accountId(config)+'/'
    const {key,envelope}=await createKeys(password,prefix)
    const objects=new Map([[prefix+'account.key',envelope]])
    const encoder=new TextEncoder()
    const native=window.fetch
    window.fetch=async (input,params={})=>{
      const url=new URL(input.url||input,location.href)
      if(url.origin===location.origin) return native(input,params)
      if(url.href==='https://static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg'){
        window.calls.push(url.href)
        const canvas=document.createElement('canvas')
        canvas.width=210
        canvas.height=295
        const ctx=canvas.getContext('2d')
        ctx.fillStyle='#324a97'
        ctx.fillRect(0,0,210,295)
        ctx.fillStyle='white'
        ctx.font='bold 40px sans-serif'
        ctx.fillText('Aube',45,154)
        return new Response(await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg')))
      }
      if(url.origin==='https://api.tvmaze.com'){
        window.calls.push(url.href)
        if(window.calls.length===1) await new Promise(resolve=>window.release=resolve)
        const show={id:123,image:{medium:'https://static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg'},name:'Aube',premiered:'2011-02-01',genres:['Science','Drama'],summary:'Fiche de test Aube',
          _embedded:{cast:Array.from({length:8},(_,i)=>({person:{name:'Interprète '+i},character:{name:'Personnage '+i}}))}}
        if(window.rescan){
          const n=window.offset?2:1
          show._embedded.episodes=[{id:n,season:1,number:n,name:n===1?'Premier matin':'Deuxième matin'}]
          if(n===2) delete show.summary
        }
        return Response.json(url.pathname.startsWith('/search')?window.ambiguous?[{show:{...show,id:122}},{show}]:[{show}]:show)
      }
      if(url.origin!==origin||params.method!=='GET'||url.pathname.includes('/data/')) {window.denied.push(url.origin);throw Error('Sortie interdite')}
      const stem=url.searchParams.get('prefix')
      if(stem!==null){
        const keys=[...objects.keys()].filter(k=>k.startsWith(stem)).sort()
        const offset=Number(url.searchParams.get('continuation-token')||0)
        const page=keys.slice(offset,offset+1000),more=keys.length>offset+1000
        return new Response('<ListBucketResult><Prefix>'+stem+'</Prefix><IsTruncated>'+more+'</IsTruncated>'+(more?'<NextContinuationToken>'+(offset+1000)+'</NextContinuationToken>':'')+'<KeyCount>'+page.length+'</KeyCount>'+page.map(k=>'<Contents><Key>'+k+'</Key><Size>'+objects.get(k).length+'</Size></Contents>').join('')+'</ListBucketResult>')
      }
      if(url.pathname.slice(1)===window.pendingKey) window.readKey=window.pendingKey
      const bytes=objects.get(url.pathname.slice(1))
      return bytes?new Response(bytes):new Response('',{status:404})
    }
    const folderId=randomId()
    async function add(i){
      const id=i===17?folderId:randomId(),path=prefix+'journal/'+id
      const name=window.rescan&&i<16?'Aube (2011) S01E0'+(i+1)+'.mkv':i>=16000?'AAAA nouveau '+i+'.2024.mkv':i<16?'Aube (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv':i===17?'[Refrain] Aube (2011) (01-16) VF VOSTFR [1080p]':i===16?'Orbite.2024.mkv':i%20===0?'IMG_'+i+'.mp4':'Film '+i+'.2024.mkv'
      const event={id,v:1,op:'add',clock:i===17?1:i+2,name,parent:i<16?folderId:'',folder:i===17,modified:123,size:512,type:'video/x-matroska',secret:randomId()}
      if(event.folder){event.type='';event.size=0;event.secret=''}
      if(i>=16000) window.pendingKey=path
      objects.set(path,await seal(key,encoder.encode(JSON.stringify(event)),path))
    }
    let next=16000
    window.publish=()=>add(next++)
    if(window.rescan){
      await add(17)
      await add(0)
      window.publish=()=>add(1)
    }else for(let i=0;i<16000;i+=100)await Promise.all(Array.from({length:100},(_,j)=>add(i+j)))
    for(const [id,value] of Object.entries({...config,password})) document.getElementById(id).value=value
    document.getElementById('connect').click()
    return origin
  })
  await manualWeb(page,s3)
  const home=page.locator('#catalog-home'),progress=page.locator('#catalog-progress')
  const manage=home.getByRole('button',{name:'Gérer la bibliothèque',exact:true})
  const rows=page.locator('#entries .entry')
  await rows.first().waitFor()
  const menu=()=>page.locator('#destinations button').evaluateAll(nodes=>nodes.map(node=>{
    const rect=node.getBoundingClientRect()
    return [node.textContent,rect.x,rect.width,rect.height]
  }))
  const initialMenu=await menu()
  assert.equal(initialMenu.length,5)
  console.log('Drive ouvert')
  async function publish(){
    await page.evaluate(()=>window.publish())
    await page.waitForFunction(()=>window.pendingKey===window.readKey &&
      /À jour|Contrôle complet requis/.test(document.querySelector('#perf-index-status').textContent))
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  }
  let label
  if(!rescan){
  // Scroll into the virtualized list, then measure the first intersecting row,
  // which can differ from the initial scroll target once controls are mounted.
  await rows.nth(40).evaluate(node=>node.scrollIntoView({behavior:'instant'}))
  const anchor=await page.waitForFunction(()=>{
    const read=()=>{
      for(const row of document.querySelectorAll('#entries .entry')){
        const {top,bottom}=row.getBoundingClientRect()
        if(bottom<=0 || top>=innerHeight) continue
        const label=row.querySelector('.open')?.childNodes[1]?.textContent
        return label && row.hasAttribute('data-mounted') ? {label,top} : null
      }
    }
    const current=scrollY>0 && read()
    const last=window.testDriveAnchor
    const frames=current && current.label===last?.label && current.top===last.top ? last.frames+1 : 0
    window.testDriveAnchor={...current,frames}
    return frames>=3 && current
  })
  const before=await anchor.jsonValue()
  label=before.label
  const top=before.top
  await publish()
  await rows.filter({hasText:'AAAA nouveau 16000'}).first().waitFor({state:'attached'})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const moved=rows.filter({hasText:label})
  const after=await moved.evaluate(node=>node.getBoundingClientRect().top)
  assert.ok(Math.abs(after-top)<5,JSON.stringify({label,top,after}))
  console.log('Drive',label,top,after)
  }else await page.evaluate(()=>window.publish())
  const folder=rows.filter({hasText:'[Refrain] Aube'})
  await folder.scrollIntoViewIfNeeded()
  await folder.locator('.catalog-entry').waitFor({state:'attached'})
  if(!await folder.locator('.catalog-entry').isVisible()) await folder.locator('.more').click()
  await folder.getByRole('button',{name:'Analyser ce dossier'}).click()
  await progress.getByText(/TVmaze et Wikidata/).first().waitFor()
  assert.deepEqual(await page.evaluate(()=>window.calls),[])
  await progress.getByRole('button',{name:'Autoriser les fiches automatiques'}).click()

  await page.waitForFunction(()=>window.release!==undefined,null,{timeout:15000})
  const outcome=progress.locator('strong[role=status]')
  assert.doesNotMatch(await outcome.innerText(),/Analyse terminée/)
  const transfer=page.locator('#transfer-summary #catalog-transfer')
  await transfer.waitFor()
  const meter=page.locator('#catalog-meter')
  assert.equal(await meter.getAttribute('value'),null)
  assert.equal(await transfer.getAttribute('data-complete'),null)
  assert.match(await meter.getAttribute('aria-valuetext'),/Métadonnées/)

  assert.match(await transfer.innerText(),/1 œuvre en local.*Recherche en ligne 0 \/ 1.*1 requête/)
  assert.ok(await home.isHidden())
  await page.screenshot({path:'target/qa-v4/transfer.png'})
  await page.evaluate(()=>window.release())
  if(rescan){
    const done=()=>outcome.filter({hasText:/Analyse terminée.*2 (?:\/ 2 )?fichiers/}).waitFor({timeout:10000})
    await done()
    assert.equal(await meter.getAttribute('value'),'100')
    assert.equal(await transfer.getAttribute('data-complete'),'')
    const again=async()=>{
      if(!await folder.locator('.catalog-entry').isVisible()) await folder.locator('.more').click()
      await page.evaluate(()=>{
        window.wasRunning=false
        const progress=document.querySelector('#catalog-progress')
        new MutationObserver(records=>{
          if(records.some(r=>r.oldValue==='running')||progress.dataset.status==='running') window.wasRunning=true
        }).observe(progress,{attributes:true,attributeOldValue:true,attributeFilter:['data-status']})
      })
      await folder.getByRole('button',{name:'Analyser ce dossier'}).click()
      await page.waitForFunction(()=>window.wasRunning,null,{timeout:5000})
      await done()
    }
    await page.evaluate(()=>window.offset=8*86400000)
    await again()
    await again()
    const calls=await page.evaluate(()=>window.calls)
    assert.equal(calls.filter(url=>url.includes('/search/shows')).length,1)
    assert.equal(calls.filter(url=>url.includes('/shows/123')).length,2)
    await page.click('#nav-media')
    await home.locator('.mc-card').filter({hasText:'Aube'}).first().click()
    await home.getByText(/Premier matin/).first().waitFor({timeout:5000})
    await home.getByText(/Deuxième matin/).first().waitFor({timeout:5000})
    await home.getByText(/Fiche de test Aube/).first().waitFor({timeout:5000})
    assert.deepEqual(errors,[])
    console.log('OK · ajout distant, API lente, rattrapage E02 et troisième passage stable')
  }else if(ambiguous){
    await progress.locator('.mc-results').filter({hasText:'plusieurs correspondances'}).waitFor({timeout:5000})
    assert.equal(await page.evaluate(()=>window.calls.length),1)
    await page.click('#nav-media')
    await manage.click()
    await home.getByText('Choisir la série · Aube',{exact:true}).click()
    await home.getByRole('button',{name:/TVmaze 123$/}).click()
    await home.locator('.mc-auto').filter({hasText:'1 fiche'}).waitFor({timeout:10000})
    assert.equal(await home.getByText('Choisir la série · Aube',{exact:true}).count(),0)
    await home.locator('.mc-card img').first().waitFor({timeout:10000})
    assert.deepEqual(await page.evaluate(()=>window.calls.filter(url=>url.includes('/shows/'))),['https://api.tvmaze.com/shows/123?embed%5B%5D=episodes&embed%5B%5D=cast'])
    assert.deepEqual(errors,[])
    console.log('OK · ambiguïté TVmaze et confirmation unique')
  }else{
  await transfer.filter({hasText:/2 requêtes.*1 association/}).waitFor()
  await progress.locator('.mc-results').filter({hasText:/16 fichiers.*1 œuvre.*2 requêtes.*1 fiche/}).waitFor({timeout:2000})
  await page.locator('#catalog-transfer[data-complete]').waitFor()
  assert.ok(await meter.evaluate(el=>el.value===el.max))
  assert.ok(await home.isHidden())
  await page.click('#nav-media')
  await home.waitFor()
  assert.deepEqual(await menu(),initialMenu)
  assert.equal(await page.locator('#entries').isVisible(),false)
  assert.equal(await rows.count(),0)
  assert.equal(await page.getByRole('navigation',{name:'Pages de fichiers'}).count(),0)
  await home.locator('.mc-card').first().waitFor()
  assert.equal(await home.locator('.mc-card').filter({hasText:'Orbite'}).count(),0)
  await home.locator('.mc-panel .mc-card img').first().waitFor({timeout:10000})
  await manage.click()
  assert.match(await home.locator('.mc-auto').innerText(),/16 fichiers.*1 œuvre.*2 requêtes.*1 fiche/)
  await home.locator('.mc-card img').first().waitFor({timeout:10000})
  await home.locator('summary').filter({hasText:/^Fiches et illustrations en ligne$/}).click()
  await home.getByRole('button',{name:'Désactiver les associations automatiques'}).click()
  await home.locator('summary').filter({hasText:/^Identifier mes médias$/}).waitFor()
  await page.click('#nav-files')
  await page.click('#catalog-start')
  await progress.getByText(/Analyse terminée.*1[5-6]\d{3}/).waitFor()
  await page.click('#nav-media')
  await home.locator('.mc-card').first().waitFor()
  if(!await manage.isVisible()) await home.getByRole('button',{name:'Retour aux médias',exact:true}).click()
  await manage.waitFor()
  console.log('Catalogue prêt')
  async function capture(stage,card){
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:900})
      await page.evaluate(()=>window.scrollTo(0,0))
      await page.screenshot({path:'target/qa-v4/'+stage+'-'+width+'.png'})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      const box=await card.boundingBox()
      console.log(stage,width,box)
      assert.ok(box && box.y>=0 && box.y+box.height<=900 && box.x>=0 && box.x+box.width<=width)
    }
  }
  await capture('media',home.locator('.mc-card').first())
  await page.setViewportSize({width:1366,height:900})
  await page.click('#nav-files')
  await rows.first().waitFor()
  await page.click('#select-files')
  const selected=rows.first().locator('.select-entry')
  await selected.check()
  assert.ok(await selected.isChecked())
  await page.click('#select-files')
  await page.click('#nav-media')
  await home.waitFor()
  // Compare the screen position of the same DOM node, not scrollY.
  const rail=home.locator('.mc-rail').last()
  await rail.scrollIntoViewIfNeeded()
  const anchor=await rail.locator('.mc-card').first().elementHandle()
  const start=await anchor.evaluate(node=>{
    node.scrollIntoView({block:'center'})
    return node.getBoundingClientRect().top
  })
  assert.ok(await page.evaluate(()=>scrollY>0))
  await publish()
  const end=await anchor.evaluate(node=>node.isConnected?node.getBoundingClientRect().top:null)
  assert.ok(end!==null && Math.abs(start-end)<5,JSON.stringify({start,end}))
  const updates=home.getByRole('button',{name:'Afficher les nouveautés'})
  if(await updates.isVisible()) await updates.click()
  const copies=home.locator('.mc-card[data-verified]').filter({hasText:'Aube'})
  const verified=copies.first()
  await home.locator('.mc-searchbar input[type=search]').fill('Aube')
  // Aube is already on screen before the delayed search replaces the panels.
  await home.locator('.mc-filters').getByRole('button',{name:'Effacer les filtres'}).waitFor({timeout:5000})
  await verified.waitFor()
  const memberships=await copies.evaluateAll(cards=>cards.map(card=>({
    target:card.dataset.target,group:card.closest('.mc-rail').dataset.group
  })))
  assert.ok(memberships.length>1)
  assert.equal(new Set(memberships.map(m=>m.target)).size,1)
  assert.equal(new Set(memberships.map(m=>m.group)).size,memberships.length)
  await verified.locator('img').waitFor({timeout:10000})
  await capture('automatique',verified)
  await verified.first().click()
  for(const width of [390,1366]){
    await page.setViewportSize({width,height:900})
    await home.getByText('Personnage 0',{exact:true}).first().waitFor({timeout:4000})
    for(const cls of ['mc-cast','mc-episodes']){
      const rail=home.locator('.'+cls).first()
      assert.ok(await rail.evaluate(node=>node.scrollWidth>node.clientWidth))
      await rail.locator('xpath=preceding-sibling::div[1]').getByRole('button',{name:/^Suivant ·/}).click()
      await page.waitForFunction(cls=>document.querySelector('.'+cls).scrollLeft>0,cls)
      await rail.evaluate(node=>node.scrollLeft=0)
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.evaluate(()=>window.scrollTo(0,0))
    await page.screenshot({path:'target/qa-v4/distribution-'+width+'.png'})
  }
  await home.locator('[data-media-back]').first().click()
  await page.setViewportSize({width:1366,height:900})
  await page.click('#nav-files')
  await page.click('#select-files')
  await rows.filter({hasText:label}).locator('.select-entry').check()
  await page.click('#catalog-selection')
  await progress.getByText(/Analyse terminée.*1 \/ 1 fichier/).waitFor({timeout:8000})
  assert.equal(await progress.getByText('Autoriser les fiches automatiques').count(),0)
  assert.deepEqual(await page.evaluate(()=>window.denied),[])
  assert.deepEqual(await page.evaluate(()=>window.calls),['https://api.tvmaze.com/search/shows?q=Aube','https://api.tvmaze.com/shows/123?embed%5B%5D=episodes&embed%5B%5D=cast','https://static.tvmaze.com/uploads/images/medium_portrait/1/123.jpg'])
  assert.deepEqual(errors,[])
  console.log('OK · 16 000 entrées, 16 épisodes, 2 appels TVmaze et une affiche simulés')
  }
}finally{await browser.close()}
