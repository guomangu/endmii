import {manualWeb} from './validated-consent.mjs'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import {accountId} from '../engine.js'
import {createKeys,randomId,seal} from '../crypto.js'
import {origin,objects,bucket,unexpected} from './mock-s3.mjs'
import {openSettings} from './settings-helper.mjs'

const app='https://drive.example.org/portable/'
const config={url:origin,region:'eu-west-4',username:'demo',accessKey:'example',secretKey:'example'}
const password=randomId(),prefix='guuu-portable-v1/'+await accountId(config)+'/'
const {key,envelope}=await createKeys(password,prefix)
objects.set(prefix+'account.key',Buffer.from(envelope))
async function add(parent,name,folder){
  const id=randomId(),path=prefix+'journal/'+id
  const event={id,v:1,op:'add',clock:objects.size,name,parent,folder,modified:123,
    size:folder?0:512,type:folder?'':'text/plain',secret:folder?'':randomId()}
  objects.set(path,Buffer.from(await seal(key,new TextEncoder().encode(JSON.stringify(event)),path)))
  return id
}
const folder=await add('','Archives',true)
for(let i=0;i<300;i++) await add(folder,'Note '+String(i).padStart(3,'0')+'.txt',false)
const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  const page=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block'})
  page.setDefaultTimeout(20000)
  let deny=false,refusals=0,reads=0
  page.on('pageerror',err=>unexpected.push(err.name))
  await page.route('**/*',route=>{
    const req=route.request(),url=req.url()
    if(url.startsWith(app)){
      const file=url.slice(app.length)||'index.html'
      if(!/^[a-zA-Z0-9_-]+\.(js|html|css|png|webmanifest)$/.test(file)) return route.abort()
      return route.fulfill({path:fileURLToPath(new URL('../'+file,import.meta.url))})
    }
    if(!url.startsWith(origin+'/') || req.method()!=='GET'){
      unexpected.push(req.method())
      return route.abort()
    }
    reads++
    if(deny){
      refusals++
      return route.fulfill({status:403,headers:{'access-control-allow-origin':'*'}})
    }
    return bucket(route,origin,objects)
  })
  await page.goto(app)
  await page.waitForSelector('#connect')
  const startupMs=await page.evaluate(()=>Math.round(performance.now()))
  await page.check('#remember-direct')
  for(const [id,value] of Object.entries({...config,password})) await page.fill('#'+id,value)
  const start=performance.now()
  await page.click('#connect')
  await manualWeb(page,origin)
  const root=page.locator('#entries .open').filter({hasText:'Archives'})
  await root.waitFor()
  console.log({startupMs,loginMs:Math.round(performance.now()-start),reads})
  await root.click()
  await page.waitForSelector('#entries[data-windowed] .entry[data-mounted]')
  await page.click('#crumbs button')
  const trials=process.argv.includes('--measure')?20:1
  const samples=await page.evaluate(async trials=>{
    const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
    const entries=document.querySelector('#entries'),samples=[]
    for(let i=0;i<trials;i++){
      const before=performance.now()
      entries.querySelector('.open').click()
      const mounted=performance.now()
      await nextFrame()
      const ready=performance.now()
      const rows=entries.querySelectorAll('.entry').length
      const actions=entries.querySelectorAll('.entry[data-mounted]').length
      const nodes=entries.querySelectorAll('*').length
      document.querySelector('#crumbs button').click()
      await nextFrame()
      if(entries.querySelectorAll('.entry').length!==1) throw Error('Racine inattendue')
      samples.push({rows,actions,nodes,domMs:mounted-before,readyMs:ready-before,backMs:performance.now()-ready})
    }
    return samples
  },trials)
  for(const {rows,actions} of samples){
    assert.equal(rows,150)
    assert.ok(actions>0 && actions<rows)
  }
  for(const key of ['domMs','readyMs','backMs','actions','nodes']){
    const values=samples.map(item=>item[key]).sort((a,b)=>a-b)
    const n=values.length
    const median=(values[Math.floor(n/2)]+values[Math.floor((n-1)/2)])/2
    console.log({key,trials,min:values[0],median,p95:values[Math.ceil(.95*n)-1],max:values.at(-1)})
  }
  await root.click()
  const rows=page.locator('#entries .entry')
  const last=rows.last()
  await last.scrollIntoViewIfNeeded()
  await last.locator('.open').focus()
  assert.ok(await last.evaluate(row=>row.hasAttribute('data-mounted') && !!row.querySelector('.download')))
  await page.keyboard.press('Tab')
  assert.ok(await last.evaluate(row=>row.contains(document.activeElement) && !document.activeElement.matches('.open')))
  await page.waitForFunction(()=>!document.querySelector('#entries .entry').hasAttribute('data-mounted'))
  await page.click('#select-files')
  const first=rows.first().locator('.select-entry')
  await first.focus()
  await page.keyboard.press('Space')
  assert.ok(await first.isChecked())
  const pager=page.getByRole('navigation',{name:'Pages de fichiers'})
  await pager.getByRole('button',{name:'Suivant'}).click()
  assert.equal(await rows.count(),150)
  assert.ok(!await first.isChecked())
  await first.check()
  await pager.getByRole('button',{name:'Précédent'}).click()
  assert.ok(await first.isChecked())
  assert.equal(await page.innerText("#selection-count"),"2 éléments sélectionnés")
  const name=await rows.first().locator(".open").innerText()
  await page.fill("#search",name.match(/Note [0-9]{3}/)[0])
  await page.waitForFunction(()=>document.querySelectorAll("#entries .entry").length===1)
  assert.ok(await first.isChecked())
  assert.match(await page.innerText('#selection-count'),/^2 éléments sélectionnés.*1 hors/)
  await page.fill("#search","")
  await page.waitForFunction(()=>document.querySelectorAll("#entries .entry").length===150)
  await page.click('#select-files')
  await openSettings(page,'storage')
  await page.evaluate(async()=>{
    const [row]=await (await import('./local-profiles.js')).listProfiles()
    const slot=id=>'guuu:art:v1:'+id+':'+'e'.repeat(64)
    window.cacheKeys=[slot(row.id),slot('f'.repeat(64)),'fixture-transfer']
    for(const key of cacheKeys) localStorage.setItem(key,'synthetic')
  })
  // Deny only the first matching deletion. The other profile and the
  // transfer remain visible to the implementation throughout both attempts.
  await page.evaluate(()=>{
    const remove=Storage.prototype.removeItem
    window.purgeAttempts=0
    window.restoreRemoval=()=>{Storage.prototype.removeItem=remove}
    Storage.prototype.removeItem=function(key){
      if(this===localStorage && key===cacheKeys[0] && ++window.purgeAttempts===1)
        throw new DOMException('Stockage en lecture seule','SecurityError')
      return remove.call(this,key)
    }
  })
  try{
    for(const [attempt,message] of [[1,'Nettoyage non confirmé'],[2,'Cache des pochettes vidé']]){
      page.once('dialog',d=>d.accept())
      await page.click('#purge-artwork')
      await page.locator('#purge-artwork-status').filter({hasText:message}).waitFor()
      assert.equal(await page.evaluate(()=>window.purgeAttempts),attempt)
      assert.deepEqual(await page.evaluate(()=>cacheKeys.map(k=>localStorage.getItem(k))),
        [attempt===1?'synthetic':null,'synthetic','synthetic'])
    }
  }finally{
    await page.evaluate(()=>{window.restoreRemoval();delete window.restoreRemoval})
  }
  await page.click('#nav-files')
  assert.equal(await rows.count(),150)
  deny=true
  await page.click('#refresh')
  await page.waitForSelector('#drive',{state:'hidden'})
  await page.locator('#error').filter({hasText:'copies déjà téléchargées'}).waitFor()
  assert.ok(refusals>0)
  assert.equal(await rows.count(),0)
  assert.ok(!(await page.innerText('body')).includes('Note 000.txt'))
  assert.deepEqual(unexpected,[])
  console.log('Fenêtrage, focus, sélection multipage, purge isolée et refus S3 OK')
}finally{await browser.close()}
