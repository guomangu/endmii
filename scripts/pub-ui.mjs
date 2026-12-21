import {launchFixture} from '../portable/tests/launch-fixture.mjs'
import {bucket} from '../portable/tests/mock-s3.mjs'
import assert from 'node:assert/strict'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

const port=process.argv[2]
assert.match(port,/^\d+$/)
const dir=process.env.TMPDIR, app='https://app.invalid', origin='https://relay.invalid'
const source='https://source.s3.eu-west-1.amazonaws.com',target='https://private.s3.eu-west-1.amazonaws.com'
const [fixture]=JSON.parse(execFileSync('node',['tests/pub-compat.mjs','create',process.cwd()]))
const objects=new Map(fixture.objects.map(([k,v])=>[fixture.reference+k,Buffer.from(v,'base64')]))
const browser=await launchFixture()
let mutations=0
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  page.on('dialog',d=>d.accept())
  const intercept=async route=>{
    const r=route.request(),url=new URL(r.url())
    if(url.origin===source){
      if(r.method()!=='GET'){mutations++;return route.abort()}
      return bucket(route,source,objects)
    }
    if(url.origin===target){
      assert.match(url.pathname,/^\/permanent\/v1\/[\w-]{22}\/[\w-]{22}$/)
      const path=join(dir,url.pathname)
      const reply=(status,body='')=>route.fulfill({status,body,headers:{'access-control-allow-origin':app}})
      if(r.method()==='GET')return reply(200,await readFile(path))
      assert.equal(r.method(),'PUT')
      assert.equal(r.headers()['if-none-match'],'*')
      await mkdir(join(path,'..'),{recursive:true})
      try{await writeFile(path,r.postDataBuffer(),{flag:'wx'})}
      catch(e){assert.equal(e.code,'EEXIST');return reply(412)}
      return reply(200)
    }
    if(url.origin===app && url.pathname==='/')return route.fulfill({body:'<!doctype html>',contentType:'text/html'})
    if(url.origin===app && /^\/[a-z0-9-]+\.js$/.test(url.pathname))
      return route.fulfill({body:await readFile('portable'+url.pathname),contentType:'text/javascript'})
    assert.equal(url.origin,origin)
    assert.match(url.pathname,/^\/portable\/publications\/v1\/[a-z]+$/)
    const response=await fetch('http://127.0.0.1:'+port+url.pathname,{method:'POST',redirect:'error',
      headers:{Authorization:r.headers().authorization,Origin:app,'Content-Type':'application/json'},body:r.postDataBuffer()})
    await route.fulfill({status:response.status,body:Buffer.from(await response.arrayBuffer()),
      headers:{'access-control-allow-origin':app,'content-type':response.headers.get('content-type')}})
  }
  await page.route('**/*',intercept)
  await page.goto(app)
  await page.evaluate(async({source,reference})=>{
    const {open}=await import('./engine.js')
    const {manage}=await import('./pub-ui.js')
    const vault=await open({url:source,username:'demo1',region:'eu-west-1',accessKey:'AKIA',secretKey:'SECRET'},
      'mot-de-passe-long-12',{reference,version:1})
    await manage(vault,[vault.entries.find(f=>f.name==='Privé').id])
  },{source,reference:fixture.reference})
  for(const [name,value] of [['Origine HTTPS',origin],['Jeton propriétaire',process.env.TEST_OWNER],['URL du bucket',target],
    ['Région','eu-west-1'],['Clé d’accès','second'],['Secret dédié','dummy']]) await page.getByLabel(name).fill(value)
  await page.getByLabel('Isolation et droits').check()
  for(const [name,result] of [['Tester et enregistrer','Configuration enregistrée'],['Créer un nouveau partage','Publication vérifiée']]){
    await page.getByRole('button',{name}).click()
    await page.locator('fieldset:not([disabled])').waitFor()
    assert.match(await page.getByRole('status').textContent(),new RegExp(result))
  }
  assert.ok((await page.getByLabel('Adresse privée').inputValue()).startsWith(app+'/#pub1='))
  assert.equal(mutations,0)
  const address=await page.getByLabel('Adresse privée').inputValue()
  await page.context().close()
  const guest=await browser.newPage({serviceWorkers:'block',acceptDownloads:true})
  guest.setDefaultTimeout(12000)
  let approved=false
  guest.on('dialog',async d=>{
    assert.equal(d.type(),'confirm')
    assert.ok(d.message().includes(origin))
    approved=true
    await d.accept()
  })
  const violations=[]
  await guest.route('**/*',async route=>{
    const u=new URL(route.request().url())
    if(u.origin===app && route.request().method()==='GET'){
      const path=u.pathname==='/'?'/index.html':u.pathname
      if(!/^\/[a-z0-9-]+\.(js|html|css|png|webmanifest)$/.test(path))return route.abort()
      const types={js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',webmanifest:'application/manifest+json'}
      return route.fulfill({contentType:types[path.split('.').pop()],body:await readFile(join(dir,'web',path))})
    }
    if(approved && u.origin===origin && /^\/portable\/publications\/v1\/(open|object)$/.test(u.pathname))return intercept(route)
    violations.push(u.origin)
    return route.abort()
  })
  await guest.goto(address)
  await guest.locator('.guest-folder').filter({hasText:'Privé'}).click()
  assert.equal(new URL(guest.url()).hash,'')
  await guest.locator('#guest-files').filter({hasText:'été.txt'}).waitFor()
  const pending=guest.waitForEvent('download')
  await guest.locator('.guest-download').click()
  const download=await pending
  assert.equal(await readFile(await download.path(),'utf8'),'Échantillon 1')
  assert.ok(approved)
  assert.deepEqual(violations,[])
  assert.deepEqual(await guest.evaluate(()=>caches.keys()),[])
  assert.ok(await guest.evaluate(()=>!document.documentElement.outerHTML.includes('#pub1=')))
  console.log(JSON.stringify({ownerUI:true,mutations,guestUI:true,download:true}))
}finally{await browser.close()}
