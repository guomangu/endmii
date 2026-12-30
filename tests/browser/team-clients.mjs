import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {request} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {startBrowserServer} from '../team/browser-server.mjs'
import {verifyMessage} from '../team/signatures.mjs'

const root=await mkdtemp(join(tmpdir(),'team-profiles-'))
const kits=join(root,'kits')
const path=name=>join(kits,name+'.json')
const script=name=>fileURLToPath(new URL('../team/'+name+'.mjs',import.meta.url))
const marker='TEXTE_CONFIDENTIEL_014'
const privateText='COPIE_REVOQUEE_817'
const errors=[],frames=[],replies=[],responseTasks=[]
let service,browser,url

async function post(route,headers,body){
  return new Promise((resolve,reject)=>{
    const req=request(url+'/'+route,{method:'POST',headers,timeout:5000},res=>{
      res.resume()
      resolve(res.statusCode)
    })
    req.on('timeout',()=>req.destroy(Error('Délai dépassé')))
    req.on('error',reject)
    req.end(JSON.stringify(body))
  })
}
const text=(page,value)=>page.waitForFunction(value=>document.querySelector('#editor').value===value,value)
async function load(page,id){
  await page.setInputFiles('#kit',path(id))
  await page.locator('#editor').waitFor()
}
async function profile(id,width=1280){
  const page=await browser.newPage({viewport:{width,height:850}})
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',d=>d.accept())
  page.on('request',req=>{
    const target=new URL(req.url())
    if(target.origin!==url || target.search || target.hash) errors.push('Destination inattendue')
    if(req.method()==='POST') frames.push({route:target.pathname,body:req.postData()})
  })
  page.on('response',res=>{
    if(res.request().method()==='POST') responseTasks.push(
      res.text().then(data=>replies.push(data)).catch(()=>{}))
  })
  const res=await page.goto(url)
  assert.equal(res.status(),200)
  assert.match(res.headers()['cache-control'],/no-store/)
  assert.ok(res.headers()['content-security-policy'])
  await load(page,id)
  return page
}
try{
  execFileSync(process.execPath,[script('browser-kits'),kits])
  const data=async name=>JSON.parse(await readFile(path(name),'utf8'))
  const seeds=await data('relay')
  const known=await Promise.all(['admin-1','alice-1','bob-1','reader-1','admin-2','alice-2','reader-2'].map(data))
  const forbidden=[marker,privateText,'PRIVATE KEY',...known.flatMap(k=>k.keys.map(([,value])=>value))]
  const clean=raw=>{for(const value of forbidden) assert.equal(raw.includes(value),false)}
  clean(JSON.stringify(seeds))
  service=spawn(process.execPath,[script('browser-server'),path('relay')],{stdio:['ignore','pipe','pipe']})
  let logs=''
  service.stderr.on('data',chunk=>logs+=chunk)
  url=await Promise.race([
    once(service.stdout,'data').then(([chunk])=>chunk.toString().trim()),
    once(service,'exit').then(()=>{throw Error('Serveur arrêté au lancement '+logs.slice(0,350))})
  ])
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  for(const name of ['admin-1.json','relay.json','browser-kits.mjs','client.mjs','store.mjs']){
    const res=await fetch(url+'/'+name)
    assert.ok(res.status>=400)
    await res.body.cancel()
  }
  const headers={Origin:url,Authorization:'Bearer '+known[0].token,'Content-Type':'application/json'}
  for(const patch of [{Host:'autre.invalid'},{Origin:'https://autre.invalid'},{'Sec-Fetch-Site':'cross-site'}])
    assert.equal(await post('pull',{...headers,...patch},{}),403)
  browser=await chromium.launch()
  const [admin,a,b]=await Promise.all([profile('admin-1'),profile('alice-1'),profile('bob-1',390)])
  await admin.fill('#editor',marker)
  await Promise.all([text(a,marker),text(b,marker)])
  assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await b.click('#toggle')
  await b.fill('#editor',marker+' 🌿 Bob')
  await a.fill('#editor','Alice · '+marker)
  await text(admin,'Alice · '+marker)
  await b.click('#toggle')
  const merged='Alice · '+marker+' 🌿 Bob'
  await Promise.all([text(a,merged),text(b,merged),text(admin,merged)])
  // Real network interruption without toggling the UI.
  await a.context().setOffline(true)
  await a.fill('#editor',merged+' retour')
  await a.waitForFunction(()=>Number(document.querySelector('#pending').textContent)>0)
  await a.context().setOffline(false)
  await a.click('#sync')
  const restored=merged+' retour'
  await Promise.all([text(admin,restored),text(b,restored)])
  const reader=await profile('reader-1')
  await text(reader,restored)
  assert.equal(await reader.locator('#editor').isEditable(),false)
  const first=JSON.parse(frames.find(f=>f.route==='/append').body)
  assert.equal(await post('append',{...headers,Authorization:'Bearer '+known[3].token},{...first,device:'reader'}),403)
  await b.click('#toggle')
  await b.fill('#editor',restored+' '+privateText)
  await admin.click('#revoke')
  await admin.locator('#status').filter({hasText:/époque|révoqu|kit/i}).waitFor()
  await b.click('#toggle')
  await b.locator('#status').filter({hasText:/accès refusé/i}).waitFor()
  const [copy]=await Promise.all([b.waitForEvent('download'),b.click('#download')])
  assert.equal(await readFile(await copy.path(),'utf8'),restored+' '+privateText)
  for(const [page,id] of [[admin,'admin-2'],[a,'alice-2'],[reader,'reader-2']]){
    await page.click('#close')
    await load(page,id)
    await text(page,restored)
  }
  await a.fill('#editor',restored+' nouvelle époque')
  await Promise.all([text(admin,restored+' nouvelle époque'),text(reader,restored+' nouvelle époque')])
  assert.equal(await b.inputValue('#editor'),restored+' '+privateText)
  for(const frame of frames){
    clean(frame.body)
    if(frame.route!=='/append') continue
    const msg=JSON.parse(frame.body)
    assert.equal(verifyMessage(msg,seeds.find(s=>s.device===msg.device).publicKey),true)
  }
  await Promise.all(responseTasks)
  assert.ok(replies.some(data=>data.includes('"cipher"')))
  for(const reply of replies) clean(reply)
  clean(logs)
  // Reproduce the four-device provisioning format used before comments.
  const legacy={...known[4]}
  legacy.authors=legacy.authors.filter(([device])=>device!=='guest')
  delete legacy.presenceKeys
  await writeFile(path('prior-admin'),JSON.stringify(legacy),{mode:0o600})
  await admin.click('#close')
  await load(admin,'prior-admin')
  assert.equal(await admin.isVisible('#presence'),false)
  assert.equal(await admin.isVisible('#comments'),true)
  Object.assign(legacy,known[0])
  delete legacy.presenceKeys
  delete legacy.commentKeys
  legacy.authors=legacy.authors.filter(([device])=>!['guest','commenter'].includes(device))
  await writeFile(join(root,'relay.json'),JSON.stringify(seeds.filter(row=>row.device!=='commenter')),{mode:0o600})
  await writeFile(path('legacy-admin'),JSON.stringify(legacy),{mode:0o600})
  const old=await startBrowserServer(join(root,'relay.json'))
  try{
    const page=await browser.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(old.url)
    await load(page,'legacy-admin')
    assert.equal(await page.isVisible('#comments'),false)
    assert.equal(await page.isVisible('#presence'),false)
    const sent=page.waitForResponse(res=>res.url().endsWith('/append') && res.ok())
    await page.fill('#editor','Ancien profil')
    await sent
    await page.close()
  }finally{await old.close()}
  assert.deepEqual(errors,[])
  console.log('Chromium',browser.version(),'trois auteurs, lecteur, trames signées, reprise et révocation OK')
}finally{
  await browser?.close()
  if(service?.exitCode===null && !service.signalCode){
    const stopped=once(service,'exit')
    service.kill()
    await stopped
  }
  await rm(root,{recursive:true,force:true})
}
