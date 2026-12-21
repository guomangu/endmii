import {manualWeb} from './validated-consent.mjs'
import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import {X509Certificate,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import {openSettings} from './settings-helper.mjs'
import {origin,objects,storage,unexpected} from './mock-s3.mjs'
import {directShareUrl} from '../link-origin.js'
import {createServer} from 'node:https'

const root=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../',import.meta.url))
const entry=await readFile(join(root,'index.html'),'utf8')
const generation=entry.match(/src="\.\/(g[a-f0-9]{20}-)?app\.js"/)[1]||''
const installProbe=page=>page.addInitScript(path=>{window.probeMedia=path},'./'+generation+'media-range.js')
const marker='GUUU_PRIVATE_CANARY_'
const fields={url:origin,region:'eu-west-4',username:'demo-owner',accessKey:'example-access',
  secretKey:'example-secret',password:'fictional-secret'}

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
  if(path.includes('/__media/') || req.headers.authorization ||
     [marker,fields.secretKey,fields.password,'X-Amz-Signature='].some(value=>req.url.includes(value)))
    leaked.push('requête privée vers le serveur statique')
  const file=path.match(/^\/(?:portable\/|s\/|drive_1\/app-v2\/)?([\w-]+\.(?:js|html|css|png|webmanifest))?$/)
  try{
    if(!file || req.method!=='GET') throw Error()
    const name=file[1]||'index.html'
    const content=name==='other.js'?'self.addEventListener("activate",e=>e.waitUntil(clients.claim()))':
      name==='other.html'?'<title>Other</title>':await readFile(join(root,name))
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()],'Cache-Control':'no-store'})
    res.end(name==='media-sw.js'?content+`\nself.addEventListener('message',e=>{
      if(e.data==='test-revision') e.ports[0]?.postMessage(${revision})
    })`:content)
  }catch{res.writeHead(404);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const site='https://127.0.0.1:'+server.address().port
let browser
try{
  browser=await chromium.launch({args:['--ignore-certificate-errors-spki-list='+pin,
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const scope of ['/','/s/','/portable/','/drive_1/app-v2/']){
    const context=await browser.newContext()
    const page=await context.newPage()
    await installProbe(page)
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
      const {available,openRange}=await import(window.probeMedia)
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
      const {openRange}=await import(window.probeMedia)
      const session={signal:new AbortController().signal,async *chunks(){yield new Uint8Array([5,6,7,8])}}
      window.activeRange=await openRange(session,{size:4,id:'fixture'},'video/mp4')
      window.previousWorker=navigator.serviceWorker.controller
    })
    await update(page)
    assert.ok(await page.evaluate(async()=>{
      const {available}=await import(window.probeMedia)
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
    await installProbe(other)
    await other.goto(base+'other.html')
    await other.evaluate(async()=>{
      await navigator.serviceWorker.register('./other.js')
      await navigator.serviceWorker.ready
    })
    await other.goto(base)
    assert.equal(await other.evaluate(async()=> (await import(window.probeMedia)).available()),false)
    assert.deepEqual(await other.evaluate(async()=> (await navigator.serviceWorker.getRegistrations()).map(r=>r.active.scriptURL)),[base+'other.js'])
    await other.locator('#worker-status').filter({hasText:'autre service worker'}).waitFor()
    await other.close()
    await busy(browser,base)
  }
  objects.clear()
  await migration(browser)
  assert.deepEqual(leaked,[])
  console.log('PWA HTTPS sur quatre chemins et migration de profil · manifeste, plages, révocation, hors connexion et worker tiers OK')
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
      return route.fulfill({contentType:types[file.split('.').pop()],body:await readFile(join(root,file))})
    }
    requests++
    if(!url.startsWith(origin+'/')){
      unexpected.push('origine imprévue')
      return route.abort()
    }
    return storage(route)
  })
  await createAccount(page,first)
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
  // A new origin has the encrypted profile but no local v2 journal data.
  await page.locator('#local-diag-result').filter({hasText:'repère local v2'}).waitFor()
  assert.ok(await page.isHidden('#drive'))
  assert.deepEqual(objects,saved)
  await page.click('#local-rebaseline summary')
  assert.ok(await page.isDisabled('#local-rebaseline-apply'))
  await page.fill('#local-password',fields.password)
  await page.check('#local-rebaseline-ack')
  await page.click('#local-rebaseline-apply')
  await page.locator('#local-diag-result').filter({hasText:'Nouvelle référence v2 enregistrée'}).waitFor()
  await page.fill('#local-password',fields.password)
  await page.click('#unlock')
  await page.waitForSelector('#drive')
  assert.ok(requests>before)
  assert.deepEqual(objects,saved)
  const id='a'.repeat(64),seed='b'.repeat(64),url='https://bucket.s3.example.org'
  const descriptor={url,region:'eu-west-1',accessKey:'demo',prefix:'guuu/v2/'+'d'.repeat(64)+'/',
    id,issued:Math.floor(Date.now()/1000)*1000,ttl:3600,signature:'c'.repeat(64)}
  const link=await directShareUrl(next,id,seed,descriptor,'1')
  // Owner catalogue discovery can still be reading settings after unlock.
  // End that document before measuring the guest's pre-consent traffic.
  await page.goto('about:blank')
  assert.deepEqual(objects,saved)
  const untouched=requests
  page.once('dialog',d=>d.accept())
  await page.goto(link)
  await page.waitForSelector('#guest-phrase')
  assert.equal(new URL(page.url()).hash,'')
  assert.equal(requests,untouched)
  assert.deepEqual(unexpected,[])
  await context.close()
}

async function update(page){
  revision++
  await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()})
  await page.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting)
}

