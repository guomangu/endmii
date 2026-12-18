import {chromium} from '../../tests/browser/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import {X509Certificate,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:https'

// Ephemeral test key in memory. Chromium trusts only this test key on loopback.
const pem=execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
  '-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout','-','-out','-'],
  {stdio:['ignore','pipe','pipe']})
const spki=new X509Certificate(pem).publicKey.export({type:'spki',format:'der'})
const pin=createHash('sha256').update(spki).digest('base64')
const types={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',webmanifest:'application/manifest+json'}
const leaked=[]
const server=createServer({key:pem,cert:pem},async(req,res)=>{
  const path=new URL(req.url,'https://localhost').pathname
  if(path.includes('/__media/')) leaked.push(path)
  const file=path.match(/^\/(?:portable\/)?([\w-]+\.(?:js|html|css|png|webmanifest))?$/)
  try{
    if(!file || req.method!=='GET') throw Error()
    const name=file[1]||'index.html'
    const content=name==='other.js'?'self.addEventListener("activate",e=>e.waitUntil(clients.claim()))':
      name==='other.html'?'<title>Other</title>':await readFile(new URL('../'+name,import.meta.url))
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()],'Cache-Control':'no-store'})
    res.end(content)
  }catch{res.writeHead(404);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const site='https://127.0.0.1:'+server.address().port
let browser
try{
  browser=await chromium.launch({args:['--ignore-certificate-errors-spki-list='+pin,
    '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1']})
  for(const scope of ['/','/portable/']){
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
      const {available,openRange}=await import('./media-range.js')
      if(!await available()) throw Error('Worker inaccessible')
      const session={signal:new AbortController().signal,async *chunks(){yield new Uint8Array([5,6,7,8])}}
      const range=await openRange(session,{size:4,id:'fixture'},'video/mp4')
      const response=await fetch(range.url,{headers:{Range:'bytes=1-2'}})
      const bytes=[...new Uint8Array(await response.arrayBuffer())]
      range.close()
      return [href,new URL(manifest.start_url,href).href,new URL(manifest.scope,href).href,
        navigator.serviceWorker.controller.scriptURL,response.status,bytes,(await fetch(range.url)).status,await caches.keys()]
    })
    const base=site+scope
    assert.deepEqual(result,[base+'manifest.webmanifest',base,base,base+'media-sw.js',206,[6,7],404,[]])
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
    await other.close()
  }
  assert.deepEqual(leaked,[])
  console.log('PWA HTTPS à la racine et sous /portable/ · manifeste, plages, révocation, hors connexion et worker tiers OK')
}finally{
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
