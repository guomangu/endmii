import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import {X509Certificate,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {openSettings} from './settings-helper.mjs'
import {origin,objects,storage,unexpected} from './mock-s3.mjs'
import {directShareUrl} from '../link-origin.js'
import {createServer} from 'node:https'

// Ephemeral test key in memory. Chromium trusts only this test key on loopback.
const pem=execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
  '-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout','-','-out','-'],
  {stdio:['ignore','pipe','pipe']})
const spki=new X509Certificate(pem).publicKey.export({type:'spki',format:'der'})
const pin=createHash('sha256').update(spki).digest('base64')
const types={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',webmanifest:'application/manifest+json'}
const leaked=[]
let revision=0
const server=createServer({key:pem,cert:pem},async(req,res)=>{
  const path=new URL(req.url,'https://localhost').pathname
  if(path.includes('/__media/')) leaked.push(path)
  const file=path.match(/^\/(?:portable\/|drive_1\/app-v2\/)?([\w-]+\.(?:js|html|css|png|webmanifest))?$/)
  try{
    if(!file || req.method!=='GET') throw Error()
    const name=file[1]||'index.html'
    const content=name==='other.js'?'self.addEventListener("activate",e=>e.waitUntil(clients.claim()))':
      name==='other.html'?'<title>Other</title>':await readFile(new URL('../'+name,import.meta.url))
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()],'Cache-Control':'no-store'})
    res.end(name==='media-sw.js'?content+'\n// revision '+revision:content)
  }catch{res.writeHead(404);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const site='https://127.0.0.1:'+server.address().port
let browser
try{
  browser=await chromium.launch({args:['--ignore-certificate-errors-spki-list='+pin,
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const scope of ['/','/portable/','/drive_1/app-v2/']){
    const context=await browser.newContext()
    const page=await context.newPage()
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.name))
    await page.goto(site+scope+'index.html?temporary=1#temporary')
    await page.waitForSelector('link[rel=manifest]',{state:'attached'})
    const result=await page.evaluate(async()=>{
      const href=document.querySelector('link[rel=manifest]').href
      const manifest=await (await fetch(href)).json()
      for(const size of [192,512]){
        const icon=manifest.icons.find(i=>i.sizes===size+'x'+size)
        const image=new Image()
        image.src=new URL(icon.src,href)
        await image.decode()
        if(image.naturalWidth!==size || image.naturalHeight!==size || !image.src.startsWith(new URL('./',href).href)) throw Error('Icône')
      }
      const {available,openRange}=await import('./media-range.js')
      if(!await available()) throw Error('Worker inaccessible')
      const session={signal:new AbortController().signal,async *chunks(){yield new Uint8Array([5,6,7,8])}}
      const range=await openRange(session,{size:4,id:'fixture'},'video/mp4')
      const response=await fetch(range.url,{headers:{Range:'bytes=1-2'}})
      const bytes=[...new Uint8Array(await response.arrayBuffer())]
      if(response.headers.get('Cache-Control')!=='no-store') throw Error('Cache média')
      range.close()
      return [href,new URL(manifest.start_url,href).href,new URL(manifest.scope,href).href,
        navigator.serviceWorker.controller.scriptURL,response.status,bytes,(await fetch(range.url)).status,await caches.keys()]
    })
    const base=site+scope
    assert.deepEqual(result,[base+'manifest.webmanifest',base,base,base+'media-sw.js',206,[6,7],404,[]])
    await page.reload()
    await page.waitForSelector('#connect')
    await page.evaluate(async()=>{
      const {openRange}=await import('./media-range.js')
      const session={signal:new AbortController().signal,async *chunks(){yield new Uint8Array([5,6,7,8])}}
      window.activeRange=await openRange(session,{size:4,id:'fixture'},'video/mp4')
      window.previousWorker=navigator.serviceWorker.controller
    })
    revision++
    await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()})
    await page.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting)
    assert.ok(await page.evaluate(async()=>{
      const {available}=await import('./media-range.js')
      if(!await available() || navigator.serviceWorker.controller!==window.previousWorker) return false
      const response=await fetch(window.activeRange.url,{headers:{Range:'bytes=2-3'}})
      const bytes=new Uint8Array(await response.arrayBuffer())
      window.activeRange.close()
      return response.status===206 && bytes.length===2 && bytes[0]===7 && bytes[1]===8
    }))
    await page.locator('#worker-status').filter({hasText:'en attente'}).waitFor()
    await context.setOffline(true)
    await page.goto(base)
    assert.equal(await page.innerText('h1'),'GUUU · Hors connexion')
    assert.equal(await page.locator('a').evaluate(a=>a.href),base)
    assert.deepEqual(errors,[])
    await context.close()
    const other=await browser.newPage()
    await other.goto(base+'other.html')
    await other.evaluate(async()=>{
      await navigator.serviceWorker.register('./other.js')
      await navigator.serviceWorker.ready
    })
    await other.goto(base)
    assert.equal(await other.evaluate(async()=> (await import('./media-range.js')).available()),false)
    assert.deepEqual(await other.evaluate(async()=> (await navigator.serviceWorker.getRegistrations()).map(r=>r.active.scriptURL)),[base+'other.js'])
    await other.locator('#worker-status').filter({hasText:'autre service worker'}).waitFor()
    await other.close()
  }
  await migration(browser)
  assert.deepEqual(leaked,[])
  console.log('PWA HTTPS sur trois chemins et migration de profil · manifeste, plages, révocation, hors connexion et worker tiers OK')
}finally{
  await browser?.close()
  server.closeAllConnections()
  server.close()
}