async function createAccount(page,url){
  await page.goto(url)
  await page.selectOption('#mode','create')
  await page.check('#remember-direct')
  for(const [id,value] of Object.entries(fields)) await page.fill('#'+id,value)
  await page.click('#connect')
  await page.check('#ack')
  await page.click('#continue')
  await manualWeb(page,origin)
  await page.waitForSelector('#drive')
}

function tone(){
  const n=8000*10, wav=Buffer.alloc(44+n)
  for(const [offset,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) wav.write(text,offset)
  for(const [offset,value] of [[4,36+n],[16,16],[24,8000],[28,8000],[40,n]]) wav.writeUInt32LE(value,offset)
  for(const [offset,value] of [[20,1],[22,1],[32,1],[34,8]]) wav.writeUInt16LE(value,offset)
  for(let i=44;i<wav.length;i++) wav[i]=128+8*Math.sin(i*Math.PI/10)
  return wav
}

async function busy(browser,base){
  objects.clear()
  const context=await browser.newContext()
  context.setDefaultTimeout(20000)
  const page=await context.newPage()
  await installProbe(page)
  page.on('pageerror',err=>unexpected.push(err.name))
  const gate=Promise.withResolvers(),pending=Promise.withResolvers()
  let sending=false,blocks=0,timer
  await context.route(origin+'/**',async route=>{
    const req=route.request()
    if(sending && req.method()==='PUT' && req.url().includes('/data/')){
      blocks++
      pending.resolve()
      await gate.promise
    }
    await storage(route)
  })
  async function upload(name,mimeType,buffer){
    if(!await page.isVisible('#upload-files')) await page.click('#import-toggle')
    const chooser=page.waitForEvent('filechooser')
    await page.click('#upload-files')
    await (await chooser).setFiles({name,mimeType,buffer})
  }
  try{
    await createAccount(page,base)
    await page.evaluate(async()=>{
      if(!await (await import(window.probeMedia)).available()) throw Error('Worker inaccessible')
      window.previousWorker=navigator.serviceWorker.controller
    })
    await upload('son.wav','audio/wav',tone())
    await page.locator('.entry').filter({hasText:'son.wav'}).locator('.open').click()
    const audio=page.locator('dialog.guuu-viewer audio')
    await audio.evaluate(async el=>{
      window.originalAudio=el
      window.interruptions=0
      el.addEventListener('pause',()=>{if(!el.ended) window.interruptions++})
      await el.play()
    })
    await page.getByRole('button',{name:'Réduire le lecteur',exact:true}).click()
    const name=marker+'lot.bin',payload=Buffer.alloc(4194304+67,17)
    payload.write(marker+'payload')
    sending=true
    await upload(name,'application/octet-stream',payload)
    timer=setTimeout(()=>pending.reject(Error('PUT absent')),8000)
    await pending.promise
    clearTimeout(timer)
    const start=await audio.evaluate(el=>el.currentTime)
    await update(page)
    await page.waitForFunction(t=>window.originalAudio?.currentTime>t+0.25,start)
    assert.ok(await audio.evaluate(el=>el===window.originalAudio && !el.paused &&
      window.previousWorker===navigator.serviceWorker.controller))
    gate.resolve()
    const row=page.locator('.entry').filter({hasText:name})
    await row.waitFor()
    await page.waitForFunction(()=>window.originalAudio?.ended)
    assert.ok(await page.evaluate(async()=>window.interruptions===0 &&
      window.previousWorker===navigator.serviceWorker.controller &&
      !!(await navigator.serviceWorker.ready).waiting && !(await caches.keys()).length))
    assert.equal(blocks,2)
    assert.ok([...objects.values()].every(value=>!Buffer.from(value).includes(marker)))
    async function verifyDownload(tab){
      const entry=tab.locator('.entry').filter({hasText:name})
      await entry.waitFor()
      const button=entry.getByRole('button',{name:'Télécharger'})
      if(!await button.isVisible()) await entry.getByRole('button',{name:'Actions · '+name}).click()
      const download=tab.waitForEvent('download')
      await button.click()
      assert.ok((await readFile(await (await download).path())).equals(payload))
    }
    await verifyDownload(page)
    await verifyRevision(page,revision-1,true)
    await page.close()
    assert.equal(context.pages().length,0)
    const reopened=await context.newPage()
    reopened.on('pageerror',err=>unexpected.push(err.name))
    await reopened.goto(base)
    await verifyRevision(reopened,revision,false)
    await reopened.waitForSelector('#local-login')
    assert.equal(await reopened.inputValue('#local-password'),'')
    await reopened.fill('#local-password',fields.password)
    await reopened.click('#unlock')
    await reopened.waitForSelector('#drive')
    await verifyDownload(reopened)
    assert.equal(blocks,2)
    assert.deepEqual(await reopened.evaluate(()=>caches.keys()),[])
    assert.ok([...objects.values()].every(value=>!Buffer.from(value).includes(marker)))
    assert.deepEqual(leaked,[])
    assert.deepEqual(unexpected,[])
    console.log(new URL(base).pathname,'lecture, transfert, activation et réouverture du profil OK')
  }finally{
    clearTimeout(timer)
    gate.resolve()
    await context.close()
  }
}

async function verifyRevision(page,expected,waiting){
  await page.waitForFunction(async ({expected,waiting})=>{
    const worker=navigator.serviceWorker.controller
    const registration=await navigator.serviceWorker.getRegistration()
    if(!worker || worker.state!=='activated' || worker!==registration?.active ||
      registration.scope!==new URL('./',location.href).href || !!registration.waiting!==waiting) return false
    return new Promise(resolve=>{
      const {port1,port2}=new MessageChannel()
      const finish=ok=>{clearTimeout(timer);port1.close();resolve(ok)}
      const timer=setTimeout(()=>finish(false),1000)
      port1.onmessage=e=>finish(e.data===expected)
      worker.postMessage('test-revision',[port2])
    })
  },{expected,waiting},{timeout:10000,polling:150})
}