async function migration(browser){
  const first='https://source.example.org/portable/',next='https://dest.example.org/drive_1/app-v2/'
  const context=await browser.newContext({serviceWorkers:'block'})
  const page=await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',err=>unexpected.push(err.name))
  let requests=0
  await context.route('**/*',async route=>{
    const url=route.request().url()
    const base=[first,next].find(value=>url.startsWith(value))
    if(base){
      const file=url.slice(base.length)||'index.html'
      if(!/^[a-zA-Z0-9_-]+\.(js|html|css|png|webmanifest)$/.test(file)) return route.abort()
      return route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../'+file,import.meta.url))})
    }
    requests++
    if(!url.startsWith(origin+'/')){
      unexpected.push('origine imprévue')
      return route.abort()
    }
    return storage(route)
  })
  const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'example-access',
    secretKey:'example-secret',password:'fictional-secret'}
  await page.goto(first)
  await page.selectOption('#mode','create')
  await page.check('#remember-direct')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await page.waitForSelector('#drive')
  await openSettings(page,'account')
  const download=page.waitForEvent('download')
  await page.click('#download-windows-profile')
  const buffer=await readFile(await (await download).path())
  const profile=JSON.parse(buffer)
  assert.deepEqual(Object.keys(profile),['type','version','id','generation','salt','ciphertext'])
  for(const value of Object.values(fields)) assert.ok(!buffer.includes(value))
  const before=requests,saved=new Map(objects)
  await page.goto(next)
  await page.waitForSelector('#import-windows-profile')
  assert.ok(await page.isHidden('#local-login'))
  const load=data=>page.setInputFiles('#import-windows-profile',{name:'profile.json',mimeType:'application/json',buffer:data})
  await load(Buffer.from(JSON.stringify({...profile,auto:true})))
  await page.locator('#error').filter({hasText:'Profil incompatible'}).waitFor()
  await load(buffer)
  await page.waitForSelector('#local-login')
  assert.equal(await page.inputValue('#local-password'),'')
  assert.equal(requests,before)
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.ok(requests>before)
  assert.deepEqual(objects,saved)
  const id='a'.repeat(64),seed='b'.repeat(64),url='https://bucket.s3.example.org'
  const descriptor={url,region:'eu-west-1',accessKey:'demo',prefix:'guuu/v2/'+'d'.repeat(64)+'/',
    id,issued:Math.floor(Date.now()/1000)*1000,ttl:3600,signature:'c'.repeat(64)}
  const link=await directShareUrl(next,id,seed,descriptor,'1')
  const untouched=requests
  await page.goto('about:blank')
  page.once('dialog',d=>d.accept())
  await page.goto(link)
  await page.waitForSelector('#guest-phrase')
  assert.equal(new URL(page.url()).hash,'')
  assert.equal(requests,untouched)
  assert.deepEqual(unexpected,[])
  await context.close()
}
